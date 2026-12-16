// Base Postgres isolée (PGlite) : schéma Supabase du dépôt + stubs d'authentification.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'fs';
import path from 'path';

const MIG = new URL('../migrations/', import.meta.url).pathname;

const STUBS = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id UUID PRIMARY KEY, email TEXT, raw_user_meta_data JSONB DEFAULT '{}'::jsonb, encrypted_password TEXT, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), email_confirmed_at TIMESTAMPTZ, instance_id UUID, aud TEXT, role TEXT, raw_app_meta_data JSONB, confirmation_token TEXT, recovery_token TEXT, email_change_token_new TEXT, email_change TEXT);
CREATE TABLE auth.identities (id UUID, user_id UUID, provider_id TEXT, identity_data JSONB, provider TEXT, last_sign_in_at TIMESTAMPTZ, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ);
CREATE TABLE public._test_session (uid UUID);
INSERT INTO public._test_session VALUES (NULL);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT uid FROM public._test_session LIMIT 1 $$;
CREATE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
`;

export async function makeDb({ extra = [], exclude = [] } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(STUBS);
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith('.sql') && !exclude.includes(f)).sort();
  for (const f of [...files.map((x) => path.join(MIG, x)), ...extra]) {
    const sql = fs.readFileSync(f, 'utf8');
    try {
      await db.exec(sql);
    } catch (e) {
      throw new Error(`Migration ${path.basename(f)} : ${e.message}`);
    }
  }
  return db;
}

/** Crée un compte et l'utilise comme session courante. */
export async function loginAs(db, role = 'ADMIN', name = 'Test') {
  const id = crypto.randomUUID();
  await db.query(`UPDATE public._test_session SET uid = NULL`);
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, $2)`, [id, `${role.toLowerCase()}-${id.slice(0, 6)}@test.local`]);
  await db.query(`INSERT INTO public.profiles (id, name, role, email) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, name = EXCLUDED.name`, [id, name, role, `${id}@t`]).catch(async () => {
    await db.query(`UPDATE public.profiles SET role = $2, name = $3 WHERE id = $1`, [id, role, name]);
  });
  await db.query(`UPDATE public._test_session SET uid = $1`, [id]);
  return id;
}
