# GSM — Application desktop de gestion (soutien scolaire)

Application **Electron + React (Vite) + Node.js (Express) + SQLite** pour gérer élèves, abonnements, paiements, professeurs, revenus et rôles **Admin / Secrétaire**.

Emplacement du projet : `Desktop/gsm-school-desktop`.

## Prérequis

- Node.js **20+** recommandé pour `npm` / Vite (vous pouvez rester en **25** : l’API en `npm run dev` tourne avec le Node intégré à **Electron**, pas avec le Node du terminal). `electron-rebuild` compile `better-sqlite3` pour **Electron** uniquement.
- macOS / Windows (build Electron à ajuster selon plateforme).

## Installation

```bash
cd ~/Desktop/gsm-school-desktop
npm install
# postinstall : electron-rebuild → better-sqlite3 pour l’ABI **Electron**.
# `npm run dev:server` lance l’API via le binaire Electron (ELECTRON_RUN_AS_NODE), même ABI. Outils de build : Xcode CLT / VS si rebuild échoue.
```

Téléchargement du binaire **Electron** : laisser les scripts d’installation (`npm install` sans `--ignore-scripts`) si votre réseau autorise l’accès aux miroirs npm / GitHub.

## Lancer en développement

Trois processus : API locale, Vite, Electron.

```bash
npm run dev
```

- Interface dev : Vite sur **127.0.0.1**, port de départ `GSM_VITE_PORT` (défaut **5174**) ; si occupé, Vite incrémente. Le port réel est dans `.gsm-vite-port` pour Electron.
- API : `http://127.0.0.1:6828`.

## Comptes locaux (premier lancement)

Au **premier lancement local** (sans `DATABASE_URL`), la base SQLite crée les comptes `admin` (ADMIN) et `secretaire` (SECRETAIRE) s’ils n’existent pas. Les mots de passe initiaux se règlent avec `GSM_DEFAULT_ADMIN_PASSWORD` et `GSM_DEFAULT_SECRETARY_PASSWORD` (voir `.env.example`). En production / PostgreSQL, ces variables sont **obligatoires** : aucun mot de passe n’est inscrit dans le dépôt.

Changez les mots de passe après la première connexion. L’administrateur peut créer d’autres comptes **SECRETAIRE** depuis **Comptes**.

## Démarrage rapide (une commande)

```bash
npm start
```

Démarre **Vite** (interface) si besoin, puis **Electron** (l’API locale est lancée par Electron). Équivalent pratique à `npm run dev`, sans trois terminaux.

## Build production (application installable)

```bash
npm run build
open release/mac-arm64/GSM.app
```

`npm start` lance Electron, qui démarre l’API en arrière-plan et charge `client/dist`. Les appels API utilisent `http://127.0.0.1:6828` en build (voir `client/src/api/client.js`).

## Application installable (Mac / Windows)

Génère un **DMG** (macOS) ou un installateur **NSIS** (Windows) dans le dossier `release/` :

```bash
npm run build
# ou
npm run dist
```

Prérequis typiques : **macOS** — Xcode Command Line Tools ; **Windows** — outils de build si demandé par `electron-builder`. L’icône de l’app est `build/icon.png` (remplaçable par vos propres assets `.png` / conversion `.icns` / `.ico` si besoin).

## Emplacement de la base SQLite (données persistantes)

- **Dans l’application Electron** (dev ou installée), le fichier est **`gsm.sqlite` directement dans le dossier `userData`** de l’app (équivalent `app.getPath("userData")/gsm.sqlite`), par exemple :
  - macOS : `~/Library/Application Support/gsm-school-desktop/gsm.sqlite`
  - Windows : `%APPDATA%\gsm-school-desktop\gsm.sqlite`
