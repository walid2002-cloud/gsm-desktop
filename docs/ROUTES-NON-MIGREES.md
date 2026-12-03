# Routes client → migration Supabase (état)

Légende : ✅ migré (adaptateur + RPC / logique) | ⚠️ partiel | ❌ absent

| Domaine | Routes | Statut |
|---------|--------|--------|
| Auth | `/auth/*` | ✅ |
| Dashboard | `/dashboard`, `by-level`, `late-students`, `student-evolution` | ✅ |
| Alertes | `/alerts`, `/alerts/count` | ✅ |
| Catalogue | levels, subjects, by-level, link-level | ✅ |
| Élèves | CRUD, enrollment, stop, deactivate, overview, level tracking, check-phone, detail-full | ✅ |
| Paiements | GET/POST/bulk | ✅ (+ verrou mois clôturé) |
| Abonnements | list, detail, patch | ✅ |
| Secrétaire | students-overview, levels, payments-overview, call-list + history | ✅ |
| Charges | CRUD | ✅ |
| Profs | list, catalog, for-select, detail, students, assignments, patch/post | ✅ |
| Paie profs | monthly, synthesis, synthesis-detail, POST, history | ✅ ADMIN |
| Analytics | synthesis, monthly/levels-overview, assign-teacher | ✅ ADMIN |
| Clôture | state, live, close, reopen, months | ✅ ADMIN |
| PDF | class, teacher, student, meta | ✅ (HTML client = montants tracking/paie) |
| Import | students/teachers preview+commit | ✅ |
| Dettes | `/debts` | ✅ simplifié |
| Settings / users / activity / search / receipts / retargeting | | ✅ |
| Meta | backup, db-path | ✅ |
| Enrollment pack suggest | | ⚠️ packs listés sans validation complète serveur |
| Reports xlsx `/reports/*` | | ✅ client XLSX |
| Templates / error-report import | | ✅ client XLSX |
| Users POST | | ✅ Edge `create-staff-user` (sinon script service_role) |
| Retargeting whatsapp / history | | ✅ |

## Source officielle (décision)

**Après bascule Netlify + Supabase : seul Supabase est la source officielle** des élèves, inscriptions, encaissements, paie et clôtures.

- Le SQLite du Mac sert uniquement à **seed de configuration** (profs, matières, tarifs) et secours lecture.
- Ne pas saisir de vrais élèves en parallèle dans l’app locale Express sans synchronisation.
- Desktop `npm run web` reste pour développement hors ligne uniquement.

## Anti double-comptage

- Chaque ligne `payments` est ventilée **une fois** via `breakdownPaidAmountForSubscription`.
- Test local : `node scripts/test-payroll-no-double-count.mjs`
- PDF classe/prof utilisent les **mêmes** agrégats que l’écran (tracking / payroll).
