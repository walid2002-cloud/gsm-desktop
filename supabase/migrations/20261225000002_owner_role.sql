-- =====================================================================
-- GSM Mohammedia — 25 déc. 2026 — Rôle « Propriétaire »
--   * Voit seulement son tableau de bord (argent entré, sorti, salaires, gain).
--   * Lecture seule : toute écriture est refusée par la base.
-- Additive et réexécutable : ne touche à aucune donnée existante.
-- =====================================================================

-- 1. Nouveau rôle autorisé
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check CHECK (role IN ('ADMIN', 'SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE'));

-- 2. Lecture seule : le propriétaire ne peut rien écrire (même via une fonction)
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
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- Le blocage s'applique aussi aux tables ajoutées depuis (frais, absences, caisse, pourcentages…)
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

-- 3. Les chiffres financiers du mois : administration, associé et propriétaire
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
  IF public.gsm_role() NOT IN ('ADMIN', 'ASSOCIE', 'PROPRIETAIRE') THEN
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

-- 4. Caisse sur une période (entrées / sorties jour par jour) pour le tableau de bord
CREATE OR REPLACE FUNCTION public.gsm_owner_cash(p_from TEXT, p_to TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d1 DATE := left(p_from, 10)::date;
  d2 DATE := left(p_to, 10)::date;
BEGIN
  IF public.gsm_role() NOT IN ('ADMIN', 'ASSOCIE', 'PROPRIETAIRE') THEN
    RAISE EXCEPTION 'Réservé à la direction' USING ERRCODE = '42501';
  END IF;
  IF d2 < d1 OR d2 - d1 > 62 THEN
    RAISE EXCEPTION 'Période invalide';
  END IF;
  RETURN jsonb_build_object(
    'from', to_char(d1, 'YYYY-MM-DD'),
    'to', to_char(d2, 'YYYY-MM-DD'),
    'payments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'date', left(p.payment_date, 10), 'amount', p.amount,
        'student_name', st.full_name, 'level_name', l.name, 'method', p.payment_method
      ) ORDER BY p.payment_date, p.id)
      FROM public.payments p
      LEFT JOIN public.students st ON st.id = p.student_id
      LEFT JOIN public.subscriptions s ON s.id = p.subscription_id
      LEFT JOIN public.levels l ON l.id = s.level_id
      WHERE left(p.payment_date, 10)::date BETWEEN d1 AND d2
    ), '[]'::jsonb),
    'registration_fees', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'date', to_char((r.paid_at AT TIME ZONE 'Africa/Casablanca')::date, 'YYYY-MM-DD'),
        'amount', r.amount, 'student_name', st.full_name
      ) ORDER BY r.paid_at)
      FROM public.registration_fees r
      LEFT JOIN public.students st ON st.id = r.student_id
      WHERE r.status = 'paid'
        AND (r.paid_at AT TIME ZONE 'Africa/Casablanca')::date BETWEEN d1 AND d2
    ), '[]'::jsonb),
    'charges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', c.id, 'date', left(c.charge_date, 10), 'amount', c.amount, 'name', c.name)
        ORDER BY c.charge_date, c.id)
      FROM public.charges c
      WHERE left(c.charge_date, 10)::date BETWEEN d1 AND d2
    ), '[]'::jsonb),
    'teacher_payouts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', tp.id, 'date', left(COALESCE(NULLIF(tp.paid_at, ''), tp.created_at), 10),
        'amount', tp.amount, 'teacher_name', t.full_name
      ) ORDER BY tp.id)
      FROM public.teacher_payments tp
      LEFT JOIN public.teachers t ON t.id = tp.teacher_id
      WHERE tp.amount > 0
        AND left(COALESCE(NULLIF(tp.paid_at, ''), tp.created_at), 10)::date BETWEEN d1 AND d2
    ), '[]'::jsonb)
  );
END;
$$;

-- 5. Création de compte depuis l'application : rôle Propriétaire possible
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
  IF v_role NOT IN ('SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE') THEN
    RAISE EXCEPTION 'Seuls les comptes secrétaire, associé ou propriétaire peuvent être créés ici';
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

  -- Comptes en lecture seule : pas de changement de mot de passe forcé (ils ne peuvent rien écrire)
  v_must := v_role NOT IN ('ASSOCIE', 'PROPRIETAIRE');

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) VALUES (
    '00000000-0000-0000-0000-000000000000', new_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('name', v_name, 'role', v_role, 'must_change_password', v_must),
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
  SET name = v_name, email = v_email, role = v_role, status = 'active', must_change_password = v_must
  WHERE id = new_id;

  RETURN new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.gsm_owner_cash(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_owner_cash(TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.gsm_create_staff_user(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsm_create_staff_user(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsm_admin_finance_context(TEXT) TO authenticated;
