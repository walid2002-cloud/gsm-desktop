// Lancer : node supabase/tests/salaires_client.test.mjs
import { buildSalaryBoard } from '../../client/src/logic/teacherPayroll.js';
import { applyRateChanges } from '../../client/src/logic/revenue.js';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;
const lines = [
  { subscription_id: 1, subject_id: 1, teacher_id: 1, subject_amount: 300, teacher_percentage: 50, remuneration_mode: 'percentage' },
  { subscription_id: 1, subject_id: 2, teacher_id: 2, subject_amount: 300, teacher_percentage: 50, remuneration_mode: 'percentage' },
  { subscription_id: 1, subject_id: 3, teacher_id: 3, subject_amount: 200, teacher_percentage: 40, remuneration_mode: 'percentage' },
];
const ctx = (payments, extra = {}) => ({
  payments,
  subscriptionSubjectsBySubId: { 1: lines },
  subscriptionsById: { 1: { id: 1, student_id: 10, level_id: 1, total_price: 800, status: 'active' } },
  studentsById: { 10: { id: 10, full_name: 'Saja Omari', status: 'active' } },
  teachers: [{ id: 1, full_name: 'Prof Maths' }, { id: 2, full_name: 'Prof PC' }, { id: 3, full_name: 'Prof FR' }],
  levels: [{ id: 1, name: '3ème' }],
  subjects: [{ id: 1, name: 'Maths' }, { id: 2, name: 'PC' }, { id: 3, name: 'Français' }],
  ...extra,
});
// Supplément de 200 DH rattaché au Français
let b = buildSalaryBoard('2026-12', ctx([{ id: 5, subscription_id: 1, amount: 200, payment_date: '2026-12-20', allocated_subject_id: 3 }]));
const fr = b.cards.find((c) => c.teacher_id === 3);
t('Supplément Français : 100 % au prof de Français (80 DH à 40 %)', b.cards.length === 1 && fr && near(fr.amount, 80) && b.errors.length === 0, JSON.stringify(b.cards.map((c) => [c.teacher_name, c.amount])) + JSON.stringify(b.errors));
// Mensualité normale
b = buildSalaryBoard('2026-12', ctx([{ id: 6, subscription_id: 1, amount: 800, payment_date: '2026-12-03' }]));
t('Mensualité 800 DH : Maths 150, PC 150, FR 80', near(b.cards.find((c) => c.teacher_id === 1).amount, 150) && near(b.cards.find((c) => c.teacher_id === 3).amount, 80));
// Déjà versé / net à verser
b = buildSalaryBoard('2026-12', ctx([{ id: 6, subscription_id: 1, amount: 800, payment_date: '2026-12-03' }], {
  teacherPayments: [{ teacher_id: 1, amount: 100, period_start: '2026-12-01', period_end: '2026-12-31' }, { teacher_id: 2, amount: 150, period_start: '2026-12-01', period_end: '2026-12-31' }],
}));
const m1 = b.cards.find((c) => c.teacher_id === 1), m2 = b.cards.find((c) => c.teacher_id === 2), m3 = b.cards.find((c) => c.teacher_id === 3);
t('Prof Maths : 150 − 100 déjà versé = 50 à verser (partiel)', near(m1.remaining, 50) && m1.status === 'partiel', JSON.stringify(m1));
t('Prof PC : tout versé → statut payé', near(m2.remaining, 0) && m2.status === 'paye');
t('Prof FR : rien versé → 80 à verser', near(m3.remaining, 80) && m3.status === 'a_payer');
t('Totaux : salaires 380, versé 250, net 130', near(b.total, 380) && near(b.total_paid, 250) && near(b.total_remaining, 130), JSON.stringify([b.total, b.total_paid, b.total_remaining]));
// Changement de pourcentage
const changes = [{ teacher_id: 1, level_id: 1, subject_id: 1, remuneration_mode: 'percentage', percentage: 60, effective_month: '2026-12' }];
const nov = buildSalaryBoard('2026-11', ctx([{ id: 7, subscription_id: 1, amount: 800, payment_date: '2026-11-03' }], { rateChanges: changes }));
const dec = buildSalaryBoard('2026-12', ctx([{ id: 8, subscription_id: 1, amount: 800, payment_date: '2026-12-03' }], { rateChanges: changes }));
t('Maths passé à 60 % en décembre : novembre reste 150 DH', near(nov.cards.find((c) => c.teacher_id === 1).amount, 150));
t('… décembre recalculé à 180 DH', near(dec.cards.find((c) => c.teacher_id === 1).amount, 180));
t('… règle affichée « 60 % »', dec.cards.find((c) => c.teacher_id === 1).lines[0].rule === '60 %', dec.cards.find((c) => c.teacher_id === 1).lines[0].rule);
const jan = applyRateChanges(lines, 1, '2027-01-05', changes);
t('Changement toujours valable les mois suivants', jan[0].teacher_percentage === 60 && jan[1].teacher_percentage === 50);
t('Autre classe non touchée', applyRateChanges(lines, 2, '2026-12-05', changes)[0].teacher_percentage === 50);
const fixed = applyRateChanges(lines, 1, '2026-12-05', [{ teacher_id: 3, level_id: 1, subject_id: 3, remuneration_mode: 'fixed_per_student', fixed_amount_per_student: 90, effective_month: '2026-12' }]);
t('Montant fixe par élève appliqué', fixed[2].remuneration_mode === 'fixed_per_student' && fixed[2].fixed_amount_per_student === 90);
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
