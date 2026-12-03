-- RLS + helpers de rôle + vues sans colonnes financières

CREATE OR REPLACE FUNCTION public.gsm_profile()
RETURNS public.profiles
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.* FROM public.profiles p
  WHERE p.id = auth.uid() AND p.status = 'active'
$$;

CREATE OR REPLACE FUNCTION public.gsm_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.gsm_profile()
$$;

CREATE OR REPLACE FUNCTION public.gsm_is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.gsm_role() = 'ADMIN', false)
$$;

CREATE OR REPLACE FUNCTION public.gsm_is_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.gsm_role() IN ('ADMIN', 'SECRETAIRE')
$$;

-- Vues publiques (sans parts / % / salaires)
CREATE OR REPLACE VIEW public.teachers_directory
WITH (security_invoker = true) AS
SELECT id, full_name, phone, email, status, created_at
FROM public.teachers;

CREATE OR REPLACE VIEW public.subscription_subjects_public
WITH (security_invoker = true) AS
SELECT id, subscription_id, subject_id, teacher_id, subject_amount
FROM public.subscription_subjects;

CREATE OR REPLACE VIEW public.teacher_subjects_public
WITH (security_invoker = true) AS
SELECT id, teacher_id, level_id, subject_id, valid_from, valid_to, notes
FROM public.teacher_subjects;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.level_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_subject_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.retargeting_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_pack_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_pack_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_remuneration_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_closure_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_call_logs ENABLE ROW LEVEL SECURITY;

-- profiles
CREATE POLICY profiles_select_own_or_admin ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.gsm_is_admin());
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());
CREATE POLICY profiles_admin_all ON public.profiles FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());

-- catalogue : lecture staff, écriture admin
CREATE POLICY levels_select ON public.levels FOR SELECT TO authenticated USING (public.gsm_is_staff());
CREATE POLICY levels_admin ON public.levels FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());

CREATE POLICY subjects_select ON public.subjects FOR SELECT TO authenticated USING (public.gsm_is_staff());
CREATE POLICY subjects_admin ON public.subjects FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());

CREATE POLICY level_subjects_select ON public.level_subjects FOR SELECT TO authenticated USING (public.gsm_is_staff());
CREATE POLICY level_subjects_admin ON public.level_subjects FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());

-- teachers / teacher_subjects : SELECT base ADMIN seulement (secrétaire → vues)
CREATE POLICY teachers_admin ON public.teachers FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());

CREATE POLICY teacher_subjects_admin ON public.teacher_subjects FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());

-- Accès lecture aux vues directory (mêmes politiques via tables sous-jacentes)
-- Pour security_invoker, la secrétaire n'a pas SELECT sur teachers → il faut
-- des vues SECURITY DEFINER ou des politiques SELECT limitées.
-- Solution : politique SELECT sur teachers pour staff MAIS revoke colonnes sensibles.
REVOKE ALL ON public.teachers FROM authenticated, anon;
GRANT SELECT (id, full_name, phone, email, status, created_at) ON public.teachers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.teachers TO authenticated;
-- Re-appliquer : Postgres combine column grants. On retire les colonnes financières :
REVOKE SELECT (remuneration_type, fixed_amount_per_student, default_percentage) ON public.teachers FROM authenticated;

CREATE POLICY teachers_select_directory ON public.teachers FOR SELECT TO authenticated
  USING (public.gsm_is_staff());

REVOKE ALL ON public.teacher_subjects FROM authenticated, anon;
GRANT SELECT (id, teacher_id, level_id, subject_id, valid_from, valid_to, notes) ON public.teacher_subjects TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.teacher_subjects TO authenticated;
REVOKE SELECT (percentage_override, remuneration_mode, fixed_amount_per_student) ON public.teacher_subjects FROM authenticated;

CREATE POLICY teacher_subjects_select_safe ON public.teacher_subjects FOR SELECT TO authenticated
  USING (public.gsm_is_staff());
CREATE POLICY teacher_subjects_write_admin ON public.teacher_subjects FOR INSERT TO authenticated
  WITH CHECK (public.gsm_is_admin());
CREATE POLICY teacher_subjects_update_admin ON public.teacher_subjects FOR UPDATE TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY teacher_subjects_delete_admin ON public.teacher_subjects FOR DELETE TO authenticated
  USING (public.gsm_is_admin());

-- subscription_subjects : colonnes financières retirées pour authenticated
REVOKE ALL ON public.subscription_subjects FROM authenticated, anon;
GRANT SELECT (id, subscription_id, subject_id, teacher_id, subject_amount) ON public.subscription_subjects TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.subscription_subjects TO authenticated;
REVOKE SELECT (teacher_percentage, teacher_amount, school_amount, remuneration_mode, fixed_amount_per_student)
  ON public.subscription_subjects FROM authenticated;

CREATE POLICY sub_subjects_select ON public.subscription_subjects FOR SELECT TO authenticated
  USING (public.gsm_is_staff());
CREATE POLICY sub_subjects_write_staff ON public.subscription_subjects FOR INSERT TO authenticated
  WITH CHECK (public.gsm_is_staff());
CREATE POLICY sub_subjects_update_staff ON public.subscription_subjects FOR UPDATE TO authenticated
  USING (public.gsm_is_staff()) WITH CHECK (public.gsm_is_staff());
CREATE POLICY sub_subjects_delete_staff ON public.subscription_subjects FOR DELETE TO authenticated
  USING (public.gsm_is_staff());

-- subscriptions : masquer discount / normal_reference pour non-admin via colonnes
REVOKE ALL ON public.subscriptions FROM authenticated, anon;
GRANT SELECT (
  id, student_id, level_id, total_price, paid_amount, remaining_amount,
  start_date, due_date, status, payment_status, payment_method, notes,
  created_by, created_at, billing_rule, first_payment_override, billing_period_start
) ON public.subscriptions TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.subscriptions TO authenticated;
REVOKE SELECT (normal_reference_price, discount_amount) ON public.subscriptions FROM authenticated;

