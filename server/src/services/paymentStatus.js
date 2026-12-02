const { refreshAllSubscriptionPaymentStatuses } = require('./alertService');

function computePaymentStatus(totalPrice, paidAmount, dueDateStr) {
  const remaining = Math.max(0, Number(totalPrice) - Number(paidAmount || 0));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = dueDateStr ? new Date(dueDateStr + 'T12:00:00') : null;
  if (remaining <= 0.0001) return 'paye';
  if (paidAmount > 0) return 'partiel';
  if (due && today > due) return 'en_retard';
  return 'non_paye';
}

function computePaymentStatusWithPartial(totalPrice, paidAmount, dueDateStr) {
  const remaining = Math.max(0, Number(totalPrice) - Number(paidAmount || 0));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = dueDateStr ? new Date(dueDateStr + 'T12:00:00') : null;
  if (remaining <= 0.0001) return 'paye';
  if (paidAmount > 0) return 'partiel';
  if (due && today > due && remaining > 0) return 'en_retard';
  return 'non_paye';
}

function refreshAllSubscriptionStatuses(db) {
  refreshAllSubscriptionPaymentStatuses(db);
}

module.exports = {
  computePaymentStatus,
  computePaymentStatusWithPartial,
  refreshAllSubscriptionStatuses,
};
