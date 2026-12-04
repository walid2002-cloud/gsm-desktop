-- Compte ASSOCIE : lecture du centre, aucune écriture.

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check CHECK (role IN ('ADMIN', 'SECRETAIRE', 'ASSOCIE'));

CREATE OR REPLACE FUNCTION public.gsm_block_associe_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF public.gsm_role() = 'ASSOCIE' THEN
    RAISE EXCEPTION 'Compte associé : lecture seule' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles','levels','subjects','level_subjects','teachers','teacher_subjects',
    'students','subscriptions','subscription_subjects','payments','receipts',
    'teacher_payments','charges','payment_call_logs','student_subject_history',
    'student_status_history','settings','pricing_packs','pricing_pack_levels',
    'pricing_pack_subjects','activity_logs','retargeting_contacts',
    'teacher_remuneration_history','monthly_closures','monthly_closure_events'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS gsm_block_associe_write ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER gsm_block_associe_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.gsm_block_associe_write()',
      t
    );
  END LOOP;
END $$;

-- Lecture associée (les politiques d'écriture restent admin / secrétaire).
DROP POLICY IF EXISTS levels_select_associe ON public.levels;
DROP POLICY IF EXISTS subjects_select_associe ON public.subjects;
DROP POLICY IF EXISTS level_subjects_select_associe ON public.level_subjects;
DROP POLICY IF EXISTS teachers_select_associe ON public.teachers;
DROP POLICY IF EXISTS teacher_subjects_select_associe ON public.teacher_subjects;
DROP POLICY IF EXISTS students_select_associe ON public.students;
DROP POLICY IF EXISTS subscriptions_select_associe ON public.subscriptions;
DROP POLICY IF EXISTS sub_subjects_select_associe ON public.subscription_subjects;
DROP POLICY IF EXISTS payments_select_associe ON public.payments;
DROP POLICY IF EXISTS receipts_select_associe ON public.receipts;
DROP POLICY IF EXISTS charges_select_associe ON public.charges;
DROP POLICY IF EXISTS closures_select_associe ON public.monthly_closures;
DROP POLICY IF EXISTS ssh_select_associe ON public.student_subject_history;

CREATE POLICY levels_select_associe ON public.levels FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY subjects_select_associe ON public.subjects FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY level_subjects_select_associe ON public.level_subjects FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY teachers_select_associe ON public.teachers FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY teacher_subjects_select_associe ON public.teacher_subjects FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY students_select_associe ON public.students FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY subscriptions_select_associe ON public.subscriptions FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY sub_subjects_select_associe ON public.subscription_subjects FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY payments_select_associe ON public.payments FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY receipts_select_associe ON public.receipts FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY charges_select_associe ON public.charges FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY closures_select_associe ON public.monthly_closures FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');
CREATE POLICY ssh_select_associe ON public.student_subject_history FOR SELECT TO authenticated USING (public.gsm_role() = 'ASSOCIE');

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
  IF public.gsm_role() NOT IN ('ADMIN', 'ASSOCIE') THEN
    RAISE EXCEPTION 'Réservé aux administrateurs' USING ERRCODE = '42501';
  END IF;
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
