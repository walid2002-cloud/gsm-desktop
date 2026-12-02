const { roundMoney } = require('./money');
const { buildAlertsSnapshot } = require('./alertService');
const {
  daysLate,
  canDeactivateForLateness,
  daysUntilDeactivationAllowed,
  LATE_DEACTIVATION_DAYS,
} = require('./paymentScheduleService');
const { buildWhatsAppPayload } = require('./whatsappService');

/** Dernier paiement encaissé pour un élève, tous abonnements confondus. */
function lastPaymentFor(dbConn, studentId) {
  return (
    dbConn
      .prepare(
        `SELECT payment_date, amount FROM payments
          WHERE student_id = ?
          ORDER BY date(payment_date) DESC, id DESC LIMIT 1`
      )
      .get(studentId) || null
  );
}

/**
 * Source unique — élèves en retard (abonnement actif, échéance < aujourd'hui, reste > 0).
 * Utilise buildAlertsSnapshot pour garantir la cohérence dashboard / page détail.
 * @param {object} [snapshot] — snapshot déjà calculé (évite un double passage)
 */
function getOverdueStudents(dbConn, today, snapshot) {
  const snap = snapshot || buildAlertsSnapshot(dbConn, today);
  return snap.lists.overdue.map((r) => {
    const late = daysLate(r.due_date, today);
    const last = lastPaymentFor(dbConn, r.student_id);
    return {
      student_id: r.student_id,
      subscription_id: r.subscription_id,
      full_name: r.full_name,
      student_phone: r.student_phone,
      parent_phone: r.parent_phone,
      level_name: r.level_name,
      subjects: r.subjects || '',
      monthly_price: r.monthly_price,
      paid_amount: r.paid_amount,
      remaining_amount: r.remaining_amount,
      due_date: r.due_date,
      payment_status: r.payment_status,
      days_late: late,
      pay_category: r.isPartial ? 'partial' : 'unpaid',
      last_payment_date: last?.payment_date || null,
      last_payment_amount: last ? roundMoney(last.amount) : null,
      // La désactivation n'est proposée qu'après une semaine pleine de retard.
      can_deactivate: canDeactivateForLateness(r.due_date, today),
      days_until_deactivation: daysUntilDeactivationAllowed(r.due_date, today),
      deactivation_threshold_days: LATE_DEACTIVATION_DAYS,
      ...buildWhatsAppPayload({
        studentPhone: r.student_phone,
        parentPhone: r.parent_phone,
        fullName: r.full_name,
        remaining: r.remaining_amount,
        dueDate: r.due_date,
      }),
    };
  });
}

/** @deprecated alias — préférer getOverdueStudents */
function listLateStudents(dbConn, today) {
  return getOverdueStudents(dbConn, today);
}

function countLateStudents(dbConn, today) {
  return getOverdueStudents(dbConn, today).length;
}

function lateStudentsSummary(students) {
  return {
    count: students.length,
    total_remaining: roundMoney(students.reduce((s, r) => s + r.remaining_amount, 0)),
    deactivatable: students.filter((s) => s.can_deactivate).length,
  };
}

module.exports = {
  getOverdueStudents,
  listLateStudents,
  countLateStudents,
  lateStudentsSummary,
  daysLate,
};
