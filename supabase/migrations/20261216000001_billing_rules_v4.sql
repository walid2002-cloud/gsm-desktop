-- =====================================================================
-- GSM Mohammedia — Règles de facturation v4 (déc. 2026)
--
--   Jour 1 → 14  : 100 % du tarif mensuel pour le mois en cours
--   Jour 15 → 25 : 50 % du tarif mensuel pour le mois en cours
--   Jour 26 → fin: 1 tarif mensuel complet = fin du mois + tout le mois suivant
--
-- S'applique à l'inscription (toutes les matières / le pack) et à l'ajout
-- d'une matière (supplément = différence de pack, réduction conservée).
-- Les montants sont calculés ICI, côté base : l'interface ne peut pas les imposer.
--
-- Ne modifie aucun paiement ni aucune inscription existants :
--   * ajoute 2 colonnes (month_expected, allocated_subject_id) et 1 réglage ;
--   * remplace des fonctions (mêmes noms / signatures pour celles qui existaient).
-- Réexécutable sans risque (idempotent).
-- =====================================================================

-- 1. Colonnes --------------------------------------------------------------

-- Montant attendu par mois quand il diffère du tarif mensuel normal
-- (ex. {"2026-12": 200} demi-mois, {"2027-01": 0} mois déjà couvert).
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS month_expected JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Paiement d'un supplément de matière : rattaché à cette matière
-- (la part prof va au professeur de la nouvelle matière, pas aux autres).
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS allocated_subject_id INTEGER REFERENCES public.subjects(id);

ALTER TABLE public.scheduled_subject_changes
  ADD COLUMN IF NOT EXISTS applied_subscription_total DOUBLE PRECISION;

-- Frais d'inscription : montant lu dans les réglages (valeur actuelle conservée).
INSERT INTO public.settings (key, value)
VALUES ('pricing.registration_fee', '50')
ON CONFLICT (key) DO NOTHING;

-- 2. Règle selon la date ------------------------------------------------------

CREATE OR REPLACE FUNCTION public.gsm_billing_rule(p_date TEXT)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  d DATE := left(p_date, 10)::date;
  day_n INT := EXTRACT(DAY FROM left(p_date, 10)::date)::int;
  m0 DATE := date_trunc('month', left(p_date, 10)::date)::date;
