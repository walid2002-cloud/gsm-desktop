const { db } = require('../db/database');

function nextReceiptNumber() {
  const year = new Date().getFullYear();
  const prefixRow = db.prepare(`SELECT value FROM settings WHERE key = 'receipt.prefix'`).get();
  const prefix = prefixRow?.value || 'GSM';
  const pattern = `${prefix}-${year}-%`;
  const last = db
    .prepare(`SELECT receipt_number FROM receipts WHERE receipt_number LIKE ? ORDER BY id DESC LIMIT 1`)
    .get(pattern);
  let n = 1;
  if (last?.receipt_number) {
    const parts = last.receipt_number.split('-');
    const num = parseInt(parts[parts.length - 1], 10);
    if (!Number.isNaN(num)) n = num + 1;
  }
  return `${prefix}-${year}-${String(n).padStart(4, '0')}`;
}

/** Crée un reçu pour un paiement s'il n'existe pas encore. */
function ensureReceiptForPayment(paymentId, userId) {
  const existing = db.prepare(`SELECT * FROM receipts WHERE payment_id = ?`).get(paymentId);
  if (existing) return existing.receipt_number;
  const num = nextReceiptNumber();
  db.prepare(`INSERT INTO receipts (payment_id, receipt_number) VALUES (?, ?)`).run(paymentId, num);
  db.prepare(`UPDATE payments SET receipt_generated = 1 WHERE id = ?`).run(paymentId);
  if (userId) {
    try {
      const { logActivity } = require('../utils/activity');
      logActivity(userId, 'receipt_generated', { payment_id: paymentId, receipt_number: num });
    } catch {
      /* ignore */
    }
  }
  return num;
}

module.exports = { ensureReceiptForPayment, nextReceiptNumber };