- Le schéma utilise **`CREATE TABLE IF NOT EXISTS`** : la base n’est **jamais** recréée vide si elle existe déjà ; des migrations légères ajoutent des colonnes si nécessaire (`server/src/db/database.js`).
- Si une ancienne base existait dans `userData/gsm-data/gsm.sqlite`, elle est **copiée une fois** vers `userData/gsm.sqlite` au premier lancement après mise à jour.
- **`npm run dev`** : l’API utilise **le même chemin** que ci-dessus (données partagées avec l’app Electron), plus le dossier local `gsm-data-dev/` uniquement si vous lancez le serveur **sans** variable `GSM_DB_PATH`.

## Sauvegarde & restauration (admin)

- Menu **Administration → Paramètres** : chemin de la base, **Sauvegarder**, **Restaurer** (avec confirmations), **Ouvrir le dossier** des données.
- La secrétaire **n’a pas** accès à ces actions (réservé admin).

---

## 1. Structure des dossiers

```
gsm-school-desktop/
├── main-process/             # Process principal + preload (IPC sauvegarde)
├── server/src/
│   ├── index.js              # Express + montage des routes
│   ├── config.js
│   ├── db/
│   │   ├── database.js       # Connexion SQLite, seed premier lancement
│   │   └── schema.sql        # Schéma relationnel
│   ├── middleware/auth.js    # JWT + contrôle de rôle
│   ├── routes/               # Endpoints REST par domaine
│   └── services/             # Règles métier (statuts, revenus, splits)
├── client/
│   ├── vite.config.js
│   ├── index.html
│   └── src/
│       ├── api/              # Client HTTP + jeton
│       ├── auth/             # Contexte d’authentification
│       ├── layouts/          # Shell sidebar
│       ├── pages/            # Écrans secrétaire / admin
│       └── styles/
└── package.json
```

## 2. Schéma SQLite

Voir `server/src/db/schema.sql` : `users`, `students`, `levels`, `subjects`, `level_subjects`, `teachers`, `teacher_subjects`, `subscriptions`, `subscription_subjects`, `payments`, `teacher_payments`, `receipts`, `activity_logs`, `settings`.

Champs étendus utiles : `subscriptions.normal_reference_price`, `subscriptions.discount_amount`, `payments.total_due_snapshot`, `payments.remaining_after`, `teachers.remuneration_type`.

## 3. Écrans

**Secrétaire** : Dashboard, Élèves, Inscriptions, Paiements, Alertes, Reçus.

**Admin** : Dashboard financier, Élèves, Paiements, Professeurs, Paiement profs, Matières & tarifs packs, Comptes, Rapports Excel, Historique.

## 4. Composants React (principaux)

- `AuthContext` : session, login / logout.
- `Shell` : sidebar + zone de contenu + sauvegarde (IPC).
- Pages `pages/secretary/*` et `pages/admin/*` : tableaux, formulaires, appels `api()`.

## 5. Services backend

- `subscriptionSplit` : répartition **égale** du montant total d’un abonnement sur *n* matières, puis part prof / école selon le pourcentage par ligne.
- `paymentStatus` : `paye` / `partiel` / `non_paye` / `en_retard` + rafraîchissement périodique.
- `revenue` : ventilation des **paiements réels** (chaque encaissement est réparti sur les matières de l’abonnement, puis appliqué au % prof stocké sur `subscription_subjects`).

## 6. Rôles

- JWT dans `Authorization: Bearer …`.
- `SECRETAIRE` : pas d’accès aux routes financières sensibles (rapports admin, profs, teacher-payments, dashboard admin détaillé, liste globale des reçus admin, etc.). Le dashboard secrétaire est filtré côté API.
- `ADMIN` : accès complet.

## 7. Calculs revenus / professeurs

Pour chaque **paiement** `P` sur un abonnement :

1. `pool = P / nombre_de_matières`.
2. Pour chaque matière : `part_prof = pool * (teacher_percentage / 100)` (pourcentage issu de l’affectation prof ou défaut).
3. `part_ecole = pool - part_prof`.

Les montants **théoriques** sur l’abonnement (`subscription_subjects`) sont basés sur le **prix total** saisi ; la **comptabilité** des parts prof / école sur l’argent encaissé suit les **paiements réels** (voir `server/src/services/revenue.js`).

