const { db } = require('../db/database');
const { roundMoney, SETTLED_REMAINDER } = require('./money');
const {
  expectedForViewedMonth,
  expectedForCurrentPeriod,
  monthBounds,
  monthOf,
  daysLate,
  isCallListEligible,
  isMoreThanOneMonthLate,
  isFirstBillingPeriod,
  todayStr,
} = require('./paymentScheduleService');

const BUCKET_PAID = 'paid';
const BUCKET_UNPAID = 'unpaid';
const BUCKET_OVERDUE = 'overdue_over_month';

function monthDueDate(monthStr) {
  return `${String(monthStr).slice(0, 7)}-01`;
}

function isStoppedStudent(row) {
  return row?.continuation_status === 'stopped';
}

/**
 * Début de la fenêtre de paiement de la période courante.
 * Après le premier mois, on ne compte que les paiements à partir de l'échéance
 * (le règlement du mois précédent ne doit plus faire passer le mois suivant en « Payé »).
 */
function currentPeriodPaymentStart(sub) {
  if (isFirstBillingPeriod(sub)) {
    return (sub.billing_period_start || sub.start_date || '').slice(0, 10);
  }
  return (sub.due_date || '').slice(0, 10);
}

function sumPaymentsBetween(dbConn, subscriptionId, start, end) {
  if (!subscriptionId || !start || !end) return { total: 0, last_date: null, last_amount: 0 };
  const row = dbConn
    .prepare(
      `SELECT COALESCE(SUM(amount),0) AS s, MAX(payment_date) AS last_date
       FROM payments
       WHERE subscription_id = ? AND date(payment_date) BETWEEN date(?) AND date(?)`
    )
    .get(subscriptionId, start, end);
  const last = dbConn
    .prepare(
      `SELECT amount FROM payments
       WHERE subscription_id = ? AND date(payment_date) BETWEEN date(?) AND date(?)
       ORDER BY date(payment_date) DESC, id DESC LIMIT 1`
    )
    .get(subscriptionId, start, end);
  return {
    total: roundMoney(row?.s || 0),
    last_date: row?.last_date || null,
    last_amount: roundMoney(last?.amount || 0),
  };
}

function lastSettlingPayment(dbConn, subscriptionId, monthDue) {
  return (
    dbConn
      .prepare(
        `SELECT payment_date, amount, next_due_date FROM payments
         WHERE subscription_id = ?
           AND next_due_date IS NOT NULL
           AND date(next_due_date) > date(?)
         ORDER BY date(payment_date) DESC, id DESC LIMIT 1`
      )
      .get(subscriptionId, monthDue) || null
  );
}

function paidTowardCurrentDue(dbConn, sub, today = todayStr()) {
  const start = currentPeriodPaymentStart(sub);
  if (!start) return 0;
  const end = String(today).slice(0, 10);
  const row = dbConn
    .prepare(
      `SELECT COALESCE(SUM(amount),0) AS s FROM payments
       WHERE subscription_id = ? AND date(payment_date) >= date(?) AND date(payment_date) <= date(?)`
    )
    .get(subscriptionIdOf(sub), start, end);
  return roundMoney(row?.s || 0);
}

function subscriptionIdOf(sub) {
  return sub.id ?? sub.subscription_id;
}

/**
 * Source unique : un élève est « payé » pour le mois affiché s'il a réglé
 * ce mois (montant calendaire) ou si son échéance a déjà dépassé ce mois.
 * Sinon, un retard de plus d'un mois va dans son tableau dédié.
 * Jamais les deux à la fois.
 */
function classifyMonthBucket({ paidInMonth, expected, dueDate, monthStr, today }) {
  const expectedAmt = roundMoney(expected || 0);
  const paidAmt = roundMoney(paidInMonth || 0);
  const due = dueDate ? String(dueDate).slice(0, 10) : null;
  const monthDue = monthDueDate(monthStr);

  const nothingDue = expectedAmt <= SETTLED_REMAINDER;
  const paidByAmount = !nothingDue && paidAmt >= expectedAmt - SETTLED_REMAINDER;
  const advancedPastMonth = Boolean(due && due > monthDue);
  const paid = nothingDue || paidByAmount || advancedPastMonth;

  if (paid) return BUCKET_PAID;
  if (due && isMoreThanOneMonthLate(due, today)) return BUCKET_OVERDUE;
  return BUCKET_UNPAID;
}

function partitionTrackingStudents(students) {
  const paid = [];
  const unpaid = [];
  const overdue_over_month = [];
  for (const st of students) {
    if (st.bucket === BUCKET_PAID) paid.push(st);
    else if (st.bucket === BUCKET_OVERDUE) overdue_over_month.push(st);
    else unpaid.push(st);
  }
  return { paid, unpaid, overdue_over_month };
}

function assertDisjoint(paid, unpaid, overdue) {
  const ids = new Set();
  for (const row of [...paid, ...unpaid, ...overdue]) {
    const id = row.student_id;
    if (ids.has(id)) {
      const err = new Error(`Élève ${id} présent dans plusieurs tableaux du même mois`);
      err.code = 'DUPLICATE_BUCKET';
      throw err;
    }
    ids.add(id);
  }
}

