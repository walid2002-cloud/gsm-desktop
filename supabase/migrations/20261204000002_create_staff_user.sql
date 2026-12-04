-- Création d'un secrétaire ou d'un associé par un admin, sans Edge Function.
-- L'associé peut aussi lire le contexte financier (salaires, bilan).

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

CREATE OR REPLACE FUNCTION public.gsm_create_staff_user(
  p_email text,
  p_password text,
  p_name text,
  p_role text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  new_id uuid := gen_random_uuid();
  v_role text := upper(btrim(COALESCE(p_role, '')));
  v_email text := lower(btrim(COALESCE(p_email, '')));
  v_name text := btrim(COALESCE(p_name, ''));
  v_must boolean;
BEGIN
  IF public.gsm_role() IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Réservé aux administrateurs' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('SECRETAIRE', 'ASSOCIE') THEN
    RAISE EXCEPTION 'Seuls les comptes secrétaire ou associé peuvent être créés ici';
  END IF;
  IF position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'L''identifiant doit être un e-mail';
  END IF;
  IF p_password IS NULL OR length(p_password) < 6 THEN
    RAISE EXCEPTION 'Mot de passe trop court';
  END IF;
  IF v_name = '' THEN
    RAISE EXCEPTION 'Nom manquant';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email) THEN
    RAISE EXCEPTION 'Cet e-mail existe déjà';
  END IF;

  v_must := v_role <> 'ASSOCIE';

  INSERT INTO auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at,
    confirmation_token,
    email_change,
    email_change_token_new,
    recovery_token
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    new_id,
    'authenticated',
    'authenticated',
    v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('name', v_name, 'role', v_role, 'must_change_password', v_must),
    now(),
    now(),
    '',
    '',
    '',
    ''
  );

  INSERT INTO auth.identities (
    id,
    user_id,
    identity_data,
    provider,
    provider_id,
    last_sign_in_at,
    created_at,
    updated_at
  ) VALUES (
    gen_random_uuid(),
    new_id,
    jsonb_build_object('sub', new_id::text, 'email', v_email, 'email_verified', true),
    'email',
    new_id::text,
    now(),
    now(),
    now()
  );

  UPDATE public.profiles
  SET name = v_name,
      email = v_email,
      role = v_role,
      status = 'active',
      must_change_password = v_must
  WHERE id = new_id;

  RETURN new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.gsm_create_staff_user(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gsm_create_staff_user(text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.gsm_create_staff_user(text, text, text, text) TO authenticated;

SELECT 'create_fn_ok' AS result;
