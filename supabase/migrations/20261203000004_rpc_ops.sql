-- Opérations centre : contexte finance ADMIN, clôture, import, verrou mois

CREATE OR REPLACE FUNCTION public.gsm_is_month_locked(p_month TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.monthly_closures
    WHERE month = left(p_month, 7) AND status = 'closed'
  );
$$;

CREATE OR REPLACE FUNCTION public.gsm_assert_month_editable(p_date TEXT)
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m TEXT := left(p_date, 7);
BEGIN
  IF public.gsm_is_month_locked(m) THEN
    RAISE EXCEPTION 'Le mois % est clôturé. Réouvrez-le pour modifier.', m
      USING ERRCODE = 'P0001';
  END IF;
END;
$$;

-- Contexte brut pour calculs paie / suivi (ADMIN) — chaque paiement une seule fois
CREATE OR REPLACE FUNCTION public.gsm_admin_finance_context(p_month TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  month TEXT := COALESCE(NULLIF(left(p_month, 7), ''), to_char(CURRENT_DATE, 'YYYY-MM'));
  ps TEXT;
  pe TEXT;
  y INT;
  mo INT;
BEGIN
  PERFORM public.gsm_require_admin();
  y := split_part(month, '-', 1)::int;
  mo := split_part(month, '-', 2)::int;
  ps := month || '-01';
  pe := to_char((make_date(y, mo, 1) + INTERVAL '1 month' - INTERVAL '1 day')::date, 'YYYY-MM-DD');

  RETURN jsonb_build_object(
    'month', month,
    'period_start', ps,
    'period_end', pe,
    'payments', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id)
      FROM public.payments p
      WHERE p.payment_date::date BETWEEN ps::date AND pe::date
    ), '[]'::jsonb),
    'all_payments', COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payments p), '[]'::jsonb),
    'subscriptions', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM public.subscriptions s), '[]'::jsonb),
    'subscription_subjects', COALESCE((SELECT jsonb_agg(to_jsonb(ss)) FROM public.subscription_subjects ss), '[]'::jsonb),
    'students', COALESCE((SELECT jsonb_agg(to_jsonb(st)) FROM public.students st), '[]'::jsonb),
    'teachers', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.teachers t), '[]'::jsonb),
    'teacher_subjects', COALESCE((SELECT jsonb_agg(to_jsonb(ts)) FROM public.teacher_subjects ts), '[]'::jsonb),
    'levels', COALESCE((SELECT jsonb_agg(to_jsonb(l)) FROM public.levels l), '[]'::jsonb),
    'subjects', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM public.subjects s), '[]'::jsonb),
    'teacher_payments', COALESCE((SELECT jsonb_agg(to_jsonb(tp)) FROM public.teacher_payments tp), '[]'::jsonb),
    'charges', COALESCE((
      SELECT jsonb_agg(to_jsonb(c)) FROM public.charges c
      WHERE left(c.charge_date, 7) = month
    ), '[]'::jsonb)
  );
END;
$$;

-- Contexte suivi classe (staff) — sans colonnes parts prof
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
        'billing_rule', sub.billing_rule, 'billing_period_start', sub.billing_period_start
      ))
      FROM public.subscriptions sub
      JOIN public.students s ON s.id = sub.student_id
      WHERE sub.level_id = p_level_id AND sub.status = 'active' AND s.status = 'active'
        AND COALESCE(s.continuation_status, 'continuing') <> 'stopped'
    ), '[]'::jsonb),
    'payments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'student_id', p.student_id, 'subscription_id', p.subscription_id,
        'amount', p.amount, 'payment_date', p.payment_date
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

