-- =====================================================================
-- GSM Mohammedia — 25 déc. 2026 — Comptes élèves (+ correctif de sécurité)
--   * Nouveau rôle ELEVE : l'élève se connecte, voit sa fiche (sans argent)
--     et peut seulement ajouter son numéro et sa photo.
--   * La photo est rangée dans un stockage privé (dossier = numéro de l'élève).
--   * Correctif : un compte ne peut plus changer lui-même son rôle, son statut
--     ou son e-mail (seul l'admin le peut).
--   * Les fonctions du personnel refusent désormais tout rôle hors personnel.
-- Additive et réexécutable. Ne modifie aucune donnée existante.
-- =====================================================================

-- 1. Rôle ELEVE + lien compte → élève
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check CHECK (role IN ('ADMIN', 'SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE', 'ELEVE'));
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS student_id INTEGER REFERENCES public.students(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_student_id_key ON public.profiles(student_id) WHERE student_id IS NOT NULL;

ALTER TABLE public.students ADD COLUMN IF NOT EXISTS photo_path TEXT;
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS photo_updated_at TEXT;

-- Le profil (relu après l'ajout de colonne)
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

-- 2. Fonctions du personnel : refus pour tout rôle hors personnel (élève…)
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
  IF p.role NOT IN ('ADMIN', 'SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE') THEN
    RAISE EXCEPTION 'Accès réservé au personnel du centre' USING ERRCODE = '42501';
  END IF;
  RETURN p;
END;
$$;

-- Qui suis-je : aussi pour l'élève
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
  SELECT * INTO p FROM public.gsm_profile();
  IF p.id IS NULL THEN
    RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'user', jsonb_build_object(
      'id', p.id,
      'name', p.name,
      'username', p.email,
      'email', p.email,
      'role', p.role,
      'status', p.status,
      'student_id', p.student_id,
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
  SELECT * INTO p FROM public.gsm_profile();
  IF p.id IS NULL THEN
    RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('gsm.self_profile', 'on', true);
  UPDATE public.profiles SET must_change_password = false WHERE id = p.id;
  RETURN public.gsm_me();
END;
$$;

-- 3. Écritures : élève bloqué partout (sauf sa propre fiche via la fonction dédiée)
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
     AND NOT (TG_TABLE_NAME = 'profiles' AND TG_OP = 'UPDATE' AND current_setting('gsm.self_profile', true) = 'on') THEN
    RAISE EXCEPTION 'Compte élève : modification non autorisée' USING ERRCODE = '42501';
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
    'teacher_remuneration_history','monthly_closures','monthly_closure_events',
    'registration_fees','scheduled_subject_changes','absences','daily_cash_entries','teacher_rate_changes'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS gsm_block_associe_write ON public.%I', t);
      EXECUTE format(
        'CREATE TRIGGER gsm_block_associe_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.gsm_block_associe_write()',
        t
      );
    END IF;
  END LOOP;
END $$;

-- 4. Correctif : seul l'admin change le rôle, le statut, l'e-mail ou l'élève lié d'un compte
CREATE OR REPLACE FUNCTION public.gsm_protect_profile_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- auth.uid() vide = opération serveur (éditeur SQL, migration) : autorisée
  IF auth.uid() IS NULL OR public.gsm_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.student_id IS DISTINCT FROM OLD.student_id
     OR NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Seul l''administrateur peut modifier le rôle ou le statut d''un compte' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS gsm_protect_profile_fields ON public.profiles;
CREATE TRIGGER gsm_protect_profile_fields BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.gsm_protect_profile_fields();

-- Calcul des parts : pas pour les visiteurs ni les élèves (contient les pourcentages des profs)
REVOKE ALL ON FUNCTION public.gsm_compute_splits(INT, INT[], DOUBLE PRECISION) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_compute_splits(INT, INT[], DOUBLE PRECISION) TO authenticated;

-- 5. L'admin crée le compte d'un élève
CREATE OR REPLACE FUNCTION public.gsm_create_student_account(
  p_student_id INT,
  p_email TEXT,
  p_password TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  new_id UUID := gen_random_uuid();
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_name TEXT;
BEGIN
  IF public.gsm_role() IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Réservé aux administrateurs' USING ERRCODE = '42501';
  END IF;
  SELECT full_name INTO v_name FROM public.students WHERE id = p_student_id;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Élève introuvable';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE student_id = p_student_id) THEN
    RAISE EXCEPTION 'Cet élève a déjà un compte';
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
    jsonb_build_object('name', v_name, 'role', 'ELEVE', 'must_change_password', false),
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
  SET name = v_name, email = v_email, role = 'ELEVE', status = 'active',
      must_change_password = false, student_id = p_student_id
  WHERE id = new_id;

  RETURN new_id;
END;
$$;

-- 6. L'élève lit sa fiche (sans aucun montant)
CREATE OR REPLACE FUNCTION public.gsm_student_me()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  st public.students;
BEGIN
  SELECT * INTO p FROM public.gsm_profile();
  IF p.id IS NULL OR p.role <> 'ELEVE' OR p.student_id IS NULL THEN
    RAISE EXCEPTION 'Réservé aux élèves' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO st FROM public.students WHERE id = p.student_id;
  IF st.id IS NULL THEN
    RAISE EXCEPTION 'Fiche élève introuvable';
  END IF;
  RETURN jsonb_build_object(
    'student_id', st.id,
    'full_name', st.full_name,
    'level_name', (SELECT name FROM public.levels WHERE id = st.level_id),
    'student_phone', st.student_phone,
    'photo_path', st.photo_path,
    'photo_updated_at', st.photo_updated_at,
    'status', st.status,
    'subjects', COALESCE((
      SELECT jsonb_agg(DISTINCT sj.name)
      FROM public.subscriptions s
      JOIN public.subscription_subjects ss ON ss.subscription_id = s.id
      JOIN public.subjects sj ON sj.id = ss.subject_id
      WHERE s.student_id = st.id AND s.status = 'active'
    ), '[]'::jsonb)
  );
END;
$$;

-- 7. L'élève ajoute son numéro et sa photo (rien d'autre)
CREATE OR REPLACE FUNCTION public.gsm_student_update_contact(p_phone TEXT, p_photo_path TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles;
  v_phone TEXT := regexp_replace(COALESCE(p_phone, ''), '[\s.\-()]', '', 'g');
  v_photo TEXT := NULLIF(btrim(COALESCE(p_photo_path, '')), '');
BEGIN
  SELECT * INTO p FROM public.gsm_profile();
  IF p.id IS NULL OR p.role <> 'ELEVE' OR p.student_id IS NULL THEN
    RAISE EXCEPTION 'Réservé aux élèves' USING ERRCODE = '42501';
  END IF;
  IF v_phone = '' THEN
    v_phone := NULL;
  ELSIF v_phone !~ '^(\+212|00212|0)[5-7][0-9]{8}$' THEN
    RAISE EXCEPTION 'Numéro invalide : 10 chiffres, par exemple 06 12 34 56 78';
  END IF;
  IF v_photo IS NOT NULL AND (v_photo !~ ('^' || p.student_id || '/[A-Za-z0-9._-]+$') OR length(v_photo) > 120) THEN
    RAISE EXCEPTION 'Photo invalide';
  END IF;
  PERFORM set_config('gsm.student_self', 'on', true);
  UPDATE public.students
  SET student_phone = COALESCE(v_phone, student_phone),
      photo_path = COALESCE(v_photo, photo_path),
      photo_updated_at = CASE WHEN v_photo IS NOT NULL THEN to_char(now(), 'YYYY-MM-DD HH24:MI:SS') ELSE photo_updated_at END,
      updated_at = to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
  WHERE id = p.student_id;
  PERFORM set_config('gsm.student_self', 'off', true);
  RETURN public.gsm_student_me();
END;
$$;

REVOKE ALL ON FUNCTION public.gsm_create_student_account(INT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_create_student_account(INT, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.gsm_student_me() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_student_me() TO authenticated;
REVOKE ALL ON FUNCTION public.gsm_student_update_contact(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_student_update_contact(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_me() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_set_password_changed() TO authenticated;

-- 8. Stockage privé des photos (seulement sur Supabase, ignoré ailleurs)
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('student-photos', 'student-photos', false, 3145728, ARRAY['image/jpeg', 'image/png', 'image/webp'])
  ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 3145728,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

  EXECUTE 'DROP POLICY IF EXISTS gsm_student_photo_insert ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS gsm_student_photo_update ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS gsm_student_photo_select ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS gsm_student_photo_delete ON storage.objects';
  -- L'élève dépose seulement dans son dossier (= son numéro d'élève)
  EXECUTE $p$CREATE POLICY gsm_student_photo_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'student-photos'
      AND (storage.foldername(name))[1] = (SELECT student_id::text FROM public.profiles WHERE id = auth.uid() AND role = 'ELEVE' AND status = 'active'))$p$;
  EXECUTE $p$CREATE POLICY gsm_student_photo_update ON storage.objects FOR UPDATE TO authenticated
    USING (bucket_id = 'student-photos'
      AND (storage.foldername(name))[1] = (SELECT student_id::text FROM public.profiles WHERE id = auth.uid() AND role = 'ELEVE' AND status = 'active'))$p$;
  -- Voir la photo : l'élève (la sienne) et le personnel du centre
  EXECUTE $p$CREATE POLICY gsm_student_photo_select ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'student-photos' AND (
      (storage.foldername(name))[1] = (SELECT student_id::text FROM public.profiles WHERE id = auth.uid() AND role = 'ELEVE' AND status = 'active')
      OR public.gsm_role() IN ('ADMIN', 'SECRETAIRE')))$p$;
  EXECUTE $p$CREATE POLICY gsm_student_photo_delete ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'student-photos' AND public.gsm_role() = 'ADMIN')$p$;
END $$;
