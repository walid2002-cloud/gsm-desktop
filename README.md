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

## Compte administrateur par défaut

Au **premier lancement**, la base est créée et un admin est inséré :

- **Utilisateur** : `admin`
- **Mot de passe** : `AdminGSM2026!` (surcharge possible avec la variable d’environnement `GSM_DEFAULT_ADMIN_PASSWORD` avant le tout premier démarrage).

Changez ce mot de passe après la première connexion (écran Comptes / patch utilisateur à compléter en production).

## Compte secrétaire par défaut

Un accès **Secrétariat** est créé automatiquement s’il n’existe pas encore d’utilisateur avec le nom `secretaire` :

- **Utilisateur** : `secretaire`
- **Mot de passe** : `SecretaireGSM2026!` (surcharge possible avec `GSM_DEFAULT_SECRETARY_PASSWORD` avant le premier démarrage où ce compte est ajouté).

Après connexion, vous êtes redirigé vers `/sec` (Élèves, Inscriptions, Paiements, etc.). L’administrateur peut aussi créer d’autres comptes **SECRETAIRE** depuis **Comptes**.

**Si la connexion `secretaire` échoue** : redémarrez l’API (`npm run dev` ou l’app Electron) une fois après la mise à jour — une migration réaligne le mot de passe sur `SecretaireGSM2026!` si besoin. Vérifiez aussi la casse du mot de passe (**Secretaire** avec **i**, pas « Secrétaire » avec accent).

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

## 10. Variables d’environnement (serveur)

| Variable | Description |
|----------|-------------|
| `GSM_API_PORT` | Port API (défaut `6828`) |
| `GSM_VITE_PORT` | Port de départ pour Vite en dev (défaut `5174`) ; si occupé, Vite incrémente jusqu’à un port libre |
| `GSM_DB_PATH` | Chemin fichier SQLite |
| `GSM_JWT_SECRET` | Secret JWT production |
| `GSM_DEFAULT_ADMIN_PASSWORD` | Mot de passe admin initial |

---

## Feuille de route (déjà cadré dans le code / à compléter)

- Écran détaillé fiche élève + édition complète côté secrétaire.
- Renouvellement d’abonnement guidé depuis l’UI (API `POST /api/subscriptions/:id/renew` prête).
- PDF / rapport mensuel imprimable (au-delà d’Excel + `window.print` sur reçu).
- Renfort validations (dates, montants, anti-doublons).
- Tests automatisés API + E2E.

## Licence

Projet modèle pour GSM — usage interne.
