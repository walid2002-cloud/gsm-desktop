const express = require('express');
const { db } = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { roundMoney } = require('../services/money');
const { humanizeError } = require('../utils/humanizeError');

const router = express.Router();
router.use(authMiddleware);

function monthBounds(monthStr) {
  const month = (monthStr || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return {
    month,
    from: `${month}-01`,
    to: `${month}-${String(last).padStart(2, '0')}`,
  };
}

function parseCharge(body) {
  const name = String(body?.name || '').trim();
  const amount = roundMoney(body?.amount);
  const chargeDate = String(body?.charge_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const notes = body?.notes != null ? String(body.notes).trim() || null : null;
  if (!name) {
    const err = new Error('Indiquez le nom de la charge.');
    err.status = 400;
    throw err;
  }
  if (!(amount > 0)) {
    const err = new Error('Indiquez un prix supérieur à 0.');
    err.status = 400;
    throw err;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(chargeDate)) {
    const err = new Error('Date invalide.');
    err.status = 400;
    throw err;
  }
  return { name, amount, chargeDate, notes };
}

router.get('/', (req, res) => {
  const { month, from, to } = monthBounds(req.query.month);
  const charges = db
    .prepare(
      `SELECT c.*, u.name AS created_by_name, u.role AS created_by_role
       FROM charges c
       LEFT JOIN users u ON u.id = c.created_by
       WHERE date(c.charge_date) >= date(?) AND date(c.charge_date) <= date(?)
       ORDER BY c.charge_date DESC, c.id DESC`
    )
    .all(from, to);
  const total = roundMoney(charges.reduce((s, r) => s + Number(r.amount || 0), 0));
  res.json({ month, from, to, total, count: charges.length, charges });
});

router.post('/', (req, res) => {
  try {
    const { name, amount, chargeDate, notes } = parseCharge(req.body || {});
    const result = db
      .prepare(
        `INSERT INTO charges (name, amount, charge_date, notes, created_by) VALUES (?,?,?,?,?)`
      )
      .run(name, amount, chargeDate, notes, req.user.id);
    logActivity(req.user.id, 'charge_added', { id: result.lastInsertRowid, name, amount });
    const charge = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(result.lastInsertRowid);
    res.status(201).json({ ok: true, charge });
  } catch (e) {
    res.status(e.status || 400).json({ error: humanizeError(e) });
  }
});

router.patch('/:id', (req, res) => {
  const existing = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Charge introuvable.' });
  try {
    const { name, amount, chargeDate, notes } = parseCharge({ ...existing, ...req.body });
    db.prepare(`UPDATE charges SET name = ?, amount = ?, charge_date = ?, notes = ? WHERE id = ?`).run(
      name,
      amount,
      chargeDate,
      notes,
      existing.id
    );
    logActivity(req.user.id, 'charge_updated', { id: existing.id, name, amount });
    res.json({ ok: true, charge: db.prepare(`SELECT * FROM charges WHERE id = ?`).get(existing.id) });
  } catch (e) {
    res.status(e.status || 400).json({ error: humanizeError(e) });
  }
});

router.delete('/:id', (req, res) => {
  const existing = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Charge introuvable.' });
  db.prepare(`DELETE FROM charges WHERE id = ?`).run(existing.id);
  logActivity(req.user.id, 'charge_deleted', { id: existing.id, name: existing.name, amount: existing.amount });
  res.json({ ok: true });
});

module.exports = router;
