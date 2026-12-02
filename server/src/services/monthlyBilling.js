const { roundMoney, SETTLED_REMAINDER } = require('./money');
const { addMonthsToDateStr } = require('./firstPaymentSchedule');
const { expectedForCurrentPeriod, normalizeDueDate } = require('./paymentScheduleService');
const {
  getPaidForCurrentPeriod,
  refreshAllSubscriptionPaymentStatuses,
  syncSubscriptionPaymentFields,
} = require('./alertService');

/**
 * Enregistre un paiement mensuel récurrent.
 * Paiement complet : avance l'échéance d'un mois.
 * Paiement partiel : conserve l'échéance, met à jour le reste dû.
 */
function recordMonthlyPayment({
  subscription_id,
  amount,
  payment_method,
  payment_date,
  next_due_date,
  notes,
  userId,
  dbConn,
}) {
  const db = dbConn;
  const sub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(subscription_id);
  if (!sub) throw new Error('Abonnement introuvable');

  const monthly = roundMoney(sub.total_price);
  // Ce qui est réellement dû pour la période : identique au prix mensuel, sauf
  // sur la première période d'un élève inscrit après le 15 du mois.
  const expected = expectedForCurrentPeriod(sub);
  const payDate = payment_date || new Date().toISOString().slice(0, 10);
  const payAmount = roundMoney(amount);

  if (payAmount <= 0) throw new Error('Montant invalide');

  const paidSoFar = getPaidForCurrentPeriod(sub, db, payDate);
  const remainingAfter = roundMoney(Math.max(0, expected - paidSoFar - payAmount));
  const periodSettled = remainingAfter <= SETTLED_REMAINDER;
  // Échéance suivante toujours ramenée au 1er du mois.
  const newDue = normalizeDueDate(next_due_date) || addMonthsToDateStr(sub.due_date || payDate, 1);

  const ins = db.prepare(
    `INSERT INTO payments (
      student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
      payment_method, payment_date, next_due_date, receipt_generated, notes, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const result = ins.run(
    sub.student_id,
    subscription_id,
    payAmount,
    expected,
    paidSoFar,
    remainingAfter,
    payment_method || 'especes',
    payDate,
    periodSettled ? newDue : sub.due_date,
    0,
    notes || null,
    userId
  );
  const paymentId = result.lastInsertRowid;

  if (periodSettled) {
    db.prepare(
      `UPDATE subscriptions SET paid_amount = 0, remaining_amount = ?, due_date = ?, payment_status = 'paye', billing_period_start = ? WHERE id = ?`
    ).run(monthly, newDue, payDate, subscription_id);
  } else {
    const updated = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(subscription_id);
    syncSubscriptionPaymentFields(updated, db, payDate);
  }

  return { paymentId, amount: payAmount, newDue: periodSettled ? newDue : sub.due_date, monthly, remainingAfter };
}

/** @deprecated alias — utiliser refreshAllSubscriptionPaymentStatuses */
function refreshMonthlyStatuses(dbConn) {
  refreshAllSubscriptionPaymentStatuses(dbConn);
}

module.exports = { recordMonthlyPayment, refreshMonthlyStatuses, refreshAllSubscriptionPaymentStatuses };
