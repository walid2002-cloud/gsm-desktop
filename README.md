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

## Utilisation distante (Vercel + API persistante + PostgreSQL)

L’interface React est sur **Vercel** (statique + proxy `/api`). L’API Express **n’est pas déployée comme Function Vercel** : SQLite est synchrone (`better-sqlite3`) et PostgreSQL passe par `worker_threads` + `Atomics.wait`. Il faut un **processus Node persistant**.

Héberger l’API avec le `Dockerfile` ou `render.yaml` (**Render**, Railway, Fly.io) et une base **PostgreSQL** (Neon, Supabase, Render Postgres). Ne jamais stocker les données dans un fichier SQLite sur Vercel.

Le site public **n’est pas prêt pour les vraies données** tant que login, rôles, création d’élève, paiement et persistance après redéploiement n’ont pas été vérifiés en ligne.

### 1. PostgreSQL

Créer une base **vide**, copier `DATABASE_URL` (secret, hors Git).

Contrôler la source locale (0 élève / 0 encaissement, profs et comptes conservés) :

```bash
npm run check:center-db
```

### 2. Migrer (SQLite lue en lecture seule)

```bash
DATABASE_URL='postgres://…' npm run migrate:postgres
```

Par défaut le script **refuse** si la SQLite ou PostgreSQL contient déjà des élèves/paiements (`GSM_EXPECT_EMPTY_STUDENTS=0` pour forcer). Idempotent (ON CONFLICT). Rapport dans `backups/` (gitignoré). Les empreintes bcrypt des comptes sont copiées, jamais le mot de passe en clair.

### 3. API (Render / Docker)

Variables **runtime** (secrets dans le tableau de bord, pas GitHub) :

- `DATABASE_URL`
- `GSM_JWT_SECRET` (long, aléatoire)
- `CORS_ORIGIN=https://gsm-desktop.vercel.app`
- `APP_MODE=remote`
- `GSM_WEB=1`
- `GSM_SKIP_ELECTRON_REBUILD=1`

`GSM_DEFAULT_ADMIN_PASSWORD` n’est requis que si PostgreSQL n’a **aucun** utilisateur (après migration, les 3 comptes existent déjà).

Contrôle : `https://<api>/api/health` doit renvoyer `"engine":"postgres"`.

### 4. Brancher Vercel (sans secret dans le navigateur)

Dans Vercel → Settings → Environment Variables, Production :

- `API_URL` = `https://<votre-api>` (ex. `https://gsm-api.onrender.com`)
- **Ne pas** créer `VITE_API_URL`, `DATABASE_URL` ni `GSM_JWT_SECRET` côté build frontend

Redéployer. Le navigateur continue d’appeler `https://gsm-desktop.vercel.app/api/…` ; la Function proxy joint l’API.

### 5. Vérifications avant d’utiliser de vraies données

Connexion des deux ADMIN et de la SECRÉTAIRE, droits (la secrétaire ne voit pas les % / rémunérations profs), création d’un élève, un paiement, puis **nouveau déploiement** et re-contrôle que les données sont toujours là.

---

## Feuille de route (déjà cadré dans le code / à compléter)

- Écran détaillé fiche élève + édition complète côté secrétaire.
- Renouvellement d’abonnement guidé depuis l’UI (API `POST /api/subscriptions/:id/renew` prête).
- PDF / rapport mensuel imprimable (au-delà d’Excel + `window.print` sur reçu).
- Renfort validations (dates, montants, anti-doublons).
- Tests automatisés API + E2E.

## Licence

Projet modèle pour GSM — usage interne.
