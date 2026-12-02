const express = require('express');
const { db } = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { ensureMonthEditable } = require('../middleware/monthLock');
const { recordMonthlyPayment } = require('../services/monthlyBilling');
const { addMonthsToDateStr } = require('../services/firstPaymentSchedule');
const { roundMoney } = require('../services/money');

const router = express.Router();
router.use(authMiddleware);

router.get('/', (req, res) => {
  const { from, to, student_id, q } = req.query;
  let sql = `SELECT p.*, s.full_name AS student_name, l.name AS level_name,
             r.receipt_number
             FROM payments p
             JOIN students s ON s.id = p.student_id
             JOIN subscriptions sub ON sub.id = p.subscription_id
             JOIN levels l ON l.id = sub.level_id
             LEFT JOIN receipts r ON r.payment_id = p.id
             WHERE 1=1`;
  const params = [];
  if (from) {
    sql += ` AND date(p.payment_date) >= date(?)`;
    params.push(from);
  }
  if (to) {
    sql += ` AND date(p.payment_date) <= date(?)`;
    params.push(to);
  }
  if (student_id) {
    sql += ` AND p.student_id = ?`;
    params.push(student_id);
  }
  if (q) {
    sql += ` AND s.full_name LIKE ?`;
    params.push(`%${q}%`);
  }
  sql += ` ORDER BY p.payment_date DESC, p.id DESC LIMIT 1000`;
  res.json({ payments: db.prepare(sql).all(...params) });
});

router.post('/', (req, res) => {
  const { subscription_id, amount, payment_method, payment_date, next_due_date, notes, is_monthly_renewal } =
    req.body || {};
  if (!subscription_id) {
    return res.status(400).json({ error: 'Abonnement requis' });
  }
  const sub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(subscription_id);
  if (!sub) return res.status(404).json({ error: 'Abonnement introuvable' });

  const monthly = roundMoney(sub.total_price);
  const payAmount = amount != null && amount !== '' ? roundMoney(amount) : monthly;
  const payDate = payment_date || new Date().toISOString().slice(0, 10);
  if (!ensureMonthEditable(res, payDate)) return undefined;
  const newDue = next_due_date || addMonthsToDateStr(sub.due_date || payDate, 1);

  let result;
  try {
    const tx = db.transaction(() =>
      recordMonthlyPayment({
        subscription_id,
        amount: payAmount,
        payment_method: payment_method || 'especes',
        payment_date: payDate,
        next_due_date: newDue,
        notes,
        userId: req.user.id,
        dbConn: db,
      })
    );
    result = tx();
  } catch (e) {
    console.error(e);
    const { humanizeError } = require('../utils/humanizeError');
    return res.status(400).json({ error: humanizeError(e) });
  }

  const { ensureReceiptForPayment } = require('../services/receiptService');
  const receiptNumber = ensureReceiptForPayment(result.paymentId, req.user.id);

  logActivity(req.user.id, 'payment_added', {
    subscription_id,
    amount: payAmount,
    payment_id: result.paymentId,
    type: is_monthly_renewal ? 'monthly_renewal' : 'payment',
  });
  res.status(201).json({
    ok: true,
    payment_id: result.paymentId,
    receipt_number: receiptNumber,
    next_due_date: result.newDue,
  });
});

router.post('/bulk', (req, res) => {
  const items = Array.isArray(req.body?.payments) ? req.body.payments : [];
  if (!items.length) return res.status(400).json({ error: 'Aucun paiement à enregistrer' });
  if (items.length > 120) return res.status(400).json({ error: 'Trop de paiements d’un coup (120 max)' });

  const payDate = req.body.payment_date || new Date().toISOString().slice(0, 10);
  if (!ensureMonthEditable(res, payDate)) return undefined;

  const { ensureReceiptForPayment } = require('../services/receiptService');
  const { humanizeError } = require('../utils/humanizeError');

  const ok = [];
  const errors = [];

  for (const item of items) {
    const subscriptionId = Number(item?.subscription_id);
    if (!subscriptionId) {
      errors.push({ subscription_id: item?.subscription_id, error: 'Abonnement requis' });
      continue;
    }
    const sub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(subscriptionId);
    if (!sub) {
      errors.push({ subscription_id: subscriptionId, error: 'Abonnement introuvable' });
      continue;
    }
    const remaining = roundMoney(Math.max(0, Number(sub.total_price) - Number(sub.paid_amount)));
    const payAmount =
      item.amount != null && item.amount !== ''
        ? roundMoney(item.amount)
        : remaining > 0.01
          ? remaining
          : roundMoney(sub.total_price);
    if (payAmount <= 0) {
      errors.push({ subscription_id: subscriptionId, error: 'Montant invalide' });
      continue;
    }
    try {
      const result = db.transaction(() =>
        recordMonthlyPayment({
          subscription_id: subscriptionId,
          amount: payAmount,
          payment_method: 'especes',
          payment_date: payDate,
          next_due_date: addMonthsToDateStr(sub.due_date || payDate, 1),
          notes: item.notes || 'Encaissement groupé',
          userId: req.user.id,
          dbConn: db,
        })
      )();
      const receiptNumber = ensureReceiptForPayment(result.paymentId, req.user.id);
      ok.push({
        subscription_id: subscriptionId,
        payment_id: result.paymentId,
        amount: payAmount,
        receipt_number: receiptNumber,
      });
    } catch (e) {
      errors.push({ subscription_id: subscriptionId, error: humanizeError(e) });
    }
  }

  if (ok.length) {
    logActivity(req.user.id, 'payments_bulk', {
      count: ok.length,
      total: roundMoney(ok.reduce((s, r) => s + Number(r.amount), 0)),
      errors: errors.length,
    });
  }

  res.status(ok.length ? 201 : 400).json({
    ok: ok.length > 0,
    recorded: ok.length,
    failed: errors.length,
    total: roundMoney(ok.reduce((s, r) => s + Number(r.amount), 0)),
    payments: ok,
    errors,
  });
});

router.post('/:id/mark-full', (req, res) => {
  const pay = db.prepare(`SELECT * FROM payments WHERE id = ?`).get(req.params.id);
  if (!pay) return res.status(404).json({ error: 'Paiement introuvable' });
  if (!ensureMonthEditable(res, new Date().toISOString().slice(0, 10))) return undefined;
  const sub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(pay.subscription_id);
  const remaining = roundMoney(Math.max(0, Number(sub.total_price) - Number(sub.paid_amount)));
  const amount = remaining > 0.01 ? remaining : roundMoney(sub.total_price);
  try {
    const tx = db.transaction(() =>
      recordMonthlyPayment({
        subscription_id: sub.id,
        amount,
        payment_method: 'especes',
        payment_date: new Date().toISOString().slice(0, 10),
        next_due_date: addMonthsToDateStr(sub.due_date || new Date().toISOString().slice(0, 10), 1),
        notes: 'Encaissement depuis alerte',
        userId: req.user.id,
        dbConn: db,
      })
    );
    const result = tx();
    const { ensureReceiptForPayment } = require('../services/receiptService');
    ensureReceiptForPayment(result.paymentId, req.user.id);
  } catch (e) {
    console.error(e);
    const { humanizeError } = require('../utils/humanizeError');
    return res.status(400).json({ error: humanizeError(e) });
  }
  logActivity(req.user.id, 'payment_marked_full', { subscription_id: sub.id });
  res.json({ ok: true });
});

module.exports = router;
