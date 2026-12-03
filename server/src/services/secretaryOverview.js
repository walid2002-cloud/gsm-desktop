const { db } = require('../db/database');
const { roundMoney } = require('./money');
const { getStudentsOverview } = require('./studentsOverview');
const { getMonthlyFinanceOverview } = require('./financeOverview');
const { getLevelIfUsable } = require('./activeLevels');
const { monthBounds } = require('./paymentScheduleService');
const { getClassPaymentTracking } = require('./classPaymentTracking');

const SECRETARY_HIDDEN_FIELDS = [
  'teacher_share_total',
  'school_share_total',
  'teacher_share',
  'school_share',
  'teacher_due',
];

function stripAdminFinance(row) {
  if (!row || typeof row !== 'object') return row;
  const clean = { ...row };
  for (const key of SECRETARY_HIDDEN_FIELDS) delete clean[key];
  return clean;
}

/**
 * Détail classe pour secrétaire : effectifs + statuts mensuels, sans données prof.
 */
function getSecretaryLevelDetail(levelId, monthStr) {
  const { month } = monthBounds(monthStr);
  const level = getLevelIfUsable(db, levelId);
  if (!level) return null;

  const tracking = getClassPaymentTracking(levelId, month);
  const byId = new Map((tracking?.students || []).map((s) => [s.student_id, s]));

  const rows = db
    .prepare(
      `SELECT s.id, s.full_name, s.student_phone, s.level_id, s.continuation_status,
              s.stopped_at, s.stopped_reason,
              sub.id AS active_subscription_id,
              sub.total_price AS monthly_price,
              sub.due_date AS subscription_due,
              GROUP_CONCAT(DISTINCT subj.name) AS subject_names
       FROM students s
       JOIN levels l ON l.id = s.level_id
       LEFT JOIN subscriptions sub ON sub.id = (
         SELECT id FROM subscriptions
         WHERE student_id = s.id AND status = 'active'
         ORDER BY created_at DESC, id DESC
         LIMIT 1
       )
       LEFT JOIN subscription_subjects ss ON ss.subscription_id = sub.id
       LEFT JOIN subjects subj ON subj.id = ss.subject_id
       WHERE s.status = 'active' AND s.level_id = ?
       GROUP BY s.id, sub.id
       ORDER BY s.full_name COLLATE NOCASE`
    )
    .all(levelId);

  let noSub = 0;
  const students = rows.map((s) => {
    const tracked = byId.get(s.id);
    if (s.continuation_status === 'stopped') {
      return {
        id: s.id,
        full_name: s.full_name,
        student_phone: s.student_phone,
        subject_names: s.subject_names,
        active_subscription_id: s.active_subscription_id,
        monthly_price: s.monthly_price != null ? roundMoney(s.monthly_price) : null,
        subscription_due: s.subscription_due,
        paid_this_month: 0,
        remaining_this_month: 0,
        amount_due: 0,
        payment_date: null,
        days_late: 0,
        bucket: 'stopped',
        month_status: 'stopped',
        continuation_status: 'stopped',
        stopped_at: s.stopped_at,
        stopped_reason: s.stopped_reason,
      };
    }
    if (!s.active_subscription_id) {
      noSub++;
      return {
        id: s.id,
        full_name: s.full_name,
        student_phone: s.student_phone,
        subject_names: null,
        active_subscription_id: null,
        monthly_price: null,
        subscription_due: null,
        paid_this_month: 0,
        remaining_this_month: 0,
        amount_due: 0,
        payment_date: null,
        days_late: 0,
        bucket: null,
        month_status: 'non_inscrit',
        continuation_status: s.continuation_status || 'continuing',
      };
    }

    const month_status = tracked?.payment_status || 'non_paye';
    return {
      id: s.id,
      full_name: s.full_name,
      student_phone: s.student_phone,
      subject_names: s.subject_names,
      active_subscription_id: s.active_subscription_id,
      monthly_price: tracked?.monthly_price ?? roundMoney(s.monthly_price),
      subscription_due: tracked?.due_date || s.subscription_due,
      paid_this_month: tracked?.paid_this_month || 0,
      remaining_this_month: tracked?.remaining_this_month || 0,
      amount_due: tracked?.amount_due || 0,
      payment_date: tracked?.payment_date || null,
      days_late: tracked?.days_late || 0,
      bucket: tracked?.bucket || 'unpaid',
      month_status,
      continuation_status: s.continuation_status || 'continuing',
    };
  });

  return {
    level: { id: level.id, name: level.name, cycle: level.cycle },
    month,
    summary: {
      total: students.length,
      paid: tracking?.summary.paid_students || 0,
      unpaid: tracking?.summary.unpaid_students || 0,
      unpaid_current: tracking?.summary.unpaid_current || 0,
      late: tracking?.summary.overdue_over_month || 0,
      overdue_over_month: tracking?.summary.overdue_over_month || 0,
      partial: students.filter((s) => s.month_status === 'partiel').length,
      no_subscription: noSub,
      remaining_to_collect: roundMoney(
        (tracking?.unpaid || []).concat(tracking?.overdue_over_month || []).reduce((s, r) => s + (r.amount_due || 0), 0)
      ),
    },
    payment_lists: {
      paid: tracking?.paid || [],
      unpaid: tracking?.unpaid || [],
      overdue_over_month: tracking?.overdue_over_month || [],
    },
    students,
  };
}

function getSecretaryPaymentsOverview(monthStr) {
  const data = getMonthlyFinanceOverview(monthStr);
  const cycles = {};
  for (const [cycle, rows] of Object.entries(data.cycles || {})) {
    cycles[cycle] = (rows || []).map(stripAdminFinance);
  }
  return {
    month: data.month,
    summary: {
      students_total: data.summary.students_total,
      students_paid: data.summary.students_paid,
      students_unpaid: data.summary.students_unpaid,
      students_late: data.summary.students_late,
      expected_total: data.summary.expected_total,
      collected_total: data.summary.collected_total,
      remaining_total: data.summary.remaining_total,
      collection_rate: data.summary.collection_rate,
    },
    cycles,
  };
}

module.exports = {
  getStudentsOverview,
  getSecretaryLevelDetail,
  getSecretaryPaymentsOverview,
  monthBounds,
};
