# GSM Web — Supabase + Netlify (0 Express en production)

## Architecture

| Couche | Service |
|--------|---------|
| Interface React | **Netlify** (`netlify.toml` → `client/dist`) |
| Auth | **Supabase Auth** (e-mail + mot de passe) |
| Données | **Supabase Postgres** + **RLS** + RPC `gsm_*` |
| Client | `supabase-js` (`VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` uniquement) |

Interdit en prod : Express, Render, Neon, tunnel, PC serveur, `service_role` dans le navigateur ou GitHub.

## Limites plan Free Supabase (à connaître)

- Projet mis en **pause après ~7 jours sans activité** → premier accès lent (réveil) ou projet à « Restore ».
- 500 Mo base, 50 000 utilisateurs Auth mensuels (largement suffisant pour 3 comptes).
- Pas de SLA. Pour un centre ouvert tous les jours, surveiller la pause ou passer à un plan payant plus tard.
- Netlify Free : build OK pour un site statique ; bande passante limitée mais adaptée à GSM.

## Étapes dans ton compte Supabase

1. Créer un projet (région proche, ex. `eu-central-1`).
2. **SQL Editor** → coller dans l’ordre :
   - `supabase/migrations/20261203000001_schema.sql`
   - `supabase/migrations/20261203000002_rls.sql`
   - `supabase/migrations/20261203000003_rpc_core.sql`
3. Settings → API : copier **Project URL** et **anon public** (pas service_role).
4. Sur ton Mac (mots de passe uniquement en variables d’env, jamais dans le chat) :
   ```bash
   node scripts/supabase/seed-config-from-sqlite.cjs
   SUPABASE_DB_URL='postgresql://…' node scripts/supabase/seed-config-from-sqlite.cjs --apply
   SUPABASE_URL='…' SUPABASE_SERVICE_ROLE_KEY='…' \
   GSM_AUTH_USERS='[…3 comptes avec password…]' \
   node scripts/supabase/create-center-auth-users.cjs
   ```
5. Vérifier : 0 ligne dans `students`, `payments`, `charges`.

## Étapes Netlify

1. New site → GitHub `gsm-desktop`.
2. Build : déjà dans `netlify.toml`.
3. Env :
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Deploy. Ouvrir l’URL Netlify → connexion des 3 comptes → changer les mots de passe.

## Sauvegarde / restauration

- **Export** : admin connecté → Paramètres → Sauvegarde (RPC `gsm_export_backup`) ou SQL Editor `select gsm_export_backup()`.
- **Restauration** : projet de test Supabase + script (à lancer hors Git) qui lit le JSON et réinsère (même principe que `restore-pg-from-json.cjs`). Ne jamais coller le dump dans le dépôt.
- **Limite Free** : pas de PITR long ; exporter manuellement chaque semaine.

## Tests avant « prêt pour vrais élèves »

- [ ] Connexion 2 ADMIN + SECRÉTAIRE
- [ ] Secrétaire : `select teacher_percentage from subscription_subjects` → colonnes absentes / erreur
- [ ] Wafae crée élève + paiement ; admin le voit sur téléphone
- [ ] Persistance après déconnexion + redéploiement Netlify
- [ ] Mac éteint : site Netlify joignable
- [ ] PDF (impression navigateur) + totaux
- [ ] Restore backup sur projet test

Tant que cette liste n’est pas verte sur l’URL publiée : **GSM n’est pas prêt**.