function loadActiveClassSubscriptions(dbConn, levelId, subjectId) {
  const subjectJoin = subjectId
    ? `JOIN subscription_subjects ss_filter ON ss_filter.subscription_id = sub.id AND ss_filter.subject_id = ?`
    : '';
  const params = subjectId ? [Number(subjectId), Number(levelId)] : [Number(levelId)];
  return dbConn
    .prepare(
      `SELECT sub.*, s.full_name, s.student_phone, s.parent_phone, s.id AS student_id,
              s.continuation_status, l.name AS level_name
       FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       JOIN levels l ON l.id = sub.level_id
       ${subjectJoin}
       WHERE sub.level_id = ? AND sub.status = 'active' AND s.status = 'active'
         AND COALESCE(s.continuation_status, 'continuing') != 'stopped'
       GROUP BY sub.id, s.id, l.id
       ORDER BY s.full_name COLLATE NOCASE`
    )
    .all(...params);
}

function decorateTrackingStudent(dbConn, sub, monthStr, today) {
  const { monthStart, monthEnd } = monthBounds(monthStr);
  const monthDue = monthDueDate(monthStr);
  const expected = expectedForViewedMonth(sub, monthStr);
  const monthPay = sumPaymentsBetween(dbConn, sub.id, monthStart, monthEnd);
  const bucket = classifyMonthBucket({
    paidInMonth: monthPay.total,
    expected,
    dueDate: sub.due_date,
    monthStr,
    today,
  });

  const towardDue = paidTowardCurrentDue(dbConn, sub, today);
  const currentExpected = expectedForCurrentPeriod(sub);
  const remainingCurrent = roundMoney(Math.max(0, currentExpected - towardDue));
  const remainingMonth = roundMoney(Math.max(0, expected - monthPay.total));
  const amountDue = bucket === BUCKET_PAID ? 0 : remainingCurrent > SETTLED_REMAINDER ? remainingCurrent : remainingMonth;
  const late = daysLate(sub.due_date, today);

  let paymentDate = monthPay.last_date;
  let paidAmount = monthPay.total;
  if (bucket === BUCKET_PAID && paidAmount <= SETTLED_REMAINDER) {
    const settling = lastSettlingPayment(dbConn, sub.id, monthDue);
    if (settling) {
      paymentDate = settling.payment_date;
      paidAmount = roundMoney(settling.amount);
    }
  }

  const paymentStatus =
    bucket === BUCKET_PAID ? 'paye' : bucket === BUCKET_OVERDUE ? 'en_retard' : paidAmount > SETTLED_REMAINDER ? 'partiel' : 'non_paye';

  return {
    student_id: sub.student_id,
    subscription_id: sub.id,
    full_name: sub.full_name,
    phone: sub.student_phone || null,
    parent_phone: sub.parent_phone || null,
    level_name: sub.level_name,
    monthly_price: roundMoney(sub.total_price),
    expected_this_month: expected,
    paid_this_month: monthPay.total,
    paid_amount: paidAmount,
    payment_date: paymentDate,
    amount_due: amountDue,
    remaining_this_month: remainingMonth,
    due_date: sub.due_date,
    days_late: late,
    bucket,
    payment_status: paymentStatus,
    payment_label:
      paymentStatus === 'paye'
        ? 'Payé'
        : paymentStatus === 'en_retard'
          ? 'En retard'
          : paymentStatus === 'partiel'
            ? 'Partiellement payé'
            : 'Non payé',
    on_call_list: remainingCurrent > SETTLED_REMAINDER && isCallListEligible(sub.due_date, today),
  };
}

/**
 * Suivi des paiements d'une classe pour un mois : trois listes disjointes.
 */
function getClassPaymentTracking(levelId, monthStr, { subjectId = null, today = todayStr(), dbConn = db } = {}) {
  const month = String(monthStr || today).slice(0, 7);
  const level = dbConn.prepare(`SELECT * FROM levels WHERE id = ?`).get(Number(levelId));
  if (!level) return null;

  const subs = loadActiveClassSubscriptions(dbConn, levelId, subjectId);
  const seen = new Set();
  const students = [];
  for (const sub of subs) {
    if (seen.has(sub.student_id)) continue;
    seen.add(sub.student_id);
    students.push(decorateTrackingStudent(dbConn, sub, month, today));
  }
  const lists = partitionTrackingStudents(students);
  assertDisjoint(lists.paid, lists.unpaid, lists.overdue_over_month);

  const unpaidTotal = lists.unpaid.length + lists.overdue_over_month.length;
  return {
    level: { id: level.id, name: level.name, cycle: level.cycle },
    month,
    today,
    subject_id: subjectId ? Number(subjectId) : null,
    students,
    paid: lists.paid,
    unpaid: lists.unpaid,
    overdue_over_month: lists.overdue_over_month,
    summary: {
      total_students: students.length,
      paid_students: lists.paid.length,
      unpaid_students: unpaidTotal,
      unpaid_current: lists.unpaid.length,
      overdue_over_month: lists.overdue_over_month.length,
      call_list: students.filter((s) => s.on_call_list).length,
    },
  };
}

function trackingByStudentId(tracking) {
  const map = new Map();
  if (!tracking) return map;
  for (const st of tracking.students || []) map.set(st.student_id, st);
  return map;
}

module.exports = {
  BUCKET_PAID,
  BUCKET_UNPAID,
  BUCKET_OVERDUE,
  monthDueDate,
  isStoppedStudent,
  currentPeriodPaymentStart,
  classifyMonthBucket,
  partitionTrackingStudents,
  getClassPaymentTracking,
  trackingByStudentId,
  paidTowardCurrentDue,
  decorateTrackingStudent,
};
