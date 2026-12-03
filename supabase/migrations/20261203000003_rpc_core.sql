-- RPC métier GSM (SECURITY DEFINER + contrôle de rôle)

CREATE OR REPLACE FUNCTION public.gsm_round_money(amount DOUBLE PRECISION)
RETURNS DOUBLE PRECISION
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ROUND(COALESCE(amount, 0)::numeric, 2)::double precision
$$;

CREATE OR REPLACE FUNCTION public.gsm_require_staff()
RETURNS public.profiles
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
BEGIN
  SELECT * INTO p FROM public.gsm_profile();
  IF p.id IS NULL THEN
    RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
  END IF;
  RETURN p;
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_require_admin()
RETURNS public.profiles
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
BEGIN
  p := public.gsm_require_staff();
  IF p.role <> 'ADMIN' THEN
    RAISE EXCEPTION 'Réservé aux administrateurs' USING ERRCODE = '42501';
  END IF;
  RETURN p;
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_me()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
BEGIN
  p := public.gsm_require_staff();
  RETURN jsonb_build_object(
    'user', jsonb_build_object(
      'id', p.id,
      'name', p.name,
      'username', p.email,
      'email', p.email,
      'role', p.role,
      'status', p.status,
      'must_change_password', CASE WHEN p.must_change_password THEN 1 ELSE 0 END
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_set_password_changed()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
BEGIN
  p := public.gsm_require_staff();
  UPDATE public.profiles SET must_change_password = false WHERE id = p.id;
  RETURN public.gsm_me();
END;
$$;

-- Aperçu premier paiement (règles GSM)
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
  d DATE;
  day_n INT;
  monthly DOUBLE PRECISION;
  amount DOUBLE PRECISION;
  rule TEXT;
  next_due TEXT;
  covered TEXT;
BEGIN
  PERFORM public.gsm_require_staff();
  d := p_enrollment_date::date;
  day_n := EXTRACT(DAY FROM d)::int;
  monthly := public.gsm_round_money(p_monthly_price);
  next_due := to_char((date_trunc('month', d) + INTERVAL '1 month')::date, 'YYYY-MM-DD');

  IF p_override_amount IS NOT NULL AND public.gsm_is_admin() THEN
    rule := 'override';
    amount := public.gsm_round_money(p_override_amount);
    covered := to_char(d, 'YYYY-MM');
  ELSIF day_n <= 15 THEN
    rule := 'cas1_full_month';
    amount := monthly;
    covered := to_char(d, 'YYYY-MM');
  ELSIF day_n <= 20 THEN
    rule := 'cas2_half_month';
    amount := public.gsm_round_money(monthly / 2.0);
    covered := to_char(d, 'YYYY-MM');
  ELSE
    rule := 'cas3_next_month';
    amount := 0;
    covered := to_char((date_trunc('month', d) + INTERVAL '1 month')::date, 'YYYY-MM');
  END IF;

  RETURN jsonb_build_object(
    'rule', rule,
    'monthlyPrice', monthly,
    'amountDueToday', amount,
    'nextDueDate', next_due,
    'coveredMonth', covered
  );
END;
$$;

-- Split égal + taux professeur (mode assignment)
CREATE OR REPLACE FUNCTION public.gsm_compute_splits(
  p_level_id INT,
  p_subject_ids INT[],
  p_monthly_price DOUBLE PRECISION
)
RETURNS TABLE (
  subject_id INT,
  teacher_id INT,
  subject_amount DOUBLE PRECISION,
  teacher_percentage DOUBLE PRECISION,
  teacher_amount DOUBLE PRECISION,
  school_amount DOUBLE PRECISION,
  remuneration_mode TEXT,
  fixed_amount_per_student DOUBLE PRECISION
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n INT;
  slice DOUBLE PRECISION;
  sid INT;
  tid INT;
  mode TEXT;
  pct DOUBLE PRECISION;
  fixed DOUBLE PRECISION;
  t_amt DOUBLE PRECISION;
  s_amt DOUBLE PRECISION;
BEGIN
  n := COALESCE(array_length(p_subject_ids, 1), 0);
  IF n = 0 THEN
    RAISE EXCEPTION 'Au moins une matière est requise';
  END IF;
  slice := public.gsm_round_money(p_monthly_price / n);

  FOREACH sid IN ARRAY p_subject_ids LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.level_subjects ls WHERE ls.level_id = p_level_id AND ls.subject_id = sid
    ) THEN
      RAISE EXCEPTION 'Matière % non liée au niveau', sid;
    END IF;

    SELECT ts.teacher_id,
           COALESCE(ts.remuneration_mode, t.remuneration_type, 'percentage'),
           COALESCE(ts.percentage_override, t.default_percentage, 50),
           COALESCE(ts.fixed_amount_per_student, t.fixed_amount_per_student, 0)
      INTO tid, mode, pct, fixed
    FROM public.teacher_subjects ts
    JOIN public.teachers t ON t.id = ts.teacher_id AND t.status = 'active'
    WHERE ts.level_id = p_level_id AND ts.subject_id = sid
    LIMIT 1;

    IF tid IS NULL THEN
      mode := 'percentage';
      pct := 50;
      fixed := 0;
    END IF;

    IF mode = 'fixed_per_student' THEN
      t_amt := public.gsm_round_money(fixed);
      s_amt := public.gsm_round_money(slice - t_amt);
    ELSE
      t_amt := public.gsm_round_money(slice * pct / 100.0);
      s_amt := public.gsm_round_money(slice - t_amt);
    END IF;

    subject_id := sid;
    teacher_id := tid;
    subject_amount := slice;
    teacher_percentage := pct;
    teacher_amount := t_amt;
    school_amount := s_amt;
    remuneration_mode := mode;
    fixed_amount_per_student := fixed;
    RETURN NEXT;
  END LOOP;
END;
$$;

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
  r RECORD;
  receipt_no TEXT;
BEGIN
  p := public.gsm_require_staff();
  v_name := trim(payload->>'full_name');
  v_phone := NULLIF(trim(payload->>'student_phone'), '');
  v_level_id := (payload->>'level_id')::int;
  v_monthly := public.gsm_round_money((payload->>'total_price')::double precision);
  v_enroll := COALESCE(payload->>'enrollment_date', payload->>'start_date', to_char(CURRENT_DATE, 'YYYY-MM-DD'));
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
    CASE WHEN payload ? 'first_payment_override' THEN (payload->>'first_payment_override')::double precision ELSE NULL END
  );
  v_amount := (preview->>'amountDueToday')::double precision;
  v_due := preview->>'nextDueDate';
  v_rule := preview->>'rule';

  INSERT INTO public.students (full_name, student_phone, parent_phone, cycle, level_id, status, enrollment_date)
  VALUES (
    v_name,
    v_phone,
    NULLIF(trim(payload->>'parent_phone'), ''),
    v_cycle,
    v_level_id,
    'active',
    v_enroll
  )
  RETURNING id INTO v_student_id;

  INSERT INTO public.subscriptions (
    student_id, level_id, total_price, normal_reference_price, discount_amount,
    paid_amount, remaining_amount, start_date, due_date, status, payment_status,
    created_by, billing_rule, billing_period_start
  ) VALUES (
    v_student_id, v_level_id, v_monthly, v_monthly, 0,
    0, v_monthly, v_enroll, v_due, 'active',
    CASE WHEN v_amount <= 0 THEN 'paye' ELSE 'non_paye' END,
    p.id, v_rule, to_char(v_enroll::date, 'YYYY-MM')
  )
  RETURNING id INTO v_sub_id;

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
    ON CONFLICT (student_id, subject_id, level_id) DO UPDATE
      SET status = 'active', ended_at = NULL;
  END LOOP;

  IF v_amount > 0 AND COALESCE((payload->>'collect_payment')::boolean, true) THEN
    INSERT INTO public.payments (
      student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
      payment_method, payment_date, next_due_date, created_by
    ) VALUES (
      v_student_id, v_sub_id, v_amount, v_amount, 0, 0,
      COALESCE(payload->>'payment_method', 'especes'), v_enroll, v_due, p.id
    )
    RETURNING id INTO v_payment_id;

    UPDATE public.subscriptions
    SET paid_amount = v_amount,
        remaining_amount = 0,
        payment_status = 'paye'
    WHERE id = v_sub_id;

    receipt_no := 'GSM-' || to_char(NOW(), 'YYYYMMDD') || '-' || lpad(v_payment_id::text, 5, '0');
    INSERT INTO public.receipts (payment_id, receipt_number) VALUES (v_payment_id, receipt_no);
    UPDATE public.payments SET receipt_generated = 1 WHERE id = v_payment_id;
  END IF;

  INSERT INTO public.activity_logs (user_id, action, details)
  VALUES (p.id, 'enroll_student', jsonb_build_object('student_id', v_student_id, 'subscription_id', v_sub_id)::text);

  RETURN jsonb_build_object(
    'ok', true,
    'student_id', v_student_id,
    'subscription_id', v_sub_id,
    'payment_id', v_payment_id,
    'preview', preview
  );
END;
$$;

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
BEGIN
  p := public.gsm_require_staff();
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = (payload->>'subscription_id')::int FOR UPDATE;
  IF v_sub.id IS NULL THEN RAISE EXCEPTION 'Inscription introuvable'; END IF;
  IF v_sub.status <> 'active' THEN RAISE EXCEPTION 'Inscription inactive'; END IF;

  v_amount := public.gsm_round_money((payload->>'amount')::double precision);
  IF v_amount <= 0 THEN RAISE EXCEPTION 'Montant invalide'; END IF;
  v_date := COALESCE(payload->>'payment_date', to_char(CURRENT_DATE, 'YYYY-MM-DD'));

  paid_before := COALESCE(v_sub.paid_amount, 0);
  remaining_after := public.gsm_round_money(GREATEST(v_sub.total_price - paid_before - v_amount, 0));
  new_due := COALESCE(payload->>'next_due_date', v_sub.due_date);

  -- Si le mois est soldé, avancer l'échéance au 1er du mois suivant l'échéance actuelle
  IF remaining_after <= 0 OR (paid_before + v_amount) >= v_sub.total_price THEN
    new_due := to_char((date_trunc('month', v_sub.due_date::date) + INTERVAL '1 month')::date, 'YYYY-MM-DD');
    remaining_after := 0;
  END IF;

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

-- Lecture admin des lignes d'inscription (avec parts)
CREATE OR REPLACE FUNCTION public.gsm_subscription_subjects_admin(p_subscription_id INT)
RETURNS SETOF public.subscription_subjects
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.gsm_require_admin();
  RETURN QUERY SELECT * FROM public.subscription_subjects WHERE subscription_id = p_subscription_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_teachers_admin()
RETURNS SETOF public.teachers
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.gsm_require_admin();
  RETURN QUERY SELECT * FROM public.teachers ORDER BY full_name;
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_teacher_subjects_admin()
RETURNS SETOF public.teacher_subjects
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.gsm_require_admin();
  RETURN QUERY SELECT * FROM public.teacher_subjects;
END;
$$;

-- Liste d'appels (>15 jours de retard)
CREATE OR REPLACE FUNCTION public.gsm_call_list()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result JSONB;
BEGIN
  PERFORM public.gsm_require_staff();
  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb), '[]'::jsonb) INTO result
  FROM (
    SELECT s.id AS student_id, s.full_name, s.student_phone, s.parent_phone,
           sub.id AS subscription_id, sub.due_date, sub.total_price, sub.paid_amount, sub.remaining_amount,
           (CURRENT_DATE - sub.due_date::date) AS days_late
    FROM public.subscriptions sub
    JOIN public.students s ON s.id = sub.student_id
    WHERE sub.status = 'active'
      AND s.status = 'active'
      AND COALESCE(s.continuation_status, 'continuing') <> 'stopped'
      AND sub.due_date::date < CURRENT_DATE
      AND (CURRENT_DATE - sub.due_date::date) > 15
      AND COALESCE(sub.remaining_amount, sub.total_price) > 0
    ORDER BY sub.due_date, s.full_name
  ) t;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_dashboard()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  active_students INT;
  payments_today INT;
  amount_today DOUBLE PRECISION;
  due_today INT;
  overdue INT;
