const { db } = require('../db/database');
const { roundMoney } = require('./money');
const { breakdownPaidAmountForSubscription } = require('./revenue');
const { monthToPeriod } = require('./teacherStats');
const { getPaymentAlertStatus, todayStr } = require('./alertService');

/**
 * Liste des élèves d'un professeur, source unique pour fiche + export.
 * Chaque ligne = un élève × une affectation (classe / matière).
 */
function listTeacherStudents(teacherId, { month, period = 'month' } = {}) {
  const monthStr = (month || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const { period_start, period_end } = periodBounds(monthStr, period);
  const today = todayStr();

  const rows = db
    .prepare(
      `SELECT s.id AS student_id, s.full_name, s.student_phone, s.parent_phone,
              l.id AS level_id, l.name AS level_name, l.cycle,
              subj.id AS subject_id, subj.name AS subject_name,
              sub.id AS subscription_id, sub.total_price, sub.due_date, sub.payment_status,
              ss.teacher_amount, ss.subject_amount
       FROM teacher_subjects ts
       JOIN subscription_subjects ss
         ON ss.teacher_id = ts.teacher_id AND ss.subject_id = ts.subject_id
       JOIN subscriptions sub ON sub.id = ss.subscription_id AND sub.level_id = ts.level_id
       JOIN students s ON s.id = sub.student_id
       JOIN levels l ON l.id = sub.level_id
       JOIN subjects subj ON subj.id = ss.subject_id
       WHERE ts.teacher_id = ? AND sub.status = 'active' AND s.status = 'active'
       ORDER BY l.name, subj.name, s.full_name`
    )
    .all(teacherId);

  return rows.map((r) => {
    const monthly = roundMoney(r.total_price);
    const paidRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount),0) AS s, MAX(payment_date) AS last_date
         FROM payments
         WHERE subscription_id = ? AND date(payment_date) BETWEEN date(?) AND date(?)`
      )
      .get(r.subscription_id, period_start, period_end);
    const paid = roundMoney(paidRow?.s || 0);
    const lastAny = db
      .prepare(
        `SELECT payment_date, amount FROM payments
         WHERE subscription_id = ? ORDER BY date(payment_date) DESC, id DESC LIMIT 1`
      )
      .get(r.subscription_id);
    const breakdown = breakdownPaidAmountForSubscription(r.subscription_id, paid);
    const line = breakdown.find((b) => b.subject_id === r.subject_id);
    const alert = getPaymentAlertStatus(
      { id: r.subscription_id, total_price: monthly, due_date: r.due_date, billing_period_start: period_start, start_date: period_start },
      today,
      db
    );
    let payStatus = r.payment_status;
    if (paid >= monthly - 0.01) payStatus = 'paye';
    else if (paid > 0.01) payStatus = 'partiel';
    else if (alert.status === 'overdue') payStatus = 'en_retard';
    else payStatus = 'non_paye';

    return {
      student_id: r.student_id,
      full_name: r.full_name,
      student_phone: r.student_phone,
      parent_phone: r.parent_phone,
      level_id: r.level_id,
      level_name: r.level_name,
      cycle: r.cycle,
      subject_id: r.subject_id,
      subject_name: r.subject_name,
      subscription_id: r.subscription_id,
      monthly_price: monthly,
      paid_amount: paid,
      remaining_amount: roundMoney(Math.max(0, monthly - paid)),
      payment_status: payStatus,
      last_payment_date: lastAny?.payment_date || paidRow?.last_date || null,
      last_payment_amount: lastAny ? roundMoney(lastAny.amount) : null,
      teacher_share: line ? roundMoney(line.teacher_share) : 0,
      due_date: r.due_date,
    };
  });
}

function periodBounds(monthStr, period) {
  const base = monthToPeriod(monthStr);
  if (period === 'month' || !period) return base;
  const [y, m] = monthStr.split('-').map(Number);
  if (period === 'previous') {
    const d = new Date(y, m - 2, 1);
    return monthToPeriod(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const monthsBack = period === 'quarter' ? 3 : period === '6m' ? 6 : period === 'year' ? 12 : 1;
  const start = new Date(y, m - monthsBack, 1);
  return {
    period_start: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`,
    period_end: base.period_end,
  };
}

function filterAndSortTeacherStudents(rows, { pay_status, sort } = {}) {
  let list = rows;
  if (pay_status === 'paye') list = list.filter((r) => r.payment_status === 'paye');
  else if (pay_status === 'non_paye') list = list.filter((r) => r.payment_status === 'non_paye' || r.payment_status === 'en_retard');
  else if (pay_status === 'partiel') list = list.filter((r) => r.payment_status === 'partiel');

  const cmp = {
    az: (a, b) => a.full_name.localeCompare(b.full_name, 'fr'),
    za: (a, b) => b.full_name.localeCompare(a.full_name, 'fr'),
    last_payment: (a, b) => String(b.last_payment_date || '').localeCompare(String(a.last_payment_date || '')),
    oldest_payment: (a, b) => String(a.last_payment_date || '9999').localeCompare(String(b.last_payment_date || '9999')),
    paid_desc: (a, b) => b.paid_amount - a.paid_amount,
    paid_asc: (a, b) => a.paid_amount - b.paid_amount,
  };
  list = [...list].sort(cmp[sort] || cmp.az);
  return list;
}

function splitPaidUnpaid(rows) {
  return {
    paid: rows.filter((r) => r.payment_status === 'paye' || r.paid_amount > 0.01),
    unpaid: rows.filter((r) => r.payment_status !== 'paye' && r.paid_amount <= 0.01),
  };
}

module.exports = {
  listTeacherStudents,
  filterAndSortTeacherStudents,
  splitPaidUnpaid,
  periodBounds,
};
