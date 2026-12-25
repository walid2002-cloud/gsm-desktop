-- =====================================================================
-- GSM Mohammedia — 25 déc. 2026 — Avances aux profs
--   La secrétaire ou l'admin donne une avance à un prof (case des charges).
--   L'avance est un versement au prof (teacher_payments, note « Avance ») :
--   elle est déduite automatiquement de son salaire du mois
--   (« Déjà versé » / « Reste à verser ») et comptée dans l'argent sorti.
-- Additive et réexécutable : ne touche à aucune donnée existante.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.gsm_record_teacher_advance(
  p_teacher_id INT,
  p_amount DOUBLE PRECISION,
  p_date TEXT DEFAULT NULL,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := public.gsm_role();
  v_uid UUID := auth.uid();
  v_date DATE := COALESCE(NULLIF(left(p_date, 10), '')::date, (now() AT TIME ZONE 'Africa/Casablanca')::date);
  v_month TEXT;
  v_id INT;
  v_note TEXT := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF v_role NOT IN ('ADMIN', 'SECRETAIRE') THEN
    RAISE EXCEPTION 'Réservé à l''administration et au secrétariat' USING ERRCODE = '42501';
  END IF;
  IF p_teacher_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.teachers WHERE id = p_teacher_id) THEN
    RAISE EXCEPTION 'Professeur introuvable';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Le montant de l''avance doit être supérieur à 0';
  END IF;
  IF p_amount > 100000 THEN
    RAISE EXCEPTION 'Montant trop élevé';
  END IF;
  PERFORM public.gsm_assert_month_editable(to_char(v_date, 'YYYY-MM-DD'));
  v_month := to_char(v_date, 'YYYY-MM');

  INSERT INTO public.teacher_payments (
    teacher_id, amount, period_start, period_end, status, paid_at, notes, created_by
  ) VALUES (
    p_teacher_id,
    public.gsm_round_money(p_amount),
    v_month || '-01',
    to_char((date_trunc('month', v_date) + INTERVAL '1 month' - INTERVAL '1 day')::date, 'YYYY-MM-DD'),
    'partiel',
    to_char(v_date, 'YYYY-MM-DD'),
    'Avance' || COALESCE(' — ' || v_note, ''),
    v_uid
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_teacher_advances(p_month TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month TEXT := COALESCE(NULLIF(left(p_month, 7), ''), to_char((now() AT TIME ZONE 'Africa/Casablanca')::date, 'YYYY-MM'));
BEGIN
  IF public.gsm_role() NOT IN ('ADMIN', 'SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE') THEN
    RAISE EXCEPTION 'Réservé au personnel du centre' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', tp.id,
      'teacher_id', tp.teacher_id,
      'teacher_name', t.full_name,
      'amount', tp.amount,
      'date', left(COALESCE(NULLIF(tp.paid_at, ''), tp.created_at), 10),
      'note', NULLIF(btrim(regexp_replace(COALESCE(tp.notes, ''), '^Avance( — )?', '')), ''),
      'created_by_role', pr.role,
      'created_by_name', pr.name,
      'mine', tp.created_by = auth.uid(),
      'created_on', left(tp.created_at, 10)
    ) ORDER BY COALESCE(NULLIF(tp.paid_at, ''), tp.created_at) DESC, tp.id DESC)
    FROM public.teacher_payments tp
    LEFT JOIN public.teachers t ON t.id = tp.teacher_id
    LEFT JOIN public.profiles pr ON pr.id = tp.created_by
    WHERE tp.notes LIKE 'Avance%'
      AND left(tp.period_start, 7) = v_month
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.gsm_delete_teacher_advance(p_id INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := public.gsm_role();
  r public.teacher_payments;
BEGIN
  IF v_role NOT IN ('ADMIN', 'SECRETAIRE') THEN
    RAISE EXCEPTION 'Réservé à l''administration et au secrétariat' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.teacher_payments WHERE id = p_id;
  IF r.id IS NULL OR COALESCE(r.notes, '') NOT LIKE 'Avance%' THEN
    RAISE EXCEPTION 'Avance introuvable';
  END IF;
  PERFORM public.gsm_assert_month_editable(r.period_start);
  -- La secrétaire ne peut annuler que ses propres avances, le jour même
  IF v_role = 'SECRETAIRE' AND (
    r.created_by IS DISTINCT FROM auth.uid()
    OR left(r.created_at, 10) <> to_char((now() AT TIME ZONE 'Africa/Casablanca')::date, 'YYYY-MM-DD')
  ) THEN
    RAISE EXCEPTION 'Seule l''administration peut annuler cette avance' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.teacher_payments WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.gsm_record_teacher_advance(INT, DOUBLE PRECISION, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_record_teacher_advance(INT, DOUBLE PRECISION, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.gsm_teacher_advances(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_teacher_advances(TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.gsm_delete_teacher_advance(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_delete_teacher_advance(INT) TO authenticated;
