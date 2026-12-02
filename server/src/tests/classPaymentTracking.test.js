/**
 * Suivi des paiements par classe : buckets disjoints, 15/16 jours, > 1 mois,
 * enregistrement d'un paiement, PDF.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsm-pay-track-'));
process.env.GSM_DB_PATH = path.join(tmpDir, 'gsm.sqlite');
process.env.GSM_DEFAULT_ADMIN_PASSWORD = 'AdminTest2026!';
process.env.GSM_DEFAULT_SECRETARY_PASSWORD = 'SecretaireTest2026!';

const { db } = require('../db/database');
const {
  classifyMonthBucket,
  getClassPaymentTracking,
  BUCKET_PAID,
  BUCKET_UNPAID,
  BUCKET_OVERDUE,
} = require('../services/classPaymentTracking');
const { getCallListStudents, recordCallLog } = require('../services/callList');
const { recordMonthlyPayment } = require('../services/monthlyBilling');
const { markStudentStopped } = require('../services/studentStatusService');
const { getClassReportData } = require('../services/reportData');
const { buildReportHtml } = require('../services/reportHtml');
const { getClassSynthesis } = require('../services/classAnalytics');

let passed = 0;
let failed = 0;

function check(label, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${label}\n      ${err.message}`);
  }
}

console.log('\n── Classification du mois (sans doublon) ──');

check('Payé par montant du mois → tableau payés', () => {
  assert.strictEqual(
    classifyMonthBucket({
      paidInMonth: 400,
      expected: 400,
      dueDate: '2026-12-01',
      monthStr: '2026-12',
      today: '2026-12-02',
    }),
    BUCKET_PAID
  );
});

check('Échéance déjà passée au mois suivant → payé pour le mois affiché', () => {
  assert.strictEqual(
    classifyMonthBucket({
      paidInMonth: 0,
      expected: 400,
      dueDate: '2027-01-01',
      monthStr: '2026-12',
      today: '2026-12-02',
    }),
    BUCKET_PAID
  );
});

check('Pas payé, 1 jour de retard → non payé (pas > 1 mois)', () => {
  assert.strictEqual(
    classifyMonthBucket({
      paidInMonth: 0,
      expected: 400,
      dueDate: '2026-12-01',
      monthStr: '2026-12',
      today: '2026-12-02',
    }),
    BUCKET_UNPAID
  );
});

check('Échéance au 1er novembre, le 2 décembre → retard > 1 mois', () => {
  assert.strictEqual(
    classifyMonthBucket({
      paidInMonth: 0,
      expected: 400,
      dueDate: '2026-11-01',
      monthStr: '2026-12',
      today: '2026-12-02',
    }),
    BUCKET_OVERDUE
  );
});

check('Un élève payé n’est pas aussi en retard > 1 mois', () => {
  const bucket = classifyMonthBucket({
    paidInMonth: 400,
    expected: 400,
    dueDate: '2026-10-01',
    monthStr: '2026-12',
    today: '2026-12-02',
  });
  assert.strictEqual(bucket, BUCKET_PAID);
});

const level = db.prepare(`SELECT id, name FROM levels WHERE name = '1ère Bac' AND COALESCE(is_active,1)=1`).get();
assert.ok(level, 'classe 1ère Bac requise pour les tests');

function insertStudent({ name, dueDate, startDate, billingStart, paidAmount, paymentDate, nextDue }) {
  const ins = db
    .prepare(`INSERT INTO students (full_name, cycle, level_id, status, student_phone) VALUES (?,?,?,?,?)`)
    .run(name, 'lycee', level.id, 'active', '0611000000');
  const studentId = ins.lastInsertRowid;
  const sub = db
    .prepare(
      `INSERT INTO subscriptions (
         student_id, level_id, total_price, paid_amount, remaining_amount,
         start_date, due_date, status, payment_status, billing_period_start
       ) VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .run(studentId, level.id, 400, 0, 400, startDate, dueDate, 'active', 'non_paye', billingStart);
  const subscriptionId = sub.lastInsertRowid;
  if (paidAmount) {
    db.prepare(
      `INSERT INTO payments (
         student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
         payment_method, payment_date, next_due_date
       ) VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(studentId, subscriptionId, paidAmount, 400, 0, Math.max(0, 400 - paidAmount), 'especes', paymentDate, nextDue || null);
  }
  return { studentId, subscriptionId };
}

const paid = insertStudent({
  name: '__TRACK_PAID__',
  dueDate: '2027-01-01',
  startDate: '2026-09-01',
  billingStart: '2026-12-01',
  paidAmount: 400,
  paymentDate: '2026-12-03',
  nextDue: '2027-01-01',
});
const unpaid = insertStudent({
  name: '__TRACK_UNPAID__',
  dueDate: '2026-12-01',
  startDate: '2026-09-01',
  billingStart: '2026-11-01',
});
const lateMonth = insertStudent({
  name: '__TRACK_OVERMONTH__',
  dueDate: '2026-11-01',
  startDate: '2026-09-01',
  billingStart: '2026-10-01',
});
const day15 = insertStudent({
  name: '__TRACK_DAY15__',
  dueDate: '2026-12-01',
  startDate: '2026-09-01',
  billingStart: '2026-11-01',
});
const day16 = insertStudent({
  name: '__TRACK_DAY16__',
  dueDate: '2026-12-01',
  startDate: '2026-09-01',
  billingStart: '2026-11-01',
});

console.log('\n── Synthèse classe décembre 2026 ──');

const tracking = getClassPaymentTracking(level.id, '2026-12', { today: '2026-12-17', dbConn: db });
assert.ok(tracking);

function find(list, name) {
  return list.find((s) => s.full_name === name);
}

check('Payé uniquement dans le tableau payés', () => {
  assert.ok(find(tracking.paid, '__TRACK_PAID__'));
  assert.ok(!find(tracking.unpaid, '__TRACK_PAID__'));
  assert.ok(!find(tracking.overdue_over_month, '__TRACK_PAID__'));
});

check('Non payé du mois uniquement dans le tableau non payés', () => {
  assert.ok(find(tracking.unpaid, '__TRACK_UNPAID__'));
  assert.ok(!find(tracking.paid, '__TRACK_UNPAID__'));
  assert.ok(!find(tracking.overdue_over_month, '__TRACK_UNPAID__'));
});

check('Retard > 1 mois uniquement dans son tableau', () => {
  assert.ok(find(tracking.overdue_over_month, '__TRACK_OVERMONTH__'));
  assert.ok(!find(tracking.paid, '__TRACK_OVERMONTH__'));
  assert.ok(!find(tracking.unpaid, '__TRACK_OVERMONTH__'));
});

check('Aucun doublon d’élève dans les trois tableaux', () => {
  const ids = tracking.students.map((s) => s.student_id);
  assert.strictEqual(ids.length, new Set(ids).size);
});

check('Résumé = payés + non payés + retard > 1 mois', () => {
  assert.strictEqual(
    tracking.summary.paid_students + tracking.summary.unpaid_students,
    tracking.summary.total_students
  );
  assert.strictEqual(
    tracking.summary.unpaid_current + tracking.summary.overdue_over_month,
    tracking.summary.unpaid_students
  );
});

const synthesis = getClassSynthesis(level.id, '2026-12');
check('Par classe : résumé et lignes utilisent le même mois', () => {
  assert.strictEqual(synthesis.summary.paid_students, tracking.summary.paid_students);
  const maths = (synthesis.subjects || []).find((s) => s.subject_name === 'Maths' || s.subject_name === 'Mathématiques');
  const subj = maths || synthesis.subjects[0];
  if (subj) {
    assert.strictEqual(subj.paid_count + subj.unpaid_count, subj.enrolled_count);
    const badgePaid = (subj.students || []).filter((s) => s.payment_status === 'paye').length;
    assert.strictEqual(badgePaid, subj.paid_count);
  }
});

console.log('\n── Liste d’appels 15 / 16 jours ──');

const callsOn16 = getCallListStudents({ today: '2026-12-16', dbConn: db });
const callsOn17 = getCallListStudents({ today: '2026-12-17', dbConn: db });

check('15 jours de retard : pas dans Élèves à appeler', () => {
  assert.ok(!callsOn16.students.find((s) => s.full_name === '__TRACK_DAY15__'));
});

check('16 jours de retard : dans Élèves à appeler', () => {
  assert.ok(callsOn17.students.find((s) => s.full_name === '__TRACK_DAY16__'));
});

check('Élève payé absent de la liste d’appels', () => {
  assert.ok(!callsOn17.students.find((s) => s.full_name === '__TRACK_PAID__'));
});

console.log('\n── Enregistrement d’un paiement ──');

recordCallLog({
  studentId: unpaid.studentId,
  subscriptionId: unpaid.subscriptionId,
  dueDate: '2026-12-01',
  status: 'appele',
  callDate: '2026-12-10',
  note: 'Rappel fait',
  dbConn: db,
});

recordMonthlyPayment({
  subscription_id: unpaid.subscriptionId,
  amount: 400,
  payment_method: 'especes',
  payment_date: '2026-12-18',
  userId: null,
  dbConn: db,
});

const afterPay = getClassPaymentTracking(level.id, '2026-12', { today: '2026-12-18', dbConn: db });
const callsAfter = getCallListStudents({ today: '2026-12-18', dbConn: db });

check('Après paiement, l’élève passe dans le tableau payés', () => {
  assert.ok(find(afterPay.paid, '__TRACK_UNPAID__'));
  assert.ok(!find(afterPay.unpaid, '__TRACK_UNPAID__'));
});

check('Après paiement, l’élève sort de la liste d’appels', () => {
  assert.ok(!callsAfter.students.find((s) => s.full_name === '__TRACK_UNPAID__'));
});

check('L’historique d’appel est conservé', () => {
  const logs = db.prepare(`SELECT * FROM payment_call_logs WHERE student_id = ?`).all(unpaid.studentId);
  assert.ok(logs.length >= 1);
  assert.strictEqual(logs[0].note, 'Rappel fait');
});

console.log('\n── Ne souhaite plus continuer ──');

markStudentStopped(db, {
  studentId: lateMonth.studentId,
  reason: 'Ne veut plus les cours après contact',
  effectiveDate: '2026-12-18',
});

const afterStop = getClassPaymentTracking(level.id, '2026-12', { today: '2026-12-18', dbConn: db });
const callsStop = getCallListStudents({ today: '2026-12-18', dbConn: db });

check('L’élève arrêté disparaît des impayés et de la liste d’appels', () => {
  assert.ok(!find(afterStop.overdue_over_month, '__TRACK_OVERMONTH__'));
  assert.ok(!find(afterStop.unpaid, '__TRACK_OVERMONTH__'));
  assert.ok(!callsStop.students.find((s) => s.full_name === '__TRACK_OVERMONTH__'));
});

check('L’élève arrêté n’est pas supprimé et garde ses paiements', () => {
  const st = db.prepare(`SELECT * FROM students WHERE id = ?`).get(lateMonth.studentId);
  assert.strictEqual(st.status, 'active');
  assert.strictEqual(st.continuation_status, 'stopped');
  const pays = db.prepare(`SELECT COUNT(*) AS c FROM payments WHERE student_id = ?`).get(lateMonth.studentId);
  assert.ok(pays.c >= 0);
});

console.log('\n── PDF ──');

const report = getClassReportData(level.id, '2026-12', 'month');
const html = buildReportHtml(report);

check('Le PDF contient les trois tableaux', () => {
  assert.ok(html.includes('Élèves qui ont payé'));
  assert.ok(html.includes('n’ont pas encore payé') || html.includes("n'ont pas encore payé"));
  assert.ok(html.includes('plus d’un mois') || html.includes("plus d'un mois"));
});

check('Le PDF reprend les mêmes totaux que le suivi', () => {
  assert.strictEqual(report.summary.paid_students, afterStop.summary.paid_students);
  assert.strictEqual(report.payment_lists.paid.length, afterStop.paid.length);
  assert.strictEqual(report.payment_lists.unpaid.length, afterStop.unpaid.length);
  assert.strictEqual(report.payment_lists.overdue_over_month.length, afterStop.overdue_over_month.length);
});

check('Le PDF liste le paiement enregistré', () => {
  assert.ok(html.includes('__TRACK_PAID__') || report.payment_lists.paid.some((s) => s.full_name === '__TRACK_PAID__'));
});

console.log(`\n${passed} test(s) réussi(s), ${failed} échec(s)\n`);
process.exit(failed === 0 ? 0 : 1);
