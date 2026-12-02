const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');

const router = express.Router();
router.use(authMiddleware);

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
  const padded = String(n).padStart(4, '0');
  return `${prefix}-${year}-${padded}`;
}

router.post('/', (req, res) => {
  const { payment_id } = req.body || {};
  if (!payment_id) return res.status(400).json({ error: 'Paiement requis' });
  const pay = db.prepare(`SELECT * FROM payments WHERE id = ?`).get(payment_id);
  if (!pay) return res.status(404).json({ error: 'Paiement introuvable' });
  const existing = db.prepare(`SELECT * FROM receipts WHERE payment_id = ?`).get(payment_id);
  if (existing) {
    return res.json({ receipt: existing, number: existing.receipt_number });
  }
  const num = nextReceiptNumber();
  const r = db.prepare(`INSERT INTO receipts (payment_id, receipt_number) VALUES (?, ?)`).run(payment_id, num);
  db.prepare(`UPDATE payments SET receipt_generated = 1 WHERE id = ?`).run(payment_id);
  logActivity(req.user.id, 'receipt_generated', { payment_id, receipt_number: num });
  res.status(201).json({ id: r.lastInsertRowid, receipt_number: num });
});

router.get('/for-payment/:paymentId', (req, res) => {
  const pay = db
    .prepare(
      `SELECT p.*, s.full_name AS student_name, sub.total_price, sub.due_date, l.name AS level_name
       FROM payments p
       JOIN students s ON s.id = p.student_id
       JOIN subscriptions sub ON sub.id = p.subscription_id
       JOIN levels l ON l.id = sub.level_id
       WHERE p.id = ?`
    )
    .get(req.params.paymentId);
  if (!pay) return res.status(404).json({ error: 'Paiement introuvable' });
  const subjects = db
    .prepare(
      `SELECT subj.name FROM subscription_subjects ss
       JOIN subjects subj ON subj.id = ss.subject_id
       WHERE ss.subscription_id = ?
       ORDER BY subj.name`
    )
    .all(pay.subscription_id)
    .map((x) => x.name)
    .join(', ');
  const rec = db.prepare(`SELECT * FROM receipts WHERE payment_id = ?`).get(req.params.paymentId);
  res.json({
    receipt: {
      schoolName: 'GSM — Centre de soutien',
      receipt_number: rec?.receipt_number || '—',
      student: pay.student_name,
      level: pay.level_name,
      subjects,
      total: pay.total_due_snapshot,
      paid: pay.paid_before + pay.amount,
      remaining: pay.remaining_after,
      payment_date: pay.payment_date,
      next_due: pay.next_due_date,
    },
  });
});

router.get('/list', requireRole('ADMIN'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT r.*, p.payment_date, p.amount, s.full_name AS student_name
       FROM receipts r
       JOIN payments p ON p.id = r.payment_id
       JOIN students s ON s.id = p.student_id
       ORDER BY r.created_at DESC
       LIMIT 500`
    )
    .all();
  res.json({ receipts: rows });
});

module.exports = router;