CREATE POLICY subscriptions_select ON public.subscriptions FOR SELECT TO authenticated USING (public.gsm_is_staff());
CREATE POLICY subscriptions_write ON public.subscriptions FOR INSERT TO authenticated WITH CHECK (public.gsm_is_staff());
CREATE POLICY subscriptions_update ON public.subscriptions FOR UPDATE TO authenticated
  USING (public.gsm_is_staff()) WITH CHECK (public.gsm_is_staff());
CREATE POLICY subscriptions_delete ON public.subscriptions FOR DELETE TO authenticated USING (public.gsm_is_admin());

-- students, payments, receipts, charges, call logs : staff
CREATE POLICY students_all_staff ON public.students FOR ALL TO authenticated
  USING (public.gsm_is_staff()) WITH CHECK (public.gsm_is_staff());
CREATE POLICY payments_all_staff ON public.payments FOR ALL TO authenticated
  USING (public.gsm_is_staff()) WITH CHECK (public.gsm_is_staff());
CREATE POLICY receipts_select_staff ON public.receipts FOR SELECT TO authenticated USING (public.gsm_is_staff());
CREATE POLICY receipts_insert_staff ON public.receipts FOR INSERT TO authenticated WITH CHECK (public.gsm_is_staff());
CREATE POLICY charges_all_staff ON public.charges FOR ALL TO authenticated
  USING (public.gsm_is_staff()) WITH CHECK (public.gsm_is_staff());
CREATE POLICY call_logs_all_staff ON public.payment_call_logs FOR ALL TO authenticated
  USING (public.gsm_is_staff()) WITH CHECK (public.gsm_is_staff());

-- ADMIN only financial / admin tables
CREATE POLICY teacher_payments_admin ON public.teacher_payments FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY teacher_rem_hist_admin ON public.teacher_remuneration_history FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY activity_admin ON public.activity_logs FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY retarget_admin ON public.retargeting_contacts FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY monthly_closures_admin ON public.monthly_closures FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY monthly_events_admin ON public.monthly_closure_events FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());

-- settings : sélection pricing pour secrétaire, tout pour admin
CREATE POLICY settings_select ON public.settings FOR SELECT TO authenticated
  USING (
    public.gsm_is_admin()
    OR (public.gsm_is_staff() AND key LIKE 'pricing.%')
  );
CREATE POLICY settings_admin_write ON public.settings FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());

-- pricing packs : lecture staff, écriture admin ; fixed_teacher_amount masqué
REVOKE ALL ON public.pricing_pack_subjects FROM authenticated, anon;
GRANT SELECT (id, pack_id, subject_id) ON public.pricing_pack_subjects TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.pricing_pack_subjects TO authenticated;
REVOKE SELECT (fixed_teacher_amount) ON public.pricing_pack_subjects FROM authenticated;

CREATE POLICY packs_select ON public.pricing_packs FOR SELECT TO authenticated USING (public.gsm_is_staff());
CREATE POLICY packs_admin ON public.pricing_packs FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY pack_levels_select ON public.pricing_pack_levels FOR SELECT TO authenticated USING (public.gsm_is_staff());
CREATE POLICY pack_levels_admin ON public.pricing_pack_levels FOR ALL TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY pack_subjects_select ON public.pricing_pack_subjects FOR SELECT TO authenticated USING (public.gsm_is_staff());
CREATE POLICY pack_subjects_admin_write ON public.pricing_pack_subjects FOR INSERT TO authenticated
  WITH CHECK (public.gsm_is_admin());
CREATE POLICY pack_subjects_admin_upd ON public.pricing_pack_subjects FOR UPDATE TO authenticated
  USING (public.gsm_is_admin()) WITH CHECK (public.gsm_is_admin());
CREATE POLICY pack_subjects_admin_del ON public.pricing_pack_subjects FOR DELETE TO authenticated
  USING (public.gsm_is_admin());

CREATE POLICY ssh_staff ON public.student_subject_history FOR ALL TO authenticated
  USING (public.gsm_is_staff()) WITH CHECK (public.gsm_is_staff());
CREATE POLICY status_hist_staff ON public.student_status_history FOR ALL TO authenticated
  USING (public.gsm_is_staff()) WITH CHECK (public.gsm_is_staff());

-- Droits de base : usage schéma + séquences. Pas de GRANT ALL sur les tables financières.
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.levels TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.subjects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.level_subjects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.students TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.receipts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.charges TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_call_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_subject_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_status_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pricing_packs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pricing_pack_levels TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.activity_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.retargeting_contacts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.teacher_payments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.teacher_remuneration_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.monthly_closures TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.monthly_closure_events TO authenticated;

-- Admin lit les colonnes financières uniquement via RPC SECURITY DEFINER (migration 003).
-- Rejouer les REVOKE colonnes (au cas où un GRANT table les aurait réouverts) :
REVOKE SELECT (remuneration_type, fixed_amount_per_student, default_percentage) ON public.teachers FROM authenticated;
REVOKE SELECT (percentage_override, remuneration_mode, fixed_amount_per_student) ON public.teacher_subjects FROM authenticated;
REVOKE SELECT (teacher_percentage, teacher_amount, school_amount, remuneration_mode, fixed_amount_per_student)
  ON public.subscription_subjects FROM authenticated;
REVOKE SELECT (normal_reference_price, discount_amount) ON public.subscriptions FROM authenticated;
REVOKE SELECT (fixed_teacher_amount) ON public.pricing_pack_subjects FROM authenticated;
