#!/usr/bin/env node
/**
 * Crée les 3 comptes Supabase Auth + profils (ADMIN ×2, SECRÉTAIRE ×1).
 * Les mots de passe viennent UNIQUEMENT de l’environnement — jamais en clair dans Git.
 *
 *   export SUPABASE_URL='https://xxx.supabase.co'
 *   export SUPABASE_SERVICE_ROLE_KEY='…'   # console Supabase → Settings → API (jamais dans le front)
 *   export GSM_AUTH_USERS='[{"email":"admin@gmail.com","name":"Administrateur","role":"ADMIN","password":"…"},…]'
 *   node scripts/supabase/create-center-auth-users.cjs
 *
 * Chaque personne change son mot de passe à la première connexion (must_change_password).
 */
const { createClient } = require('@supabase/supabase-js');

async function main() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const raw = process.env.GSM_AUTH_USERS;
  if (!url || !key || !raw) {
    console.error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY et GSM_AUTH_USERS sont requis.');
    process.exit(2);
  }
  let users;
  try {
    users = JSON.parse(raw);
  } catch {
    console.error('GSM_AUTH_USERS doit être un JSON tableau.');
    process.exit(2);
  }
  if (!Array.isArray(users) || users.length !== 3) {
    console.error('Attendu : exactement 3 comptes dans GSM_AUTH_USERS.');
    process.exit(2);
  }

  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

  for (const u of users) {
    if (!u.email || !u.password || !u.role || !u.name) {
      throw new Error('Chaque compte doit avoir email, password, role, name');
    }
    if (!['ADMIN', 'SECRETAIRE'].includes(u.role)) throw new Error(`Rôle invalide : ${u.role}`);
    if (String(u.password).length < 8) throw new Error(`Mot de passe trop court pour ${u.email}`);

    const { data, error } = await admin.auth.admin.createUser({
      email: u.email,
      password: u.password,
      email_confirm: true,
      user_metadata: {
        name: u.name,
        role: u.role,
        must_change_password: true,
      },
    });
    if (error) {
      if (/already/i.test(error.message)) {
        console.log(`Existe déjà : ${u.email} — mise à jour profil/rôle`);
        const { data: listed } = await admin.auth.admin.listUsers({ perPage: 200 });
        const existing = listed?.users?.find((x) => x.email === u.email);
        if (!existing) throw error;
        await admin.auth.admin.updateUserById(existing.id, {
          password: u.password,
          user_metadata: { name: u.name, role: u.role, must_change_password: true },
        });
        await admin.from('profiles').upsert({
          id: existing.id,
          name: u.name,
          email: u.email,
          role: u.role,
          status: 'active',
          must_change_password: true,
        });
        continue;
      }
      throw error;
    }
    console.log(`Créé : ${u.email} / ${u.role} (id ${data.user.id})`);
  }
  console.log('OK — ne conservez pas GSM_AUTH_USERS dans l’historique du shell.');
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
