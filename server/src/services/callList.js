const { db } = require('../db/database');
const { roundMoney, SETTLED_REMAINDER } = require('./money');
const {
  daysLate,
  isCallListEligible,
  expectedForViewedMonth,
  todayStr,
} = require('./paymentScheduleService');
const { currentPeriodPaymentStart } = require('./classPaymentTracking');

const CALL_STATUSES = {
  a_appeler: 'À appeler',
  appele: 'Appelé',
  a_rappeler: 'À rappeler',
};

function latestCallLog(dbConn, studentId, dueDate) {
  if (dueDate) {
    const forDue = dbConn
      .prepare(
        `SELECT * FROM payment_call_logs
         WHERE student_id = ? AND (due_date IS NULL OR date(due_date) = date(?))
         ORDER BY id DESC LIMIT 1`
      )
      .get(studentId, dueDate);
    if (forDue) return forDue;
  }
  return (
    dbConn
      .prepare(
        `SELECT * FROM payment_call_logs WHERE student_id = ? ORDER BY id DESC LIMIT 1`
      )
      .get(studentId) || null
  );
}

function getCallHistory(studentId, dbConn = db) {
  return dbConn
    .prepare(
      `SELECT l.*, u.name AS user_name
       FROM payment_call_logs l
       LEFT JOIN users u ON u.id = l.created_by
       WHERE l.student_id = ?
       ORDER BY l.id DESC`
    )
    .all(Number(studentId));
}

function paidSinceDue(dbConn, sub, today) {
  const start = String(sub.due_date || '').slice(0, 10);
  if (!start || !sub.id) return 0;
  const row = dbConn
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS s FROM payments
       WHERE subscription_id = ? AND date(payment_date) >= date(?) AND date(payment_date) <= date(?)`
    )
    .get(sub.id, start, String(today).slice(0, 10));
  return roundMoney(row?.s || 0);
}

/**
 * Élèves à réclamer : mois en cours impayé et plus de 7 jours de retard.
 * Le paiement du mois précédent ne compte pas. Ils sortent dès que le mois est réglé.
 */
function getCallListStudents({ today = todayStr(), dbConn = db } = {}) {
  const rows = dbConn
    .prepare(
      `SELECT sub.*, s.full_name, s.student_phone, s.parent_phone, s.id AS student_id,
              s.continuation_status, l.name AS level_name
       FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       JOIN levels l ON l.id = sub.level_id
       WHERE sub.status = 'active' AND s.status = 'active'
         AND COALESCE(s.continuation_status, 'continuing') != 'stopped'
       ORDER BY s.full_name COLLATE NOCASE`
    )
    .all();

  const list = [];
  for (const sub of rows) {
    const toward = paidSinceDue(dbConn, sub, today);
    const expected = expectedForViewedMonth(sub, String(sub.due_date || '').slice(0, 7));
    const remaining = roundMoney(Math.max(0, expected - toward));
    if (remaining <= SETTLED_REMAINDER) continue;
    if (!isCallListEligible(sub.due_date, today)) continue;

    const log = latestCallLog(dbConn, sub.student_id, sub.due_date);
    const late = daysLate(sub.due_date, today);
    list.push({
      student_id: sub.student_id,
      subscription_id: sub.id,
      full_name: sub.full_name,
      level_name: sub.level_name,
      phone: sub.student_phone || sub.parent_phone || null,
      student_phone: sub.student_phone,
      parent_phone: sub.parent_phone,
      amount_due: remaining,
      due_date: sub.due_date,
      days_late: late,
      call_status: log?.status || 'a_appeler',
      call_status_label: CALL_STATUSES[log?.status] || CALL_STATUSES.a_appeler,
      call_date: log?.call_date || null,
      call_note: log?.note || null,
      last_log_id: log?.id || null,
    });
  }

  list.sort((a, b) => b.days_late - a.days_late || a.full_name.localeCompare(b.full_name, 'fr'));
  return {
    today,
    count: list.length,
    students: list,
  };
}

function recordCallLog({ studentId, subscriptionId, dueDate, status, callDate, note, userId, dbConn = db }) {
  if (!CALL_STATUSES[status]) {
    const e = new Error('Statut d’appel invalide');
    e.code = 'INVALID_STATUS';
    throw e;
  }
  const student = dbConn.prepare(`SELECT id, full_name FROM students WHERE id = ?`).get(Number(studentId));
  if (!student) {
    const e = new Error('Élève introuvable');
    e.code = 'NOT_FOUND';
    throw e;
  }
  const info = dbConn
    .prepare(
      `INSERT INTO payment_call_logs (student_id, subscription_id, due_date, status, call_date, note, created_by, updated_at)
       VALUES (?,?,?,?,?,?,?, datetime('now'))`
    )
    .run(
      Number(studentId),
      subscriptionId || null,
      dueDate || null,
      status,
      callDate || todayStr(),
      note ? String(note).slice(0, 280) : null,
      userId || null
    );
  return {
    id: info.lastInsertRowid,
    student_id: Number(studentId),
    status,
    call_date: callDate || todayStr(),
    note: note ? String(note).slice(0, 280) : null,
  };
}

module.exports = {
  CALL_STATUSES,
  getCallListStudents,
  getCallHistory,
  recordCallLog,
  latestCallLog,
  currentPeriodPaymentStart,
};