BEGIN
  IF day_n <= 14 THEN
    RETURN jsonb_build_object(
      'rule', 'r1_full_month', 'factor', 1,
      'label', 'Du 1er au 14 : mois complet (100 %)',
      'covered_months', jsonb_build_array(to_char(m0, 'YYYY-MM')),
      'next_due', to_char((m0 + INTERVAL '1 month')::date, 'YYYY-MM-DD'));
  ELSIF day_n <= 25 THEN
    RETURN jsonb_build_object(
      'rule', 'r2_half_month', 'factor', 0.5,
      'label', 'Du 15 au 25 : demi-mois (50 %)',
      'covered_months', jsonb_build_array(to_char(m0, 'YYYY-MM')),
      'next_due', to_char((m0 + INTERVAL '1 month')::date, 'YYYY-MM-DD'));
  ELSE
    RETURN jsonb_build_object(
      'rule', 'r3_two_months', 'factor', 1,
      'label', 'Du 26 à la fin du mois : 1 mois payé = fin du mois + mois suivant',
      'covered_months', jsonb_build_array(to_char(m0, 'YYYY-MM'), to_char((m0 + INTERVAL '1 month')::date, 'YYYY-MM')),
      'next_due', to_char((m0 + INTERVAL '2 month')::date, 'YYYY-MM-DD'));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_month_add(p_month TEXT, p_n INT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT to_char((to_date(left(p_month, 7) || '-01', 'YYYY-MM-DD') + make_interval(months => p_n))::date, 'YYYY-MM');
$$;

-- 3. Tarifs (lus dans la base, jamais en dur) ---------------------------------

CREATE OR REPLACE FUNCTION public.gsm_pack_price(p_count INT)
RETURNS DOUBLE PRECISION
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NULLIF(trim(value), '')::double precision
  FROM public.settings
  WHERE key = 'pricing.pack' || LEAST(GREATEST(p_count, 1), 3)::text
  LIMIT 1;
$$;

-- 4. Montant attendu pour un mois donné --------------------------------------

CREATE OR REPLACE FUNCTION public.gsm_month_expected(p_sub public.subscriptions, p_month TEXT)
RETURNS DOUBLE PRECISION
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  m TEXT := left(p_month, 7);
  start_m TEXT := left(COALESCE(p_sub.start_date, ''), 7);
  monthly DOUBLE PRECISION := public.gsm_round_money(COALESCE(p_sub.total_price, 0));
BEGIN
  IF p_sub.month_expected ? m THEN
    RETURN public.gsm_round_money((p_sub.month_expected->>m)::double precision);
  END IF;
  IF start_m = '' THEN RETURN monthly; END IF;
  IF m < start_m THEN RETURN 0; END IF;
  IF m = start_m THEN
    -- Inscriptions antérieures (anciennes règles) : inchangées
    RETURN CASE p_sub.billing_rule
      WHEN 'cas2_half_month' THEN public.gsm_round_money(monthly / 2.0)
      WHEN 'cas3_next_month' THEN 0
      WHEN 'r2_half_month' THEN public.gsm_round_money(monthly / 2.0)
      WHEN 'override' THEN COALESCE(public.gsm_round_money(p_sub.first_payment_override), monthly)
      ELSE monthly
    END;
  END IF;
  RETURN monthly;
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_paid_in_month(p_subscription_id INT, p_month TEXT)
RETURNS DOUBLE PRECISION
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.gsm_round_money(COALESCE(SUM(amount), 0))
  FROM public.payments
  WHERE subscription_id = p_subscription_id
    AND left(payment_date, 7) = left(p_month, 7);
$$;

-- 5. Aperçu du premier paiement (inscription) ---------------------------------

CREATE OR REPLACE FUNCTION public.gsm_preview_first_payment(
  p_enrollment_date TEXT,
  p_monthly_price DOUBLE PRECISION,
  p_override_amount DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r JSONB;
  monthly DOUBLE PRECISION;
  amount DOUBLE PRECISION;
  rule TEXT;
  label TEXT;
BEGIN
  PERFORM public.gsm_require_staff();
  IF p_enrollment_date IS NULL OR p_enrollment_date = '' THEN RAISE EXCEPTION 'Date d''inscription requise'; END IF;
  monthly := public.gsm_round_money(p_monthly_price);
  IF monthly IS NULL OR monthly <= 0 THEN RAISE EXCEPTION 'Tarif mensuel invalide'; END IF;
  r := public.gsm_billing_rule(p_enrollment_date);
  rule := r->>'rule';
  label := r->>'label';
  amount := public.gsm_round_money(monthly * (r->>'factor')::double precision);

  IF p_override_amount IS NOT NULL AND public.gsm_is_admin() THEN
    rule := 'override';
    label := 'Montant corrigé par l''administrateur';
    amount := public.gsm_round_money(p_override_amount);
  END IF;

  RETURN jsonb_build_object(
    'rule', rule,
    'ruleLabel', label,
    'monthlyPrice', monthly,
    'amountDueToday', amount,
    'nextDueDate', r->>'next_due',
    'coveredMonth', r->'covered_months'->>0,
    'coveredMonths', r->'covered_months',
    'effectiveDate', left(p_enrollment_date, 10)
  );
END;
$$;

-- 6. Inscription ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.gsm_enroll_student(payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  preview JSONB;
  v_student_id INT;
  v_sub_id INT;
  v_payment_id INT;
  v_level_id INT;
  v_cycle TEXT;
  v_subjects INT[];
  v_monthly DOUBLE PRECISION;
  v_enroll TEXT;
  v_name TEXT;
  v_phone TEXT;
  v_due TEXT;
  v_amount DOUBLE PRECISION;
  v_rule TEXT;
  v_m TEXT;
  v_expected JSONB;
  r RECORD;
  receipt_no TEXT;
BEGIN
  p := public.gsm_require_staff();
  IF p.role = 'ASSOCIE' THEN RAISE EXCEPTION 'Compte associé : lecture seule' USING ERRCODE = '42501'; END IF;
  v_name := trim(payload->>'full_name');
  v_phone := NULLIF(trim(payload->>'student_phone'), '');
  v_level_id := (payload->>'level_id')::int;
  v_monthly := public.gsm_round_money((payload->>'total_price')::double precision);
  v_enroll := left(COALESCE(payload->>'enrollment_date', payload->>'start_date', to_char(CURRENT_DATE, 'YYYY-MM-DD')), 10);
  PERFORM public.gsm_assert_month_editable(v_enroll);
  SELECT array_agg(x::int) INTO v_subjects
  FROM jsonb_array_elements_text(COALESCE(payload->'subject_ids', '[]'::jsonb)) AS t(x);

  IF v_name IS NULL OR v_name = '' THEN RAISE EXCEPTION 'Nom requis'; END IF;
  IF v_level_id IS NULL THEN RAISE EXCEPTION 'Niveau requis'; END IF;
  IF v_subjects IS NULL OR array_length(v_subjects, 1) IS NULL THEN RAISE EXCEPTION 'Matières requises'; END IF;

  SELECT cycle INTO v_cycle FROM public.levels WHERE id = v_level_id;
  IF v_cycle IS NULL THEN RAISE EXCEPTION 'Niveau introuvable'; END IF;

  preview := public.gsm_preview_first_payment(
    v_enroll,
    v_monthly,
    CASE WHEN payload ? 'first_payment_override' AND NULLIF(payload->>'first_payment_override', '') IS NOT NULL
      THEN (payload->>'first_payment_override')::double precision ELSE NULL END
  );
  v_amount := (preview->>'amountDueToday')::double precision;
  v_due := preview->>'nextDueDate';
  v_rule := preview->>'rule';
  v_m := left(v_enroll, 7);

  -- Montants attendus explicites pour le(s) mois couvert(s)
  v_expected := jsonb_build_object(v_m, v_amount);
  IF v_rule = 'r3_two_months' THEN
    v_expected := v_expected || jsonb_build_object(public.gsm_month_add(v_m, 1), 0);
  END IF;

  IF payload ? 'student_id' AND (payload->>'student_id') IS NOT NULL THEN
    v_student_id := (payload->>'student_id')::int;
    UPDATE public.students SET level_id = v_level_id WHERE id = v_student_id;
  ELSE
    INSERT INTO public.students (full_name, student_phone, parent_phone, cycle, level_id, status, enrollment_date)
    VALUES (
      v_name, v_phone, NULLIF(trim(payload->>'parent_phone'), ''),
      v_cycle, v_level_id, 'active', v_enroll
    ) RETURNING id INTO v_student_id;
  END IF;

  INSERT INTO public.subscriptions (
    student_id, level_id, total_price, normal_reference_price, discount_amount,
    paid_amount, remaining_amount, start_date, due_date, status, payment_status,
    created_by, billing_rule, billing_period_start, first_payment_override, month_expected
  ) VALUES (
    v_student_id, v_level_id, v_monthly, v_monthly, 0,
    0, v_amount, v_enroll, v_due, 'active',
    CASE WHEN v_amount <= 0 THEN 'paye' ELSE 'non_paye' END,
    p.id, v_rule, v_m,
    CASE WHEN v_rule = 'override' THEN v_amount ELSE NULL END,
    v_expected
  ) RETURNING id INTO v_sub_id;

  FOR r IN SELECT * FROM public.gsm_compute_splits(v_level_id, v_subjects, v_monthly) LOOP
    INSERT INTO public.subscription_subjects (
      subscription_id, subject_id, teacher_id, subject_amount,
      teacher_percentage, teacher_amount, school_amount, remuneration_mode, fixed_amount_per_student
    ) VALUES (
      v_sub_id, r.subject_id, r.teacher_id, r.subject_amount,
      r.teacher_percentage, r.teacher_amount, r.school_amount, r.remuneration_mode, r.fixed_amount_per_student
    );
    INSERT INTO public.student_subject_history (student_id, subject_id, level_id, status, started_at)
    VALUES (v_student_id, r.subject_id, v_level_id, 'active', v_enroll)
    ON CONFLICT (student_id, subject_id, level_id) DO UPDATE SET status = 'active', ended_at = NULL;
  END LOOP;

  IF v_amount > 0 AND COALESCE((payload->>'collect_payment')::boolean, true) THEN
    INSERT INTO public.payments (
      student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
      payment_method, payment_date, next_due_date, created_by, notes
    ) VALUES (
      v_student_id, v_sub_id, v_amount, v_amount, 0, 0,
      COALESCE(payload->>'payment_method', 'especes'), v_enroll, v_due, p.id,
      CASE WHEN v_rule = 'r3_two_months'
        THEN 'Inscription : couvre ' || v_m || ' et ' || public.gsm_month_add(v_m, 1)
        ELSE 'Inscription' END
    ) RETURNING id INTO v_payment_id;
    UPDATE public.subscriptions SET paid_amount = v_amount, remaining_amount = 0, payment_status = 'paye' WHERE id = v_sub_id;
    receipt_no := 'GSM-' || to_char(NOW(), 'YYYYMMDD') || '-' || lpad(v_payment_id::text, 5, '0');
    INSERT INTO public.receipts (payment_id, receipt_number) VALUES (v_payment_id, receipt_no);
    UPDATE public.payments SET receipt_generated = 1 WHERE id = v_payment_id;
  END IF;

  INSERT INTO public.activity_logs (user_id, action, details)
  VALUES (p.id, 'enroll_student', jsonb_build_object(
    'student_id', v_student_id, 'subscription_id', v_sub_id, 'rule', v_rule, 'amount', v_amount)::text);

  RETURN jsonb_build_object(
    'ok', true, 'student_id', v_student_id, 'subscription_id', v_sub_id,
    'payment_id', v_payment_id, 'receipt_number', receipt_no, 'preview', preview
  );
END;
$$;

-- 7. Changements planifiés (« à partir du mois prochain ») --------------------

CREATE OR REPLACE FUNCTION public.gsm_apply_scheduled_changes(p_subscription_id INT DEFAULT NULL)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c RECORD;
  v_sub public.subscriptions;
  v_teacher_id INT;
  v_pct DOUBLE PRECISION;
  v_mode TEXT;
  v_fixed DOUBLE PRECISION;
  v_amount DOUBLE PRECISION;
  n INT := 0;
BEGIN
  PERFORM public.gsm_require_staff();
  FOR c IN
    SELECT * FROM public.scheduled_subject_changes
    WHERE status = 'pending'
      AND effective_month <= to_char(CURRENT_DATE, 'YYYY-MM')
      AND (p_subscription_id IS NULL OR subscription_id = p_subscription_id)
    ORDER BY id
  LOOP
    SELECT * INTO v_sub FROM public.subscriptions WHERE id = c.subscription_id FOR UPDATE;
    IF v_sub.id IS NULL OR v_sub.status <> 'active' THEN
      UPDATE public.scheduled_subject_changes SET status = 'cancelled' WHERE id = c.id;
      CONTINUE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.subscription_subjects WHERE subscription_id = v_sub.id AND subject_id = c.subject_id) THEN
      v_amount := public.gsm_round_money(GREATEST(COALESCE(c.new_total_price, v_sub.total_price) - v_sub.total_price, 0));
      SELECT ts.teacher_id, COALESCE(ts.percentage_override, t.default_percentage, 50),
             COALESCE(ts.remuneration_mode, t.remuneration_type, 'percentage'),
             COALESCE(ts.fixed_amount_per_student, t.fixed_amount_per_student, 0)
        INTO v_teacher_id, v_pct, v_mode, v_fixed
      FROM public.teacher_subjects ts LEFT JOIN public.teachers t ON t.id = ts.teacher_id
      WHERE ts.level_id = v_sub.level_id AND ts.subject_id = c.subject_id LIMIT 1;
      INSERT INTO public.subscription_subjects (
        subscription_id, subject_id, teacher_id, subject_amount,
        teacher_percentage, teacher_amount, school_amount, remuneration_mode, fixed_amount_per_student
      ) VALUES (
        v_sub.id, c.subject_id, v_teacher_id, v_amount, COALESCE(v_pct, 50),
        CASE WHEN COALESCE(v_mode, 'percentage') = 'fixed_per_student' THEN COALESCE(v_fixed, 0)
             ELSE public.gsm_round_money(v_amount * COALESCE(v_pct, 50) / 100.0) END,
        CASE WHEN COALESCE(v_mode, 'percentage') = 'fixed_per_student' THEN public.gsm_round_money(GREATEST(v_amount - COALESCE(v_fixed, 0), 0))
             ELSE public.gsm_round_money(v_amount * (100 - COALESCE(v_pct, 50)) / 100.0) END,
        COALESCE(v_mode, 'percentage'), COALESCE(v_fixed, 0)
      );
      INSERT INTO public.student_subject_history (student_id, subject_id, level_id, status, started_at)
      VALUES (v_sub.student_id, c.subject_id, v_sub.level_id, 'active', c.effective_month || '-01')
      ON CONFLICT (student_id, subject_id, level_id) DO UPDATE SET status = 'active', ended_at = NULL;
    END IF;
    IF c.new_total_price IS NOT NULL THEN
      UPDATE public.subscriptions SET total_price = public.gsm_round_money(c.new_total_price) WHERE id = v_sub.id;
    END IF;
    UPDATE public.scheduled_subject_changes
      SET status = 'applied', applied_at = now(), applied_subscription_total = c.new_total_price
      WHERE id = c.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- 8. Ajout de matière / changement de pack : aperçu ---------------------------

CREATE OR REPLACE FUNCTION public.gsm_preview_subject_change(
  p_subscription_id INT,
  p_add_subject_ids INT[],
  p_effective_date TEXT DEFAULT NULL,
  p_mode TEXT DEFAULT 'this_month',
  p_new_total_price DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.subscriptions;
  v_date TEXT := left(COALESCE(NULLIF(p_effective_date, ''), to_char(CURRENT_DATE, 'YYYY-MM-DD')), 10);
  v_m TEXT;
  v_rule JSONB;
  v_cur_count INT;
  v_new_ids INT[];
  v_new_count INT;
  v_pack_old DOUBLE PRECISION;
  v_pack_new DOUBLE PRECISION;
  v_supp_monthly DOUBLE PRECISION;
  v_new_total DOUBLE PRECISION;
  v_supp_now DOUBLE PRECISION := 0;
  v_exp_before DOUBLE PRECISION;
  v_exp_after DOUBLE PRECISION;
  v_paid DOUBLE PRECISION;
  v_next_m TEXT;
  v_next_before DOUBLE PRECISION;
  v_next_after DOUBLE PRECISION;
  v_covered JSONB;
  v_label TEXT;
  v_source TEXT;
BEGIN
  PERFORM public.gsm_require_staff();
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id;
  IF v_sub.id IS NULL THEN RAISE EXCEPTION 'Inscription introuvable'; END IF;
  IF v_sub.status <> 'active' THEN RAISE EXCEPTION 'Inscription inactive'; END IF;

  SELECT count(*) INTO v_cur_count FROM public.subscription_subjects WHERE subscription_id = v_sub.id;
  SELECT COALESCE(array_agg(DISTINCT x), '{}') INTO v_new_ids
  FROM unnest(COALESCE(p_add_subject_ids, '{}')) AS x
  WHERE NOT EXISTS (SELECT 1 FROM public.subscription_subjects ss WHERE ss.subscription_id = v_sub.id AND ss.subject_id = x);
  v_new_count := v_cur_count + COALESCE(array_length(v_new_ids, 1), 0);

  IF p_new_total_price IS NOT NULL THEN
    v_new_total := public.gsm_round_money(p_new_total_price);
    v_supp_monthly := public.gsm_round_money(v_new_total - v_sub.total_price);
    v_source := 'nouveau tarif indiqué';
  ELSE
    IF COALESCE(array_length(v_new_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Aucune nouvelle matière à ajouter'; END IF;
    v_pack_old := public.gsm_pack_price(v_cur_count);
    v_pack_new := public.gsm_pack_price(v_new_count);
    IF v_pack_old IS NULL OR v_pack_new IS NULL THEN
      RAISE EXCEPTION 'Tarifs des packs non configurés (Paramètres › Classes & matières)';
    END IF;
    v_supp_monthly := public.gsm_round_money(v_pack_new - v_pack_old);
    v_new_total := public.gsm_round_money(v_sub.total_price + v_supp_monthly);
    v_source := format('pack %s matière(s) → pack %s matière(s)', LEAST(v_cur_count, 3), LEAST(v_new_count, 3));
  END IF;

  IF p_mode = 'next_month' THEN
    v_m := public.gsm_month_add(left(v_date, 7), 1);
    RETURN jsonb_build_object(
      'mode', 'next_month', 'effective_date', v_m || '-01', 'effective_month', v_m,
      'rule', 'next_month', 'rule_label', 'À partir du mois suivant : rien à payer ce mois-ci',
      'monthly_supplement', v_supp_monthly, 'current_total', v_sub.total_price, 'new_total', v_new_total,
      'price_source', v_source, 'supplement_now', 0, 'already_paid', 0,
      'expected_before', 0, 'expected_after', 0, 'remaining', 0,
      'covered_months', jsonb_build_array(), 'added_subject_ids', to_jsonb(v_new_ids));
  END IF;

  v_m := left(v_date, 7);
  v_rule := public.gsm_billing_rule(v_date);
  v_label := v_rule->>'label';
  IF v_supp_monthly > 0 THEN
    v_supp_now := public.gsm_round_money(v_supp_monthly * (v_rule->>'factor')::double precision);
  END IF;
  v_exp_before := public.gsm_month_expected(v_sub, v_m);
  v_exp_after := public.gsm_round_money(v_exp_before + v_supp_now);
  v_paid := public.gsm_paid_in_month(v_sub.id, v_m);
  v_covered := v_rule->'covered_months';
  v_next_m := public.gsm_month_add(v_m, 1);
  v_next_before := public.gsm_month_expected(v_sub, v_next_m);
  IF v_rule->>'rule' = 'r3_two_months' AND v_supp_monthly > 0 THEN
    -- Le supplément payé ce mois-ci couvre aussi le mois suivant pour cette matière
    v_next_after := CASE WHEN v_sub.month_expected ? v_next_m THEN v_next_before ELSE v_sub.total_price END;
  ELSE
    v_next_after := CASE WHEN v_sub.month_expected ? v_next_m THEN public.gsm_round_money(v_next_before + GREATEST(v_supp_monthly, 0)) ELSE v_new_total END;
  END IF;

  RETURN jsonb_build_object(
    'mode', 'this_month',
    'effective_date', v_date,
    'effective_month', v_m,
    'rule', v_rule->>'rule',
    'rule_label', v_label,
    'factor', (v_rule->>'factor')::double precision,
    'monthly_supplement', v_supp_monthly,
    'current_total', v_sub.total_price,
    'new_total', v_new_total,
    'price_source', v_source,
    'supplement_now', v_supp_now,
    'already_paid', v_paid,
    'expected_before', v_exp_before,
    'expected_after', v_exp_after,
    'remaining', public.gsm_round_money(GREATEST(v_exp_after - v_paid, 0)),
    'covered_months', v_covered,
    'next_month', v_next_m,
    'next_month_expected', v_next_after,
    'added_subject_ids', to_jsonb(v_new_ids)
  );
END;
$$;

-- 9. Ajout de matière / changement de pack : application ---------------------

CREATE OR REPLACE FUNCTION public.gsm_apply_subject_change(
  p_subscription_id INT,
  p_add_subject_ids INT[],
  p_effective_date TEXT DEFAULT NULL,
  p_mode TEXT DEFAULT 'this_month',
  p_new_total_price DOUBLE PRECISION DEFAULT NULL,
  p_collect_now BOOLEAN DEFAULT false,
  p_collect_amount DOUBLE PRECISION DEFAULT NULL,
  p_payment_method TEXT DEFAULT 'especes',
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u public.profiles;
  v_sub public.subscriptions;
  pv JSONB;
  v_ids INT[];
  v_n INT;
  sid INT;
  v_line_amount DOUBLE PRECISION;
  v_teacher_id INT;
  v_pct DOUBLE PRECISION;
  v_mode TEXT;
  v_fixed DOUBLE PRECISION;
  v_m TEXT;
  v_next_m TEXT;
  v_expected JSONB;
  v_collect DOUBLE PRECISION := 0;
  v_paid_after DOUBLE PRECISION;
  v_remaining DOUBLE PRECISION;
  v_pay_id INT;
  v_receipt TEXT;
  v_existing public.payments;
  v_date TEXT := left(COALESCE(NULLIF(p_effective_date, ''), to_char(CURRENT_DATE, 'YYYY-MM-DD')), 10);
BEGIN
  u := public.gsm_require_staff();
  IF u.role = 'ASSOCIE' THEN RAISE EXCEPTION 'Compte associé : lecture seule' USING ERRCODE = '42501'; END IF;
  -- La règle dépend de la date : seule l'administration peut saisir une autre date que celle du jour (heure du Maroc)
  IF NOT public.gsm_is_admin() THEN
    v_date := to_char((now() AT TIME ZONE 'Africa/Casablanca')::date, 'YYYY-MM-DD');
  END IF;

  -- Idempotence (double clic / réseau) : même clé = même résultat, aucun double encaissement
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.payments WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF v_existing.id IS NOT NULL THEN
      SELECT receipt_number INTO v_receipt FROM public.receipts WHERE payment_id = v_existing.id LIMIT 1;
      RETURN jsonb_build_object('ok', true, 'idempotent', true, 'payment_id', v_existing.id, 'receipt_number', v_receipt);
    END IF;
  END IF;

  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF v_sub.id IS NULL THEN RAISE EXCEPTION 'Inscription introuvable'; END IF;

  pv := public.gsm_preview_subject_change(p_subscription_id, p_add_subject_ids, v_date, p_mode, p_new_total_price);
  SELECT COALESCE(array_agg(x::int), '{}') INTO v_ids FROM jsonb_array_elements_text(pv->'added_subject_ids') AS t(x);
  v_n := COALESCE(array_length(v_ids, 1), 0);

  IF p_mode = 'next_month' THEN
    IF v_n = 0 THEN RAISE EXCEPTION 'Aucune nouvelle matière à planifier'; END IF;
    FOREACH sid IN ARRAY v_ids LOOP
      INSERT INTO public.scheduled_subject_changes (student_id, subscription_id, effective_month, subject_id, new_total_price, status, created_by)
      VALUES (v_sub.student_id, v_sub.id, pv->>'effective_month', sid, (pv->>'new_total')::double precision, 'pending', u.id)
      ON CONFLICT (student_id, effective_month, subject_id) WHERE status = 'pending'
      DO UPDATE SET new_total_price = EXCLUDED.new_total_price;
    END LOOP;
    INSERT INTO public.activity_logs (user_id, action, details)
    VALUES (u.id, 'ajout_matiere_mois_prochain', jsonb_build_object('subscription_id', v_sub.id, 'preview', pv)::text);
    RETURN jsonb_build_object('ok', true, 'mode', 'next_month', 'preview', pv);
  END IF;

  PERFORM public.gsm_assert_month_editable(v_date);
  v_m := pv->>'effective_month';
  v_next_m := pv->>'next_month';

  -- Lignes des nouvelles matières (les autres matières ne sont pas modifiées)
  IF v_n > 0 THEN
    v_line_amount := public.gsm_round_money(GREATEST((pv->>'monthly_supplement')::double precision, 0) / v_n);
    FOREACH sid IN ARRAY v_ids LOOP
      v_teacher_id := NULL; v_pct := 50; v_mode := 'percentage'; v_fixed := 0;
      SELECT ts.teacher_id, COALESCE(ts.percentage_override, t.default_percentage, 50),
             COALESCE(ts.remuneration_mode, t.remuneration_type, 'percentage'),
             COALESCE(ts.fixed_amount_per_student, t.fixed_amount_per_student, 0)
        INTO v_teacher_id, v_pct, v_mode, v_fixed
      FROM public.teacher_subjects ts LEFT JOIN public.teachers t ON t.id = ts.teacher_id
      WHERE ts.level_id = v_sub.level_id AND ts.subject_id = sid LIMIT 1;
      INSERT INTO public.subscription_subjects (
        subscription_id, subject_id, teacher_id, subject_amount,
        teacher_percentage, teacher_amount, school_amount, remuneration_mode, fixed_amount_per_student
      ) VALUES (
        v_sub.id, sid, v_teacher_id, v_line_amount, COALESCE(v_pct, 50),
        CASE WHEN COALESCE(v_mode, 'percentage') = 'fixed_per_student' THEN COALESCE(v_fixed, 0)
             ELSE public.gsm_round_money(v_line_amount * COALESCE(v_pct, 50) / 100.0) END,
        CASE WHEN COALESCE(v_mode, 'percentage') = 'fixed_per_student' THEN public.gsm_round_money(GREATEST(v_line_amount - COALESCE(v_fixed, 0), 0))
             ELSE public.gsm_round_money(v_line_amount * (100 - COALESCE(v_pct, 50)) / 100.0) END,
        COALESCE(v_mode, 'percentage'), COALESCE(v_fixed, 0)
      );
      INSERT INTO public.student_subject_history (student_id, subject_id, level_id, status, started_at)
      VALUES (v_sub.student_id, sid, v_sub.level_id, 'active', v_date)
      ON CONFLICT (student_id, subject_id, level_id) DO UPDATE SET status = 'active', ended_at = NULL;
    END LOOP;
  END IF;

  -- Attendus explicites : mois en cours (+ supplément) et mois suivant si couvert
  v_expected := COALESCE(v_sub.month_expected, '{}'::jsonb)
    || jsonb_build_object(v_m, (pv->>'expected_after')::double precision);
  IF pv->>'rule' = 'r3_two_months' AND (pv->>'monthly_supplement')::double precision > 0 THEN
    v_expected := v_expected || jsonb_build_object(v_next_m, (pv->>'next_month_expected')::double precision);
  ELSIF v_sub.month_expected ? v_next_m THEN
    v_expected := v_expected || jsonb_build_object(v_next_m, (pv->>'next_month_expected')::double precision);
  END IF;

  -- Encaissement éventuel (jamais plus que le reste dû ce mois-ci)
  IF p_collect_now THEN
    v_collect := public.gsm_round_money(COALESCE(p_collect_amount, (pv->>'supplement_now')::double precision));
    IF v_collect < 0 OR v_collect > (pv->>'remaining')::double precision + 0.01 THEN
      RAISE EXCEPTION 'Montant à encaisser invalide (maximum % DH)', pv->>'remaining';
    END IF;
  END IF;

  v_paid_after := public.gsm_round_money((pv->>'already_paid')::double precision + v_collect);
  v_remaining := public.gsm_round_money(GREATEST((pv->>'expected_after')::double precision - v_paid_after, 0));

  UPDATE public.subscriptions SET
    total_price = (pv->>'new_total')::double precision,
    month_expected = v_expected,
    remaining_amount = v_remaining,
    payment_status = CASE WHEN v_remaining <= 0.01 THEN 'paye' WHEN v_paid_after > 0 THEN 'partiel' ELSE 'non_paye' END,
    paid_amount = public.gsm_round_money(COALESCE(paid_amount, 0) + v_collect)
  WHERE id = v_sub.id;

  IF v_collect > 0 THEN
    INSERT INTO public.payments (
      student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
      payment_method, payment_date, next_due_date, receipt_generated, notes, created_by,
      idempotency_key, allocated_subject_id
    ) VALUES (
      v_sub.student_id, v_sub.id, v_collect, (pv->>'expected_after')::double precision,
      (pv->>'already_paid')::double precision, v_remaining,
      COALESCE(p_payment_method, 'especes'), v_date, v_sub.due_date, 1,
      CASE WHEN pv->>'rule' = 'r3_two_months'
        THEN 'Supplément ajout matière — couvre ' || v_m || ' et ' || v_next_m
        ELSE 'Supplément ajout matière — ' || (pv->>'rule_label') END,
      u.id, p_idempotency_key,
      CASE WHEN v_n = 1 AND v_collect <= (pv->>'supplement_now')::double precision + 0.01 THEN v_ids[1] ELSE NULL END
    ) RETURNING id INTO v_pay_id;
    v_receipt := 'GSM-' || to_char(NOW(), 'YYYYMMDD') || '-' || lpad(v_pay_id::text, 5, '0');
    INSERT INTO public.receipts (payment_id, receipt_number) VALUES (v_pay_id, v_receipt);
  END IF;

  INSERT INTO public.activity_logs (user_id, action, details)
  VALUES (u.id, 'ajout_matiere_ce_mois', jsonb_build_object(
    'subscription_id', v_sub.id, 'collected', v_collect, 'payment_id', v_pay_id, 'preview', pv)::text);

  RETURN jsonb_build_object(
    'ok', true, 'mode', 'this_month', 'preview', pv,
    'collected', v_collect, 'remaining', v_remaining,
    'payment_id', v_pay_id, 'receipt_number', v_receipt
  );
END;
$$;

-- 10. Encaissement : sauter les mois déjà couverts ----------------------------

CREATE OR REPLACE FUNCTION public.gsm_record_payment(payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  v_sub public.subscriptions;
  v_amount DOUBLE PRECISION;
  v_date TEXT;
  v_pay_id INT;
  paid_before DOUBLE PRECISION;
  remaining_after DOUBLE PRECISION;
  new_due TEXT;
  receipt_no TEXT;
  guard INT := 0;
BEGIN
  p := public.gsm_require_staff();
  IF p.role = 'ASSOCIE' THEN RAISE EXCEPTION 'Compte associé : lecture seule' USING ERRCODE = '42501'; END IF;
  v_date := COALESCE(payload->>'payment_date', to_char(CURRENT_DATE, 'YYYY-MM-DD'));
  PERFORM public.gsm_assert_month_editable(v_date);

  SELECT * INTO v_sub FROM public.subscriptions WHERE id = (payload->>'subscription_id')::int FOR UPDATE;
  IF v_sub.id IS NULL THEN RAISE EXCEPTION 'Inscription introuvable'; END IF;
  IF v_sub.status <> 'active' THEN RAISE EXCEPTION 'Inscription inactive'; END IF;

  v_amount := public.gsm_round_money((payload->>'amount')::double precision);
  IF v_amount <= 0 THEN RAISE EXCEPTION 'Montant invalide'; END IF;

  paid_before := COALESCE(v_sub.paid_amount, 0);
  remaining_after := public.gsm_round_money(GREATEST(v_sub.total_price - paid_before - v_amount, 0));
  new_due := COALESCE(payload->>'next_due_date', v_sub.due_date);

  IF remaining_after <= 0 OR (paid_before + v_amount) >= v_sub.total_price THEN
    new_due := to_char((date_trunc('month', v_sub.due_date::date) + INTERVAL '1 month')::date, 'YYYY-MM-DD');
    remaining_after := 0;
  END IF;

  -- Mois déjà réglé à l'avance (ex. inscription ou supplément du 26 au 31) : échéance suivante
  WHILE new_due IS NOT NULL AND v_sub.month_expected ? left(new_due, 7)
        AND COALESCE((v_sub.month_expected->>left(new_due, 7))::double precision, 1) <= 0.009
        AND guard < 24 LOOP
    new_due := to_char((date_trunc('month', new_due::date) + INTERVAL '1 month')::date, 'YYYY-MM-DD');
    guard := guard + 1;
  END LOOP;

  INSERT INTO public.payments (
    student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
    payment_method, payment_date, next_due_date, created_by
  ) VALUES (
    v_sub.student_id, v_sub.id, v_amount, v_sub.total_price, paid_before, remaining_after,
    COALESCE(payload->>'payment_method', 'especes'), v_date, new_due, p.id
  )
  RETURNING id INTO v_pay_id;

  UPDATE public.subscriptions SET
    paid_amount = paid_before + v_amount,
    remaining_amount = remaining_after,
    due_date = new_due,
    payment_status = CASE
      WHEN remaining_after <= 0 THEN 'paye'
      WHEN paid_before + v_amount > 0 THEN 'partiel'
      ELSE 'non_paye'
    END
  WHERE id = v_sub.id;

  receipt_no := 'GSM-' || to_char(NOW(), 'YYYYMMDD') || '-' || lpad(v_pay_id::text, 5, '0');
  INSERT INTO public.receipts (payment_id, receipt_number) VALUES (v_pay_id, receipt_no);
  UPDATE public.payments SET receipt_generated = 1 WHERE id = v_pay_id;

  RETURN jsonb_build_object('ok', true, 'payment_id', v_pay_id, 'receipt_number', receipt_no, 'remaining_after', remaining_after);
END;
$$;

-- 11. Frais d'inscription : montant lu dans les réglages ----------------------

CREATE OR REPLACE FUNCTION public.gsm_toggle_registration_fee(
  p_student_id INT,
  p_month TEXT,
  p_paid BOOLEAN,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u public.profiles;
  m TEXT := left(COALESCE(p_month, to_char(CURRENT_DATE, 'YYYY-MM')), 7);
  existing public.registration_fees;
  any_paid public.registration_fees;
  rec public.registration_fees;
  v_fee DOUBLE PRECISION;
BEGIN
  u := public.gsm_require_staff();
  IF u.role = 'ASSOCIE' THEN
    RAISE EXCEPTION 'Compte associé : lecture seule' USING ERRCODE = '42501';
  END IF;
  SELECT NULLIF(trim(value), '')::double precision INTO v_fee FROM public.settings WHERE key = 'pricing.registration_fee';
  IF v_fee IS NULL OR v_fee <= 0 THEN RAISE EXCEPTION 'Montant des frais d''inscription non configuré'; END IF;

  SELECT * INTO existing FROM public.registration_fees
  WHERE student_id = p_student_id AND month = m AND status = 'paid' LIMIT 1;

  IF p_paid THEN
    IF existing.id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'already_paid', true, 'fee', to_jsonb(existing));
    END IF;
    -- Payés une seule fois dans toute la scolarité de l'élève
    SELECT * INTO any_paid FROM public.registration_fees WHERE student_id = p_student_id AND status = 'paid' LIMIT 1;
    IF any_paid.id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'already_paid', true, 'fee', to_jsonb(any_paid));
    END IF;

    INSERT INTO public.registration_fees (student_id, month, amount, status, paid_by, notes)
    VALUES (p_student_id, m, v_fee, 'paid', u.id, p_note)
    RETURNING * INTO rec;

    INSERT INTO public.activity_logs (user_id, action, details)
    VALUES (u.id, 'frais_inscription_encaisse', format('Élève #%s · %s · %s DH', p_student_id, m, v_fee));

    RETURN jsonb_build_object('ok', true, 'already_paid', false, 'fee', to_jsonb(rec));
  ELSE
    IF existing.id IS NULL THEN
      RETURN jsonb_build_object('ok', true, 'already_cancelled', true);
    END IF;
    UPDATE public.registration_fees
    SET status = 'cancelled', cancelled_at = now(), cancelled_by = u.id, notes = COALESCE(p_note, notes)
    WHERE id = existing.id
    RETURNING * INTO rec;
    INSERT INTO public.activity_logs (user_id, action, details)
    VALUES (u.id, 'frais_inscription_annule', format('Élève #%s · %s · annulation %s DH (id #%s)', p_student_id, m, existing.amount, existing.id));
    RETURN jsonb_build_object('ok', true, 'cancelled', true, 'fee', to_jsonb(rec));
  END IF;
END;
$$;

-- 12. Suivi de classe : expose month_expected et allocated_subject_id ----------

CREATE OR REPLACE FUNCTION public.gsm_class_tracking_context(p_level_id INT, p_month TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  month TEXT := COALESCE(NULLIF(left(p_month, 7), ''), to_char(CURRENT_DATE, 'YYYY-MM'));
  lev JSONB;
BEGIN
  PERFORM public.gsm_require_staff();
  SELECT to_jsonb(l) INTO lev FROM public.levels l WHERE l.id = p_level_id;
  IF lev IS NULL THEN RAISE EXCEPTION 'Niveau introuvable'; END IF;

  RETURN jsonb_build_object(
    'level', lev,
    'month', month,
    'today', to_char(CURRENT_DATE, 'YYYY-MM-DD'),
    'students', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'full_name', s.full_name, 'student_phone', s.student_phone,
        'parent_phone', s.parent_phone, 'status', s.status,
        'continuation_status', s.continuation_status, 'level_id', s.level_id
      ))
      FROM public.students s
      WHERE s.level_id = p_level_id AND s.status = 'active'
    ), '[]'::jsonb),
    'subscriptions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sub.id, 'student_id', sub.student_id, 'level_id', sub.level_id,
        'total_price', sub.total_price, 'paid_amount', sub.paid_amount,
        'remaining_amount', sub.remaining_amount, 'start_date', sub.start_date,
        'due_date', sub.due_date, 'status', sub.status, 'payment_status', sub.payment_status,
        'billing_rule', sub.billing_rule, 'billing_period_start', sub.billing_period_start,
        'first_payment_override', sub.first_payment_override, 'month_expected', sub.month_expected
      ))
      FROM public.subscriptions sub
      JOIN public.students s ON s.id = sub.student_id
      WHERE sub.level_id = p_level_id AND sub.status = 'active' AND s.status = 'active'
        AND COALESCE(s.continuation_status, 'continuing') <> 'stopped'
    ), '[]'::jsonb),
    'payments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'student_id', p.student_id, 'subscription_id', p.subscription_id,
        'amount', p.amount, 'payment_date', p.payment_date, 'allocated_subject_id', p.allocated_subject_id
      ))
      FROM public.payments p
      JOIN public.subscriptions sub ON sub.id = p.subscription_id
      WHERE sub.level_id = p_level_id
    ), '[]'::jsonb),
    'subscription_subject_ids', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'subscription_id', ss.subscription_id, 'subject_id', ss.subject_id, 'teacher_id', ss.teacher_id
      ))
      FROM public.subscription_subjects ss
      JOIN public.subscriptions sub ON sub.id = ss.subscription_id
      WHERE sub.level_id = p_level_id
    ), '[]'::jsonb)
  );
