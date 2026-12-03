
CREATE OR REPLACE FUNCTION public.gsm_month_state(p_month TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month TEXT := left(COALESCE(p_month, to_char(CURRENT_DATE, 'YYYY-MM')), 7);
  closure public.monthly_closures;
  events JSONB;
BEGIN
  PERFORM public.gsm_require_admin();
  SELECT * INTO closure FROM public.monthly_closures mc WHERE mc.month = v_month;
  SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC), '[]'::jsonb)
    INTO events FROM public.monthly_closure_events e WHERE e.month = v_month;
  RETURN jsonb_build_object(
    'month', v_month,
    'is_closed', (closure.id IS NOT NULL AND closure.status = 'closed'),
    'is_frozen', (closure.id IS NOT NULL AND closure.status = 'closed'),
    'closure', CASE WHEN closure.id IS NULL THEN NULL ELSE jsonb_build_object(
      'status', closure.status,
      'closed_at', closure.closed_at,
      'closed_by', closure.closed_by,
      'reopened_at', closure.reopened_at,
      'reopen_reason', closure.reopen_reason,
      'snapshot', closure.snapshot
    ) END,
    'events', events,
    'finance_context', public.gsm_admin_finance_context(v_month)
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
  v_month TEXT := left(p_month, 7);
BEGIN
  p := public.gsm_require_admin();
  IF v_month > to_char(CURRENT_DATE, 'YYYY-MM') THEN
    RAISE EXCEPTION 'Impossible de clôturer un mois futur';
  END IF;
  IF public.gsm_is_month_locked(v_month) THEN
    RAISE EXCEPTION 'Mois déjà clôturé';
  END IF;

  INSERT INTO public.monthly_closures (month, status, snapshot, closed_by)
  VALUES (v_month, 'closed', p_snapshot::text, p.id)
  ON CONFLICT (month) DO UPDATE SET
    status = 'closed',
    snapshot = EXCLUDED.snapshot,
    closed_at = to_char(NOW(), 'YYYY-MM-DD HH24:MI:SS'),
    closed_by = p.id,
    reopened_at = NULL,
    reopen_reason = NULL;

  INSERT INTO public.monthly_closure_events (month, action, snapshot, user_id)
  VALUES (v_month, 'close', p_snapshot::text, p.id);

  RETURN public.gsm_month_state(v_month);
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
  v_month TEXT := left(p_month, 7);
BEGIN
  p := public.gsm_require_admin();
  UPDATE public.monthly_closures SET
    status = 'reopened',
    reopened_at = to_char(NOW(), 'YYYY-MM-DD HH24:MI:SS'),
    reopened_by = p.id,
    reopen_reason = COALESCE(p_reason, '')
  WHERE monthly_closures.month = v_month AND status = 'closed';
  IF NOT FOUND THEN RAISE EXCEPTION 'Aucune clôture active pour %', v_month; END IF;

  INSERT INTO public.monthly_closure_events (month, action, reason, user_id)
  VALUES (v_month, 'reopen', p_reason, p.id);

  RETURN public.gsm_month_state(v_month);
END;
$$;
