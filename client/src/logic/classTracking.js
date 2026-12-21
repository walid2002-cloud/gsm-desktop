import { roundMoney, SETTLED_REMAINDER } from './money.js';
import {
  expectedForViewedMonth,
  expectedForCurrentPeriod,
  monthBounds,
  daysLate,
  isCallListEligible,
  isMoreThanOneMonthLate,
  isFirstBillingPeriod,
  todayStr,
  priceTagForMonth,
  hasEarlierFrozenPrice,
} from './paymentSchedule.js';

const BUCKET_PAID = 'paid';
const BUCKET_UNPAID = 'unpaid';
const BUCKET_OVERDUE = 'overdue_over_month';

function monthDueDate(monthStr) {
  return `${String(monthStr).slice(0, 7)}-01`;
}

function currentPeriodPaymentStart(sub) {
  if (isFirstBillingPeriod(sub)) {
    return (sub.billing_period_start || sub.start_date || '').slice(0, 10);
  }
  return (sub.due_date || '').slice(0, 10);
}

function subscriptionIdOf(sub) {
  return sub.id ?? sub.subscription_id;
}

function dateBetween(d, start, end) {
  const x = String(d || '').slice(0, 10);
  return x >= String(start).slice(0, 10) && x <= String(end).slice(0, 10);
}

function paymentsForSub(payments, subscriptionId) {
  return (payments || []).filter((p) => Number(p.subscription_id) === Number(subscriptionId));
}

function sumPaymentsBetween(payments, subscriptionId, start, end) {
  if (!subscriptionId || !start || !end) return { total: 0, last_date: null, last_amount: 0 };
  const matched = paymentsForSub(payments, subscriptionId)
    .filter((p) => dateBetween(p.payment_date, start, end))
    .sort((a, b) => {
      const da = String(a.payment_date).slice(0, 10);
      const db = String(b.payment_date).slice(0, 10);
      if (da !== db) return da < db ? -1 : 1;
      return (a.id ?? 0) - (b.id ?? 0);
    });
  const total = roundMoney(matched.reduce((s, p) => s + Number(p.amount || 0), 0));
  const last = matched[matched.length - 1];
  return {
    total,
    last_date: last?.payment_date || null,
    last_amount: roundMoney(last?.amount || 0),
  };
}

function lastSettlingPayment(payments, subscriptionId, monthDue) {
  const matched = paymentsForSub(payments, subscriptionId)
    .filter(
      (p) =>
        p.next_due_date != null &&
        String(p.next_due_date).slice(0, 10) > String(monthDue).slice(0, 10)
    )
    .sort((a, b) => {
      const da = String(a.payment_date).slice(0, 10);
      const db = String(b.payment_date).slice(0, 10);
      if (da !== db) return da < db ? 1 : -1;
      return (b.id ?? 0) - (a.id ?? 0);
    });
  return matched[0] || null;
}

function paidTowardCurrentDue(payments, sub, today = todayStr()) {
  const start = currentPeriodPaymentStart(sub);
  if (!start) return 0;
  const end = String(today).slice(0, 10);
  const total = paymentsForSub(payments, subscriptionIdOf(sub))
    .filter((p) => {
      const d = String(p.payment_date).slice(0, 10);
      return d >= start && d <= end;
    })
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  return roundMoney(total);
}

