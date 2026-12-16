import { computeFirstPayment, expectedForViewedMonth, expectedForCurrentPeriod } from '../../client/src/logic/paymentSchedule.js';
import { breakdownPaidAmountForSubscription } from '../../client/src/logic/revenue.js';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const cases = { '2026-12-01': [330, '2027-01-01'], '2026-12-03': [330, '2027-01-01'], '2026-12-14': [330, '2027-01-01'], '2026-12-15': [165, '2027-01-01'], '2026-12-20': [165, '2027-01-01'], '2026-12-25': [165, '2027-01-01'], '2026-12-26': [330, '2027-02-01'], '2026-12-31': [330, '2027-02-01'], '2027-02-28': [330, '2027-04-01'], '2028-02-28': [330, '2028-04-01'], '2028-02-29': [330, '2028-04-01'], '2026-11-30': [330, '2027-01-01'] };
for (const [d, [amt, due]] of Object.entries(cases)) {
  const r = computeFirstPayment(d, 330);
  t(`Aperçu client ${d} : ${amt} DH, échéance ${due}`, r.amountDueToday === amt && r.nextDueDate === due, JSON.stringify(r));
}
const sub = { total_price: 330, start_date: '2026-12-27', due_date: '2027-02-01', billing_rule: 'r3_two_months', billing_period_start: '2026-12', month_expected: { '2026-12': 330, '2027-01': 0 } };
t('Suivi : inscrit le 27/12 → décembre attendu 330', expectedForViewedMonth(sub, '2026-12') === 330);
t('Suivi : inscrit le 27/12 → janvier attendu 0 (pas d’impayé)', expectedForViewedMonth(sub, '2027-01') === 0);
t('Suivi : inscrit le 27/12 → février attendu 330', expectedForViewedMonth(sub, '2027-02') === 330);
t('Période en cours (échéance février) = 330', expectedForCurrentPeriod(sub) === 330);
const legacy = { total_price: 250, start_date: '2026-11-22', due_date: '2026-12-01', billing_rule: 'cas3_next_month', billing_period_start: '2026-11' };
t('Inscription ancienne règle inchangée (novembre = 0, décembre = 250)', expectedForViewedMonth(legacy, '2026-11') === 0 && expectedForViewedMonth(legacy, '2026-12') === 250);
const lines = [
  { subject_id: 1, teacher_id: 1, subject_amount: 125, teacher_percentage: 50 },
  { subject_id: 2, teacher_id: 2, subject_amount: 125, teacher_percentage: 50 },
  { subject_id: 3, teacher_id: 3, subject_amount: 80, teacher_percentage: 40 },
];
const parts = breakdownPaidAmountForSubscription(lines, 330, 80, 3);
t('Supplément de 80 DH : 100 % sur le Français, prof Français 32 DH', parts.length === 1 && parts[0].subject_id === 3 && Math.abs(parts[0].teacher_share - 32) < 0.01, JSON.stringify(parts));
const half = breakdownPaidAmountForSubscription(lines, 330, 40, 3);
t('Supplément demi-mois 40 DH : prof Français 16 DH', Math.abs(half[0].teacher_share - 16) < 0.01, JSON.stringify(half));
const normal = breakdownPaidAmountForSubscription(lines, 330, 330);
t('Paiement mensuel normal : réparti sur les 3 matières (total 330)', normal.length === 3 && Math.abs(normal.reduce((a, p) => a + p.per_subject_pool, 0) - 330) < 0.01);
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