## 8. Alertes

Route `GET /api/alerts` : abonnements actifs avec reste à payer, échéance sous 3 jours ou statut retard ; couleurs calculées côté client (`badge`).

## 9. Reçus

`POST /api/receipts` : numéro unique `PREFIX-ANNÉE-NNNN` (préfixe `settings.receipt.prefix`, défaut `GSM`).

`GET /api/receipts/for-payment/:id` : données pour impression navigateur.

## 10. Variables d’environnement

Copier `.env.example` vers `.env` (fichier ignoré par Git). Ne jamais committer de secrets.

| Variable | Usage |
|----------|--------|
| `APP_MODE` | `local` (Electron + SQLite) ou `remote` (API web + PostgreSQL) |
| `GSM_API_PORT` / `PORT` | Port API (défaut `6828`) |
| `GSM_VITE_PORT` | Port Vite en dev (défaut `5174`) |
| `GSM_DB_PATH` | Fichier SQLite local |
| `DATABASE_URL` | PostgreSQL hébergé (active le moteur Postgres) |
| `GSM_JWT_SECRET` | Secret JWT — **requis** dès que `DATABASE_URL` ou `APP_MODE=remote` |
| `GSM_DEFAULT_ADMIN_PASSWORD` | Mot de passe admin initial — **requis** en remote |
| `GSM_DEFAULT_SECRETARY_PASSWORD` | Mot de passe secrétaire initial (optionnel en remote ; ignoré s’il est vide) |
| `CORS_ORIGIN` | Origine(s) du frontend Vercel, séparées par des virgules |
| `API_URL` / `GSM_API_URL` | URL HTTPS de l’API persistante — **variable serveur Vercel** (proxy `/api`), jamais `VITE_` |
| `VITE_API_URL` | Dev local uniquement. Ne pas la définir sur Vercel (elle irait dans le JS du navigateur) |

---

## Utilisation en ligne (cible actuelle : Supabase + Netlify)

Architecture retenue pour le **travail multi-appareils sans PC serveur** : interface sur **Netlify**, auth + Postgres + RLS sur **Supabase**, client `supabase-js`. Voir `docs/INVENTAIRE-SUPABASE.md` et `docs/SUPABASE-NETLIFY.md`. Les migrations SQL sont dans `supabase/migrations/`.

Le mode Express + SQLite reste disponible en local (`npm run web`) pour le bureau.

## Utilisation en ligne (ancienne piste Render + Neon — non retenue pour le Free 0 DH)

Architecture retenue : **un seul service web Render** sert l’interface React et l’API Express (`GSM_SERVE_CLIENT=1`), connecté à une base **PostgreSQL Neon**. Aucun PC du centre ne sert de serveur. L’API ne tourne pas en Function Vercel : PostgreSQL passe par `worker_threads` + `Atomics.wait` et demande un processus Node persistant. Ne jamais stocker les données dans un fichier SQLite sur l’hébergeur.

Coût : `render.yaml` sélectionne **Render Free** (0 $) ; Neon Free (0 $). Limites : veille après 15 min sans visite (~1 min de réveil), 750 h/mois de service Render, 100 CU-heures/mois et 1 Go chez Neon (régler la taille de calcul Neon sur 0,25 CU fixe). Render déconseille Free pour la production. Option payante minimale : Render Starter à 7 $/mois (plus de veille), à choisir explicitement dans le tableau de bord.

Les rafraîchissements automatiques de l’interface s’arrêtent quand l’onglet est caché ou après 10 min sans utilisation, pour laisser le serveur et la base se mettre en veille.

### 1. Base Neon

1. Créer un projet Neon (région **Frankfurt / eu-central-1**), base `gsm`.
2. Copier la chaîne de connexion **pooled** (`…-pooler…/gsm?sslmode=require`). C’est un secret : jamais dans Git.

### 2. Importer professeurs, affectations et comptes (depuis le Mac du centre)

