# Inventaire GSM → Supabase Auth + Postgres RLS + Netlify

Source : code réel `gsm-school-desktop` (Express + services + React).  
Objectif prod : **aucun Express / Render / Neon / tunnel / PC serveur**.

## Tables (25)

| Table | Contenu | RLS |
|-------|---------|-----|
| `profiles` (ex-`users`) | Compte lié à `auth.users` (UUID), rôle ADMIN/SECRETAIRE | lecture soi + admin liste |
| `levels`, `subjects`, `level_subjects` | Catalogue scolaire | lecture authentifié ; écriture ADMIN |
| `teachers`, `teacher_subjects` | Profs + affectations + **taux** | secrétaire : vue sans colonnes financières |
| `teacher_remuneration_history` | Historique taux | ADMIN only |
| `pricing_packs*` | Tarifs packs | lecture ; écriture ADMIN |
| `students`, `subscriptions`, `subscription_subjects` | Élèves / inscriptions / lignes (parts prof) | secrétaire sans colonnes parts |
| `payments`, `receipts` | Encaissements | authentifié (écritures via RPC) |
| `teacher_payments` | Paie professeurs | ADMIN only |
| `charges` | Dépenses centre | authentifié (pas d’essai au seed) |
| `payment_call_logs` | Relances | SECRETAIRE + ADMIN |
| `alerts` (dérivé) | Calculé en RPC, pas de table | — |
| `monthly_closures*`, `activity_logs`, `settings` | Clôtures / journal / réglages | ADMIN (settings pricing partiel secrétaire) |
| `student_*_history`, `retargeting_contacts` | Historiques / relance matières | selon rôle |

## Routes Express (~124) → cible

| Domaine | Endpoints | Cible Supabase |
|---------|-----------|----------------|
| Auth | login, me, change-password | **Supabase Auth** + `profiles` |
| Élèves / inscription | students/*, enrollment | tables + RPC `enroll_student`, `record_payment` |
| Paiements / reçus | payments, receipts | RPC + SELECT RLS |
| Secrétaire | overview, call-list | RPC / vues sans finance |
| Alertes / dettes | alerts, debts | RPC |
| Profs / paie / analytics | teachers*, teacher-payments, class-analytics | ADMIN RLS + RPC |
| PDF | pdf-reports | RPC données + HTML côté client (`printHtml`) |
| Import xlsx | import/* | Edge Function ou RPC batch (phase 2 si besoin) |
| Meta backup | meta/backup | RPC export JSON ADMIN |
| Boot roster | `applyOfficialTeacherRoster` | **seed one-shot**, jamais au démarrage web |

## Calculs métier (serveur obligatoire)

- Premier mois / échéances : `paymentScheduleService`
- Splits inscription / packs : `subscriptionInsert`, `subscriptionSplit`, `packPricing`, `teacherRates`
- Encaissement mensuel : `monthlyBilling.recordMonthlyPayment`
- Alertes, liste d’appels, suivi classe : `alertService`, `callList`, `classPaymentTracking`
- Paie / finances / clôture : `teacherPayroll`, `financeOverview`, `monthlyClosure`, `debts`
- PDF data : `reportData` (sans parts pour secrétaire)

## Colonnes interdites à la secrétaire (même requête directe)

`teacher_percentage`, `teacher_amount`, `school_amount`, `percentage_override`, `default_percentage`, `fixed_amount_per_student`, `remuneration_*`, `discount_amount`, `normal_reference_price`, totaux paie / part école dashboard.

Mécanisme : **colonnes masquées par vues + RLS** ; tables brutes `subscription_subjects` / `teachers` / `teacher_subjects` / `teacher_payments` / `teacher_remuneration_history` en **ADMIN only** pour SELECT contenant ces champs. Secrétaire utilise `teachers_public`, `subscription_subjects_public`, RPC filtrés.

## Écrans à préserver

- Secrétaire : Accueil, Élèves, Paiements, Alertes, À appeler, Reçus, Charges
- Admin : Accueil, Élèves, Profs, Classes, Finances (encaissements, clôture, dettes, paie, rapports), Charges, Paramètres
- Auth : Login, changement de mot de passe

## Risques

1. Auth bcrypt/JWT → Supabase Auth (UUID) ; FKs `created_by` passent en UUID.
2. Roster officiel ne doit plus muter à chaque boot.
3. PDF Electron → impression navigateur.
4. Import xlsx lourd → Edge Function éventuelle.
5. Plan Free Supabase : pause après ~1 semaine d’inactivité.

## État de migration

Voir `supabase/migrations/` et `docs/SUPABASE-NETLIFY.md`.
