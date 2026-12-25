-- =====================================================================
-- GSM Mohammedia — 25 déc. 2026 — Compte commun pour tous les élèves
--   Un seul compte (rôle ELEVE, sans élève lié) : l'élève cherche son nom
--   et COMPLÈTE son numéro et sa photo. Il ne peut jamais remplacer
--   un numéro ou une photo déjà enregistrés (la secrétaire s'en charge).
--   Aucun numéro ni aucune photo existants ne sont montrés sur ce compte.
-- Additive et réexécutable. Ne modifie aucune donnée existante.
-- =====================================================================

-- Le compte commun = profil ELEVE sans élève lié
CREATE OR REPLACE FUNCTION public.gsm_is_student_kiosk()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND status = 'active' AND role = 'ELEVE' AND student_id IS NULL
  )
$$;

-- 1. L'admin crée le compte commun
CREATE OR REPLACE FUNCTION public.gsm_create_student_kiosk_account(p_email TEXT, p_password TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  new_id UUID := gen_random_uuid();
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
BEGIN
  IF public.gsm_role() IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Réservé aux administrateurs' USING ERRCODE = '42501';
  END IF;
  IF position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'L''identifiant doit être un e-mail';
  END IF;
  IF p_password IS NULL OR length(p_password) < 6 THEN
    RAISE EXCEPTION 'Mot de passe trop court (6 caractères minimum)';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email) THEN
    RAISE EXCEPTION 'Cet e-mail existe déjà';
  END IF;

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) VALUES (
    '00000000-0000-0000-0000-000000000000', new_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('name', 'Élèves (compte commun)', 'role', 'ELEVE', 'must_change_password', false),
    now(), now(), '', '', '', ''
  );
  INSERT INTO auth.identities (
    id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(), new_id,
    jsonb_build_object('sub', new_id::text, 'email', v_email, 'email_verified', true),
    'email', new_id::text, now(), now(), now()
  );
  UPDATE public.profiles
  SET name = 'Élèves (compte commun)', email = v_email, role = 'ELEVE', status = 'active',
      must_change_password = false, student_id = NULL
  WHERE id = new_id;
  RETURN new_id;
END;
$$;

-- 2. Chercher son nom (nom + classe + ce qui manque ; jamais le numéro ni la photo)
CREATE OR REPLACE FUNCTION public.gsm_kiosk_find_students(p_q TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q TEXT := btrim(COALESCE(p_q, ''));
BEGIN
  IF NOT public.gsm_is_student_kiosk() THEN
    RAISE EXCEPTION 'Réservé au compte commun des élèves' USING ERRCODE = '42501';
  END IF;
  IF length(v_q) < 2 THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(x ORDER BY x->>'full_name')
    FROM (
      SELECT jsonb_build_object(
        'id', st.id,
        'full_name', st.full_name,
        'level_name', l.name,
        'needs_phone', COALESCE(btrim(st.student_phone), '') = '',
        'needs_photo', st.photo_path IS NULL
      ) AS x
      FROM public.students st
      LEFT JOIN public.levels l ON l.id = st.level_id
      WHERE st.status = 'active'
        AND st.full_name ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
      ORDER BY st.full_name
      LIMIT 20
    ) s
  ), '[]'::jsonb);
END;
$$;

