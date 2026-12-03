/**
 * Vérifie qu'un encaissement n'est pas compté deux fois dans la ventilation paie.
 *   node scripts/test-payroll-no-double-count.mjs
 */
import { breakdownPaidAmountForSubscription } from '../client/src/logic/revenue.js';
import { teacherPayrollSynthesis } from '../client/src/logic/teacherPayroll.js';

const ss = [
  {
    subject_id: 1,
    teacher_id: 10,
    subject_amount: 200,
    teacher_percentage: 50,
    remuneration_mode: 'percentage',
  },
  {
    subject_id: 2,
    teacher_id: 11,
    subject_amount: 200,
    teacher_percentage: 50,
    remuneration_mode: 'percentage',
  },
];

const parts = breakdownPaidAmountForSubscription(ss, 400, 400);
const sumTeachers = parts.reduce((s, p) => s + p.teacher_share, 0);
const sumPools = parts.reduce((s, p) => s + p.per_subject_pool, 0);
if (Math.abs(sumPools - 400) > 0.02) throw new Error(`pool ${sumPools} != 400`);
if (Math.abs(sumTeachers - 200) > 0.02) throw new Error(`teacher shares ${sumTeachers} != 200`);

const ctx = {
  payments: [
    { id: 1, amount: 400, payment_date: '2026-12-05', subscription_id: 1 },
    // même paiement ne doit pas apparaître deux fois
  ],
  subscriptionSubjectsBySubId: { 1: ss },
  subscriptionsById: { 1: { id: 1, student_id: 5, level_id: 3, total_price: 400 } },
  teachers: [
    { id: 10, full_name: 'A' },
    { id: 11, full_name: 'B' },
  ],
  levels: [{ id: 3, name: '1ère Bac' }],
  subjects: [
    { id: 1, name: 'Maths' },
    { id: 2, name: 'Physique' },
  ],
  teacherPayments: [],
};

const rows = teacherPayrollSynthesis('2026-12-01', '2026-12-31', {}, ctx);
const accrued = rows.reduce((s, r) => s + r.salary_calculated, 0);
if (Math.abs(accrued - 200) > 0.05) throw new Error(`accrued ${accrued} != 200 (double count?)`);
if (rows.length !== 2) throw new Error(`expected 2 rows, got ${rows.length}`);

console.log('OK — pas de double comptage (pool=400, parts prof=200, lignes=2)');