BEGIN
  p := public.gsm_require_staff();
  SELECT COUNT(*) INTO active_students FROM public.students WHERE status = 'active';
  SELECT COUNT(*), COALESCE(SUM(amount), 0) INTO payments_today, amount_today
  FROM public.payments WHERE payment_date = to_char(CURRENT_DATE, 'YYYY-MM-DD');
  SELECT COUNT(*) INTO due_today FROM public.subscriptions
  WHERE status = 'active' AND due_date = to_char(CURRENT_DATE, 'YYYY-MM-DD');
  SELECT COUNT(*) INTO overdue FROM public.subscriptions
  WHERE status = 'active' AND due_date::date < CURRENT_DATE AND COALESCE(remaining_amount, total_price) > 0;

  IF p.role = 'ADMIN' THEN
    RETURN jsonb_build_object(
      'activeStudents', active_students,
      'paymentsToday', payments_today,
      'amountToday', amount_today,
      'dueToday', due_today,
      'overdue', overdue
    );
  END IF;

  RETURN jsonb_build_object(
    'activeStudents', active_students,
    'paymentsToday', payments_today,
    'amountToday', amount_today,
    'dueToday', due_today,
    'overdue', overdue
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_export_backup()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  dump JSONB := '{}'::jsonb;
  t TEXT;
  q TEXT;
  data JSONB;
BEGIN
  PERFORM public.gsm_require_admin();
  FOREACH t IN ARRAY ARRAY[
    'profiles','levels','subjects','level_subjects','teachers','teacher_subjects',
    'students','subscriptions','subscription_subjects','payments','teacher_payments',
    'receipts','settings','pricing_packs','pricing_pack_levels','pricing_pack_subjects',
    'teacher_remuneration_history','charges','payment_call_logs','student_subject_history',
    'student_status_history','monthly_closures','monthly_closure_events','activity_logs',
    'retargeting_contacts'
  ] LOOP
    q := format('SELECT COALESCE(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) FROM %I x', t);
    EXECUTE q INTO data;
    dump := dump || jsonb_build_object(t, data);
  END LOOP;
  RETURN jsonb_build_object(
    'format', 'gsm-supabase-json-backup',
    'version', 1,
    'exported_at', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'tables', dump
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.gsm_me() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_set_password_changed() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_preview_first_payment(TEXT, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_enroll_student(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_record_payment(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_subscription_subjects_admin(INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_teachers_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_teacher_subjects_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_call_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_dashboard() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_export_backup() TO authenticated;
