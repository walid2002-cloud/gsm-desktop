/**
 * Contrôle des salaires : pas de double comptage, Ayoub à 50 %, règle manquante = erreur.
 *   node scripts/test-salary-board.mjs
 */
import { buildSalaryBoard } from '../client/src/logic/teacherPayroll.js';

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const subjects = [
  { id: 1, name: 'Mathématiques' },
  { id: 2, name: 'Physique-Chimie' },
];
const teachers = [
  { id: 145, full_name: 'Prof Manoub' },
  { id: 149, full_name: 'Prof Ayoub' },
];
const levels = [{ id: 9, name: '3ème année collège' }];

function ctx(payments, subjectsRows) {
  return {
    payments,
    subscriptionSubjectsBySubId: { 1: subjectsRows },
    subscriptionsById: { 1: { id: 1, student_id: 7, level_id: 9, total_price: 600, status: 'active' } },
    teachers,
    levels,
    subjects,
    studentsById: { 7: { id: 7, full_name: 'Élève Test', status: 'active' } },
  };
}

const pack = [
  { subject_id: 1, teacher_id: 145, subject_amount: 300, teacher_percentage: 70, remuneration_mode: 'percentage' },
  { subject_id: 2, teacher_id: 149, subject_amount: 300, teacher_percentage: 50, remuneration_mode: 'percentage' },
];

const one = buildSalaryBoard('2026-12', ctx([{ id: 1, amount: 600, payment_date: '2026-12-04', subscription_id: 1 }], pack));
const ayoub = one.cards.find((c) => c.teacher_id === 149);
const manoub = one.cards.find((c) => c.teacher_id === 145);
assert(ayoub.amount === 150, `Ayoub attendu 150, obtenu ${ayoub.amount}`);
assert(ayoub.student_count === 1, `Ayoub doit compter 1 élève payé, obtenu ${ayoub.student_count}`);
assert(manoub.amount === 210, `Manoub attendu 210, obtenu ${manoub.amount}`);
assert(one.total === 360, `Total attendu 360, obtenu ${one.total}`);
assert(Math.abs(ayoub.lines.reduce((s, l) => s + l.teacher_share, 0) - ayoub.amount) < 0.001, 'PDF Ayoub ≠ carte');
assert(one.errors.length === 0, 'aucune erreur attendue');

const twice = buildSalaryBoard(
  '2026-12',
  ctx(
    [
      { id: 1, amount: 600, payment_date: '2026-12-04', subscription_id: 1 },
      { id: 2, amount: 600, payment_date: '2026-12-18', subscription_id: 1 },
    ],
    pack
  )
);
const ayoubTwice = twice.cards.find((c) => c.teacher_id === 149);
assert(ayoubTwice.amount === 300, `Deux paiements Ayoub attendu 300, obtenu ${ayoubTwice.amount}`);
assert(ayoubTwice.student_count === 1, 'le même élève ne doit pas être compté deux fois');
assert(ayoubTwice.lines.length === 2, 'les deux paiements restent deux lignes');

const missing = [
  { subject_id: 1, teacher_id: 145, subject_amount: 300, teacher_percentage: 70, remuneration_mode: 'percentage' },
  { subject_id: 2, teacher_id: 149, subject_amount: 300, teacher_percentage: null, remuneration_mode: 'percentage' },
];
const broken = buildSalaryBoard('2026-12', ctx([{ id: 3, amount: 600, payment_date: '2026-12-04', subscription_id: 1 }], missing));
assert(broken.errors.some((e) => e.message === 'Pourcentage manquant'), 'pourcentage manquant non signalé');
assert(!broken.cards.some((c) => c.teacher_id === 149), 'Ayoub ne doit pas recevoir un salaire inventé');
assert(broken.cards.find((c) => c.teacher_id === 145).amount === 210, 'la part connue ne doit pas absorber la part manquante');
assert(!JSON.stringify(broken).includes('NaN'), 'NaN interdit');

console.log('OK salaires');
console.log(`Ayoub 50 % sur 300 DH de PC : ${ayoub.amount} DH, ${ayoub.student_count} élève payé`);
console.log(`Deux encaissements du même élève : ${ayoubTwice.amount} DH, toujours ${ayoubTwice.student_count} élève`);
console.log(`Pourcentage manquant : ${broken.errors.map((e) => e.message).join(', ')}`);