```bash
npm run migrate:postgres -- --preview                    # aperçu sans écriture : tables importées / exclues, comptes
npm run check:center-db                                  # SQLite locale : 0 élève, 0 paiement attendus
DATABASE_URL='postgres://…neon…' GSM_FORCE_PASSWORD_CHANGE=1 npm run migrate:postgres
DATABASE_URL='postgres://…neon…' npm run check:center-db # même contrôle côté Neon
```

Le script refuse si la source contient des opérations (élèves, inscriptions, paiements, reçus, paie professeurs…) ou si la cible a déjà des élèves/paiements. `charges` (saisies d’essai) et `activity_logs` ne sont pas importées (`GSM_MIGRATE_SKIP` pour changer la liste). Seules les empreintes bcrypt des comptes sont copiées.

### 3. Service Render

New → Blueprint → dépôt GitHub `gsm-desktop` (lit `render.yaml`). Saisir dans le tableau de bord :

- `DATABASE_URL` : chaîne Neon
- `GSM_JWT_SECRET` : généré par Render (ne pas le copier ailleurs)

Contrôle : `https://<service>.onrender.com/api/health` → `"engine":"postgres"`. Chaque `git push` sur `main` redéploie ; les données restent dans Neon.

### 4. Mots de passe

Avec `GSM_FORCE_PASSWORD_CHANGE=1`, chaque personne doit choisir un nouveau mot de passe à sa première connexion en ligne. Ensuite : menu → « Changer mon mot de passe ». Pour réinitialiser un compte sans mot de passe en clair dans Git : `GSM_CENTER_USERS` (variable d’environnement locale) + `scripts/run-upsert-center-users.cjs`, avec `must_change_password` activé. Après 10 échecs de connexion en 15 min pour un même compte et une même adresse, l’API répond 429.

### 5. Test de bout en bout sur le site publié

```bash
GSM_BASE_URL=https://<service>.onrender.com \
GSM_SMOKE_USERS='{"admin":["…","…"],"admin2":["…","…"],"secretary":["…","…"]}' \
node scripts/smoke-online.cjs all
```

La secrétaire crée l’élève « ZZ Test En Ligne GSM » et un paiement ; l’autre administrateur les retrouve ; droits vérifiés par appels directs à l’API ; écrans et PDF contrôlés. Relancer `verify` après un redéploiement. Ensuite retirer l’élève de test (l’application interdit la suppression définitive) :

```bash
DATABASE_URL='postgres://…neon…' node scripts/purge-smoke-student.cjs --confirm
```

### 6. Sauvegardes et restauration

- **Export** : Paramètres → Sauvegarde (ADMIN uniquement) télécharge `gsm-backup-AAAA-MM-JJ-HH-MM.json` (toutes les tables, empreintes bcrypt comprises : à conserver hors ligne, jamais dans Git). À faire au moins une fois par semaine et avant toute opération importante.
- **Neon** : restauration instantanée sur les 6 dernières heures (plan Free) depuis la console Neon.
- **Restaurer un export** (remplace tout le contenu de la base cible, crée le schéma si la base est vide) :

```bash
DATABASE_URL='postgres://…' node scripts/restore-pg-from-json.cjs gsm-backup-….json                      # aperçu
DATABASE_URL='postgres://…' node scripts/restore-pg-from-json.cjs gsm-backup-….json --confirm-overwrite  # restauration
```

Suspendre le service Render pendant la restauration, puis le relancer (Manual Deploy → Restart).

---

## Feuille de route (déjà cadré dans le code / à compléter)

- Écran détaillé fiche élève + édition complète côté secrétaire.
- Renouvellement d’abonnement guidé depuis l’UI (API `POST /api/subscriptions/:id/renew` prête).
- PDF / rapport mensuel imprimable (au-delà d’Excel + `window.print` sur reçu).
- Renfort validations (dates, montants, anti-doublons).
- Tests automatisés API + E2E.

## Licence

Projet modèle pour GSM — usage interne.