function classifyMonthBucket({
  paidInMonth,
  expected,
  dueDate,
  monthStr,
  today,
  remainingAmount,
  paymentStatus,
}) {
  const expectedAmt = roundMoney(expected || 0);
  const paidAmt = roundMoney(paidInMonth || 0);
  const due = dueDate ? String(dueDate).slice(0, 10) : null;
  const monthDue = monthDueDate(monthStr);
  const remaining = remainingAmount == null ? null : roundMoney(remainingAmount);
  const settledOnSub = remaining != null && remaining <= SETTLED_REMAINDER;
  const markedPaid = String(paymentStatus || '') === 'paye';

  const nothingDue = expectedAmt <= SETTLED_REMAINDER;
  const paidByAmount = !nothingDue && paidAmt >= expectedAmt - SETTLED_REMAINDER;
  // due_date est souvent le 1er du mois suivant dès l’inscription, même sans paiement :
  // ne compter « avancé » que si le solde ou le statut confirment un règlement complet.
  const advancedPastMonth =
    Boolean(due && due > monthDue) && (paidByAmount || settledOnSub || markedPaid);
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

function decorateTrackingStudent(payments, sub, monthStr, today) {
  const { monthStart, monthEnd } = monthBounds(monthStr);
  const monthDue = monthDueDate(monthStr);
  const expected = expectedForViewedMonth(sub, monthStr);
  const monthPay = sumPaymentsBetween(payments, sub.id, monthStart, monthEnd);
  // Un tarif figé sur un mois précédent signifie que le tarif courant commence ce mois-ci.
  // Le solde déjà réglé des mois d'avant ne couvre pas ce nouveau tarif.
  const expectedMap = sub?.month_expected && typeof sub.month_expected === 'object' ? sub.month_expected : {};
  const earlierExpected = Object.keys(expectedMap).some((key) => key < String(monthStr || '').slice(0, 7));
  const newTariffMonth =
    (priceTagForMonth(sub?.notes, monthStr) == null && hasEarlierFrozenPrice(sub?.notes, monthStr)) ||
    (expectedMap[String(monthStr || '').slice(0, 7)] == null && earlierExpected);
  const bucket = classifyMonthBucket({
    paidInMonth: monthPay.total,
    expected,
    dueDate: sub.due_date,
    monthStr,
    today,
    remainingAmount: newTariffMonth ? null : sub.remaining_amount,
    paymentStatus: newTariffMonth ? null : sub.payment_status,
  });

  const towardDue = paidTowardCurrentDue(payments, sub, today);
  const currentExpected = expectedForCurrentPeriod(sub);
  const remainingCurrent = roundMoney(Math.max(0, currentExpected - towardDue));
  const remainingMonth = roundMoney(Math.max(0, expected - monthPay.total));
  const amountDue =
    bucket === BUCKET_PAID
      ? 0
      : remainingCurrent > SETTLED_REMAINDER
        ? remainingCurrent
        : remainingMonth;
  const late = daysLate(sub.due_date, today);

  let paymentDate = monthPay.last_date;
  let paidAmount = monthPay.total;
  if (bucket === BUCKET_PAID && paidAmount <= SETTLED_REMAINDER) {
    const settling = lastSettlingPayment(payments, sub.id, monthDue);
    if (settling) {
      paymentDate = settling.payment_date;
      paidAmount = roundMoney(settling.amount);
    }
  }

  const paymentStatus =
    bucket === BUCKET_PAID
      ? 'paye'
      : bucket === BUCKET_OVERDUE
        ? 'en_retard'
        : paidAmount > SETTLED_REMAINDER
          ? 'partiel'
          : 'non_paye';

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
 * @param {object} opts
 * @param {object} opts.level { id, name, cycle }
 * @param {object[]} opts.subscriptions abonnements actifs enrichis (nom élève, téléphones, level_name)
 * @param {object[]} opts.students élèves actifs (pour filtre status / continuation_status)
 * @param {object[]} opts.payments tous les paiements (filtrés par subscription_id en interne)
 * @param {string} opts.month YYYY-MM
 * @param {string} [opts.today]
 * @param {number|null} [opts.subjectId]
 */
export function buildClassPaymentTracking({
  level,
  subscriptions,
  students,
  payments,
  month: monthStr,
  today = todayStr(),
  subjectId = null,
}) {
  if (!level) return null;

  const month = String(monthStr || today).slice(0, 7);
  const studentById = Object.fromEntries((students || []).map((s) => [s.id, s]));
  const subSubjectIds = new Map();

  if (subjectId) {
    for (const sub of subscriptions || []) {
      const subjIds = sub.subject_ids || sub._subject_ids;
      if (subjIds) {
        subSubjectIds.set(sub.id, new Set(subjIds.map(Number)));
      }
    }
  }

  const activeSubs = (subscriptions || []).filter((sub) => {
    if (sub.status !== 'active') return false;
    if (sub.level_id != null && Number(sub.level_id) !== Number(level.id)) return false;
    const stu = studentById[sub.student_id];
    if (!stu || stu.status !== 'active') return false;
    if (stu.continuation_status === 'stopped') return false;
    if (subjectId) {
      const set = subSubjectIds.get(sub.id);
      if (set && !set.has(Number(subjectId))) return false;
      if (sub.subject_ids && !sub.subject_ids.includes(Number(subjectId))) return false;
    }
    return true;
  });

  activeSubs.sort((a, b) =>
    String(a.full_name || '').localeCompare(String(b.full_name || ''), undefined, { sensitivity: 'base' })
  );

  const seen = new Set();
  const studentsOut = [];
  for (const sub of activeSubs) {
    if (seen.has(sub.student_id)) continue;
    seen.add(sub.student_id);
    studentsOut.push(decorateTrackingStudent(payments || [], sub, month, today));
  }

  const lists = partitionTrackingStudents(studentsOut);
  const unpaidTotal = lists.unpaid.length + lists.overdue_over_month.length;

  const enrolledIds = new Set(studentsOut.map((s) => Number(s.student_id)));
  const notEnrolled = [];
  for (const stu of students || []) {
    if (stu.status !== 'active') continue;
    if (stu.level_id != null && Number(stu.level_id) !== Number(level.id)) continue;
    if (stu.continuation_status === 'stopped') continue;
    if (enrolledIds.has(Number(stu.id))) continue;
    notEnrolled.push({
      student_id: stu.id,
      id: stu.id,
      subscription_id: null,
      full_name: stu.full_name,
      phone: stu.student_phone || null,
      student_phone: stu.student_phone || null,
      parent_phone: stu.parent_phone || null,
      level_name: level.name,
      monthly_price: null,
      expected_this_month: 0,
      paid_this_month: 0,
      paid_amount: 0,
      payment_date: null,
      amount_due: 0,
      remaining_this_month: 0,
      due_date: null,
      days_late: 0,
      bucket: null,
      payment_status: 'non_inscrit',
      payment_label: 'Pas encore inscrit',
      month_status: 'non_inscrit',
      not_enrolled: true,
      on_call_list: false,
    });
  }

  const remainingToCollect = roundMoney(
    [...lists.unpaid, ...lists.overdue_over_month].reduce((s, r) => s + roundMoney(r.amount_due), 0)
  );
  const totalActive = studentsOut.length + notEnrolled.length;

  const summary = {
    total_students: totalActive,
    total: totalActive,
    paid_students: lists.paid.length,
    paid: lists.paid.length,
    unpaid_students: unpaidTotal,
    unpaid: unpaidTotal,
    unpaid_current: lists.unpaid.length,
    overdue_over_month: lists.overdue_over_month.length,
    late: lists.overdue_over_month.length,
    no_subscription: notEnrolled.length,
    remaining_to_collect: remainingToCollect,
    remaining_total: remainingToCollect,
    call_list: studentsOut.filter((s) => s.on_call_list).length,
  };

  const payment_lists = {
    paid: lists.paid,
    unpaid: lists.unpaid,
    overdue_over_month: lists.overdue_over_month,
  };

  return {
    level: { id: level.id, name: level.name, cycle: level.cycle },
    month,
    today,
    subject_id: subjectId ? Number(subjectId) : null,
    students: [...studentsOut, ...notEnrolled],
    paid: lists.paid,
    unpaid: lists.unpaid,
    overdue_over_month: lists.overdue_over_month,
    not_enrolled: notEnrolled,
    payment_lists,
    summary,
  };
}