CREATE OR REPLACE FUNCTION public.gsm_month_state(p_month TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  month TEXT := left(COALESCE(p_month, to_char(CURRENT_DATE, 'YYYY-MM')), 7);
  closure public.monthly_closures;
  events JSONB;
BEGIN
  PERFORM public.gsm_require_admin();
  SELECT * INTO closure FROM public.monthly_closures WHERE monthly_closures.month = month;
  SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC), '[]'::jsonb)
    INTO events FROM public.monthly_closure_events e WHERE e.month = month;

  RETURN jsonb_build_object(
    'month', month,
    'is_closed', closure.status = 'closed',
    'is_frozen', closure.status = 'closed',
    'closure', CASE WHEN closure.id IS NULL THEN NULL ELSE jsonb_build_object(
      'status', closure.status,
      'closed_at', closure.closed_at,
      'closed_by', closure.closed_by,
      'reopened_at', closure.reopened_at,
      'reopen_reason', closure.reopen_reason,
      'snapshot', closure.snapshot
    ) END,
    'events', events,
    'finance_context', public.gsm_admin_finance_context(month)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_close_month(p_month TEXT, p_snapshot JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  month TEXT := left(p_month, 7);
BEGIN
  p := public.gsm_require_admin();
  IF month > to_char(CURRENT_DATE, 'YYYY-MM') THEN
    RAISE EXCEPTION 'Impossible de clôturer un mois futur';
  END IF;
  IF public.gsm_is_month_locked(month) THEN
    RAISE EXCEPTION 'Mois déjà clôturé';
  END IF;

  INSERT INTO public.monthly_closures (month, status, snapshot, closed_by)
  VALUES (month, 'closed', p_snapshot::text, p.id)
  ON CONFLICT (month) DO UPDATE SET
    status = 'closed',
    snapshot = EXCLUDED.snapshot,
    closed_at = to_char(NOW(), 'YYYY-MM-DD HH24:MI:SS'),
    closed_by = p.id,
    reopened_at = NULL,
    reopen_reason = NULL;

  INSERT INTO public.monthly_closure_events (month, action, snapshot, user_id)
  VALUES (month, 'close', p_snapshot::text, p.id);

  RETURN public.gsm_month_state(month);
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_reopen_month(p_month TEXT, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  month TEXT := left(p_month, 7);
BEGIN
  p := public.gsm_require_admin();
  UPDATE public.monthly_closures SET
    status = 'reopened',
    reopened_at = to_char(NOW(), 'YYYY-MM-DD HH24:MI:SS'),
    reopened_by = p.id,
    reopen_reason = COALESCE(p_reason, '')
  WHERE monthly_closures.month = month AND status = 'closed';
  IF NOT FOUND THEN RAISE EXCEPTION 'Aucune clôture active pour %', month; END IF;

  INSERT INTO public.monthly_closure_events (month, action, reason, user_id)
  VALUES (month, 'reopen', p_reason, p.id);

  RETURN public.gsm_month_state(month);
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_record_teacher_payment(payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  id INT;
BEGIN
  p := public.gsm_require_admin();
  PERFORM public.gsm_assert_month_editable(COALESCE(payload->>'period_start', payload->>'paid_at', to_char(CURRENT_DATE, 'YYYY-MM-DD')));
  INSERT INTO public.teacher_payments (
    teacher_id, amount, period_start, period_end, status, paid_at, notes, created_by
  ) VALUES (
    (payload->>'teacher_id')::int,
    public.gsm_round_money((payload->>'amount')::double precision),
    payload->>'period_start',
    payload->>'period_end',
    COALESCE(payload->>'status', 'paye'),
    COALESCE(payload->>'paid_at', to_char(CURRENT_DATE, 'YYYY-MM-DD')),
    payload->>'notes',
    p.id
  ) RETURNING teacher_payments.id INTO id;
  RETURN jsonb_build_object('ok', true, 'id', id);
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_import_students_commit(p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  r JSONB;
  n_ok INT := 0;
  n_skip INT := 0;
  sid INT;
  lid INT;
  v_cycle TEXT;
BEGIN
  p := public.gsm_require_staff();
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    lid := (r->>'level_id')::int;
    SELECT cycle INTO v_cycle FROM public.levels WHERE id = lid;
    IF v_cycle IS NULL OR COALESCE(r->>'full_name', '') = '' THEN
      n_skip := n_skip + 1;
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.students
      WHERE status <> 'archive' AND lower(trim(full_name)) = lower(trim(r->>'full_name')) AND level_id = lid
    ) THEN
      n_skip := n_skip + 1;
      CONTINUE;
    END IF;
    INSERT INTO public.students (full_name, student_phone, cycle, level_id, status, enrollment_date)
    VALUES (
      trim(r->>'full_name'),
      NULLIF(trim(r->>'phone'), ''),
      v_cycle,
      lid,
      'active',
      COALESCE(NULLIF(r->>'enrollment_date', ''), to_char(CURRENT_DATE, 'YYYY-MM-DD'))
    );
    n_ok := n_ok + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'created', n_ok, 'skipped', n_skip);
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_import_teachers_commit(p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  r JSONB;
  n_ok INT := 0;
  tid INT;
BEGIN
  p := public.gsm_require_admin();
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    IF COALESCE(trim(r->>'full_name'), '') = '' THEN CONTINUE; END IF;
    INSERT INTO public.teachers (full_name, phone, email, default_percentage, status)
    VALUES (
      trim(r->>'full_name'),
      NULLIF(trim(r->>'phone'), ''),
      NULLIF(trim(r->>'email'), ''),
      COALESCE((r->>'percentage')::double precision, 50),
      'active'
    )
    RETURNING id INTO tid;
    IF r ? 'level_id' AND r ? 'subject_id' THEN
      INSERT INTO public.teacher_subjects (teacher_id, level_id, subject_id, percentage_override, remuneration_mode)
      VALUES (
        tid, (r->>'level_id')::int, (r->>'subject_id')::int,
        (r->>'percentage')::double precision, 'percentage'
      )
      ON CONFLICT DO NOTHING;
    END IF;
    n_ok := n_ok + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'created', n_ok);
END;
$$;

-- Verrouillage mois sur encaissement / inscription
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

GRANT EXECUTE ON FUNCTION public.gsm_is_month_locked(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_admin_finance_context(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_class_tracking_context(INT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_month_state(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_close_month(TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_reopen_month(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_record_teacher_payment(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_import_students_commit(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_import_teachers_commit(JSONB) TO authenticated;

-- Réaffirme l'inscription avec verrouillage du mois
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
    CASE WHEN payload ? 'first_payment_override' THEN (payload->>'first_payment_override')::double precision ELSE NULL END
  );
  v_amount := (preview->>'amountDueToday')::double precision;
  v_due := preview->>'nextDueDate';
  v_rule := preview->>'rule';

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
    created_by, billing_rule, billing_period_start
  ) VALUES (
    v_student_id, v_level_id, v_monthly, v_monthly, 0,
    0, v_monthly, v_enroll, v_due, 'active',
    CASE WHEN v_amount <= 0 THEN 'paye' ELSE 'non_paye' END,
    p.id, v_rule, to_char(v_enroll::date, 'YYYY-MM')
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
      payment_method, payment_date, next_due_date, created_by
    ) VALUES (
      v_student_id, v_sub_id, v_amount, v_amount, 0, 0,
      COALESCE(payload->>'payment_method', 'especes'), v_enroll, v_due, p.id
    ) RETURNING id INTO v_payment_id;
    UPDATE public.subscriptions SET paid_amount = v_amount, remaining_amount = 0, payment_status = 'paye' WHERE id = v_sub_id;
    receipt_no := 'GSM-' || to_char(NOW(), 'YYYYMMDD') || '-' || lpad(v_payment_id::text, 5, '0');
    INSERT INTO public.receipts (payment_id, receipt_number) VALUES (v_payment_id, receipt_no);
    UPDATE public.payments SET receipt_generated = 1 WHERE id = v_payment_id;
  END IF;

  INSERT INTO public.activity_logs (user_id, action, details)
  VALUES (p.id, 'enroll_student', jsonb_build_object('student_id', v_student_id, 'subscription_id', v_sub_id)::text);

  RETURN jsonb_build_object(
    'ok', true, 'student_id', v_student_id, 'subscription_id', v_sub_id,
    'payment_id', v_payment_id, 'preview', preview
  );
END;
$$;
