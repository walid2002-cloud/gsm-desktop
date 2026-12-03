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

## Source officielle

**Un seul système de vérité : Supabase.** Dès que Netlify est en production, ne plus créer d’élèves/paiements dans SQLite local. Le Mac ne sert qu’au seed initial et aux sauvegardes JSON.

## Site prod actuel

- URL : `https://incredible-malasada-34e7e1.netlify.app`
- Env Netlify : uniquement `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`
- Backups : `~/Documents/gsm-backups/` via `./scripts/supabase/export-backup.sh` (hors Git)

## Restauration test

Créer un **2ᵉ projet Supabase** de test, appliquer les migrations, puis :

```bash
SUPABASE_DB_URL='…test…' node scripts/supabase/restore-backup-json.cjs ~/Documents/gsm-backups/….json --confirm-overwrite
```

Ne jamais restaurer sur le projet prod sans `FORCE_PROD_RESTORE=1`.

## Étapes dans ton compte Supabase (sans m’envoyer de secrets)

1. Créer un projet (région proche, ex. Frankfurt / `eu-central-1`).
2. **SQL Editor** → exécuter **dans l’ordre** les fichiers :
   - `supabase/migrations/20261203000001_schema.sql`
   - `supabase/migrations/20261203000002_rls.sql`
   - `supabase/migrations/20261203000003_rpc_core.sql`
   - `supabase/migrations/20261203000004_rpc_ops.sql`
3. Settings → API : noter **Project URL** et clé **anon public** (jamais la `service_role` dans Netlify).
4. Sur ton Mac uniquement (variables d’environnement locales, **ne pas les coller dans le chat**) :
   ```bash
   npm run supabase:seed-config
   SUPABASE_DB_URL='postgresql://…pooler…' npm run supabase:seed-config -- --apply
   SUPABASE_URL='…' SUPABASE_SERVICE_ROLE_KEY='…' \
   GSM_AUTH_USERS='[{"email":"admin@gmail.com","name":"Administrateur","role":"ADMIN","password":"…"},{"email":"khalil@gmail.com","name":"Khalil","role":"ADMIN","password":"…"},{"email":"wafae@gmail.com","name":"Wafae","role":"SECRETAIRE","password":"…"}]' \
   npm run supabase:create-users
   ```
5. Dans le Table Editor : `students`, `payments`, `charges` = **0** ligne.

## Étapes Netlify

1. New site from Git → dépôt `gsm-desktop` (branch `main`).
2. Le fichier `netlify.toml` fixe déjà build et publish (`client/dist`).
3. Site settings → Environment variables (Build) :
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Deploy. Envoie-moi **seulement l’URL du site** (ex. `https://….netlify.app`) pour les tests publiés.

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
