-- =====================================================================
-- GSM Mohammedia — 25 déc. 2026 — Salaire des profs pour la secrétaire
--   La secrétaire paie les profs : elle doit voir le salaire exact dans le PDF.
--   Cette fonction donne seulement ce qu'il faut pour calculer les salaires
--   (inscriptions, matières, paiements, profs). Pas les charges du centre.
-- Additive et réexécutable : ne touche à aucune donnée.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.gsm_payroll_context(p_month TEXT DEFAULT NULL)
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
  IF public.gsm_role() NOT IN ('ADMIN', 'SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE') THEN
    RAISE EXCEPTION 'Réservé au personnel du centre' USING ERRCODE = '42501';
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
    'teacher_payments', COALESCE((SELECT jsonb_agg(to_jsonb(tp)) FROM public.teacher_payments tp), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gsm_payroll_context(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_payroll_context(TEXT) TO authenticated;