-- 3. Compléter : seulement ce qui manque (jamais remplacer)
CREATE OR REPLACE FUNCTION public.gsm_kiosk_fill(p_student_id INT, p_phone TEXT, p_photo_path TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  st public.students;
  v_phone TEXT := regexp_replace(COALESCE(p_phone, ''), '[\s.\-()]', '', 'g');
  v_photo TEXT := NULLIF(btrim(COALESCE(p_photo_path, '')), '');
  set_phone BOOLEAN := false;
  set_photo BOOLEAN := false;
BEGIN
  IF NOT public.gsm_is_student_kiosk() THEN
    RAISE EXCEPTION 'Réservé au compte commun des élèves' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO st FROM public.students WHERE id = p_student_id AND status = 'active';
  IF st.id IS NULL THEN
    RAISE EXCEPTION 'Élève introuvable';
  END IF;
  IF v_phone <> '' THEN
    IF v_phone !~ '^(\+212|00212|0)[5-7][0-9]{8}$' THEN
      RAISE EXCEPTION 'Numéro invalide : 10 chiffres, par exemple 06 12 34 56 78';
    END IF;
    IF COALESCE(btrim(st.student_phone), '') <> '' THEN
      RAISE EXCEPTION 'Un numéro est déjà enregistré. Pour le changer, voyez la secrétaire.';
    END IF;
    set_phone := true;
  END IF;
  IF v_photo IS NOT NULL THEN
    IF v_photo !~ ('^' || st.id || '/[A-Za-z0-9._-]+$') OR length(v_photo) > 120 THEN
      RAISE EXCEPTION 'Photo invalide';
    END IF;
    IF st.photo_path IS NOT NULL THEN
      RAISE EXCEPTION 'Une photo est déjà enregistrée. Pour la changer, voyez la secrétaire.';
    END IF;
    set_photo := true;
  END IF;
  IF NOT set_phone AND NOT set_photo THEN
    RAISE EXCEPTION 'Ajoute ton numéro ou ta photo';
  END IF;

  PERFORM set_config('gsm.student_self', 'on', true);
  UPDATE public.students
  SET student_phone = CASE WHEN set_phone THEN v_phone ELSE student_phone END,
      photo_path = CASE WHEN set_photo THEN v_photo ELSE photo_path END,
      photo_updated_at = CASE WHEN set_photo THEN to_char(now(), 'YYYY-MM-DD HH24:MI:SS') ELSE photo_updated_at END,
      updated_at = to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
  WHERE id = st.id;
  PERFORM set_config('gsm.student_self', 'off', true);

  PERFORM set_config('gsm.kiosk_log', 'on', true);
  INSERT INTO public.activity_logs (user_id, action, details)
  VALUES (auth.uid(), 'eleve_complete_fiche',
          st.full_name || ' : ' || concat_ws(' + ', CASE WHEN set_phone THEN 'numéro' END, CASE WHEN set_photo THEN 'photo' END));
  PERFORM set_config('gsm.kiosk_log', 'off', true);

  RETURN jsonb_build_object('ok', true, 'full_name', st.full_name, 'phone_saved', set_phone, 'photo_saved', set_photo);
END;
$$;

-- Le journal accepte l'écriture faite par cette fonction (et seulement elle)
CREATE OR REPLACE FUNCTION public.gsm_block_associe_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF public.gsm_role() = 'ASSOCIE' THEN
    RAISE EXCEPTION 'Compte associé : lecture seule' USING ERRCODE = '42501';
  END IF;
  IF public.gsm_role() = 'PROPRIETAIRE' THEN
    RAISE EXCEPTION 'Compte propriétaire : lecture seule' USING ERRCODE = '42501';
  END IF;
  IF public.gsm_role() = 'ELEVE'
     AND NOT (TG_TABLE_NAME = 'students' AND TG_OP = 'UPDATE' AND current_setting('gsm.student_self', true) = 'on')
     AND NOT (TG_TABLE_NAME = 'activity_logs' AND TG_OP = 'INSERT' AND current_setting('gsm.kiosk_log', true) = 'on')
     AND NOT (TG_TABLE_NAME = 'profiles' AND TG_OP = 'UPDATE' AND current_setting('gsm.self_profile', true) = 'on') THEN
    RAISE EXCEPTION 'Compte élève : modification non autorisée' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.gsm_is_student_kiosk() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_is_student_kiosk() TO authenticated;
REVOKE ALL ON FUNCTION public.gsm_create_student_kiosk_account(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_create_student_kiosk_account(TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.gsm_kiosk_find_students(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_kiosk_find_students(TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.gsm_kiosk_fill(INT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_kiosk_fill(INT, TEXT, TEXT) TO authenticated;

-- 4. Stockage : le compte commun dépose seulement pour un élève qui n'a pas encore de photo
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE 'DROP POLICY IF EXISTS gsm_kiosk_photo_insert ON storage.objects';
  EXECUTE $p$CREATE POLICY gsm_kiosk_photo_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'student-photos'
      AND public.gsm_is_student_kiosk()
      AND (storage.foldername(name))[1] IN (
        SELECT id::text FROM public.students WHERE status = 'active' AND photo_path IS NULL))$p$;
END $$;