END;
$$;

-- 13. Droits --------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.gsm_billing_rule(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsm_pack_price(INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsm_month_expected(public.subscriptions, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsm_paid_in_month(INT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsm_apply_scheduled_changes(INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsm_preview_subject_change(INT, INT[], TEXT, TEXT, DOUBLE PRECISION) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsm_apply_subject_change(INT, INT[], TEXT, TEXT, DOUBLE PRECISION, BOOLEAN, DOUBLE PRECISION, TEXT, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gsm_billing_rule(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_pack_price(INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_month_add(TEXT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_apply_scheduled_changes(INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_preview_subject_change(INT, INT[], TEXT, TEXT, DOUBLE PRECISION) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_apply_subject_change(INT, INT[], TEXT, TEXT, DOUBLE PRECISION, BOOLEAN, DOUBLE PRECISION, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_preview_first_payment(TEXT, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_enroll_student(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_record_payment(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_class_tracking_context(INT, TEXT) TO authenticated;

-- L'ancienne fonction d'ajout acceptait un montant venu de l'interface :
-- elle délègue désormais au calcul côté base (même signature, compatibilité).
CREATE OR REPLACE FUNCTION public.gsm_add_subject_and_pay(
  p_subscription_id INT,
  p_subject_id INT,
  p_new_total_price DOUBLE PRECISION,
  p_effective_mode TEXT DEFAULT 'this_month',
  p_effective_month TEXT DEFAULT NULL,
  p_collect_now BOOLEAN DEFAULT false,
  p_collect_amount DOUBLE PRECISION DEFAULT 0,
  p_payment_method TEXT DEFAULT 'especes',
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.gsm_apply_subject_change(
    p_subscription_id, ARRAY[p_subject_id], to_char(CURRENT_DATE, 'YYYY-MM-DD'),
    CASE WHEN p_effective_mode = 'next_month' THEN 'next_month' ELSE 'this_month' END,
    NULL, p_collect_now, NULL, p_payment_method, p_idempotency_key);
END;
$$;

-- 14. Lecture des nouvelles colonnes (la table subscriptions est lisible colonne par colonne)
GRANT SELECT (month_expected, formula_code) ON public.subscriptions TO authenticated;
