const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { sumTeacherAccrued } = require('../services/revenue');
const { teacherPayrollSynthesis, teacherPayrollDetailLines } = require('../services/teacherPayroll');
const { ensureMonthEditable } = require('../middleware/monthLock');

const router = express.Router();
router.use(authMiddleware, requireRole('ADMIN'));

router.get('/monthly', (req, res) => {
  const { getTeacherPaymentSummary, filterTeacherPayrollRows } = require('../services/teacherStats');
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const filter = req.query.filter || 'all';
  const data = getTeacherPaymentSummary(month);
  const rows = filterTeacherPayrollRows(data.rows, filter);
  res.json({
    month: data.month,
    period_start: data.period_start,
    period_end: data.period_end,
    stats: data.stats,
    summary: data.summary,
    filter,
    rows,
  });
});

router.get('/history', (req, res) => {
  const rows = db
    .prepare(
      `SELECT tp.*, t.full_name AS teacher_name
       FROM teacher_payments tp
       JOIN teachers t ON t.id = tp.teacher_id
       ORDER BY tp.created_at DESC
       LIMIT 500`
    )
    .all();
  res.json({ history: rows });
});

router.get('/synthesis', (req, res) => {
  const { period_start, period_end, teacher_id, level_id, subject_id } = req.query;
  const ps = period_start || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const pe = period_end || new Date().toISOString().slice(0, 10);
  const rows = teacherPayrollSynthesis(ps, pe, {
    teacher_id: teacher_id ? Number(teacher_id) : undefined,
    level_id: level_id ? Number(level_id) : undefined,
    subject_id: subject_id ? Number(subject_id) : undefined,
  });
  res.json({ period_start: ps, period_end: pe, rows });
});

router.get('/synthesis-detail', (req, res) => {
  const { period_start, period_end, teacher_id, subject_id, level_id } = req.query;
  if (!period_start || !period_end || !teacher_id || !subject_id || !level_id) {
    return res.status(400).json({ error: 'Paramètres requis : période, professeur, matière, niveau' });
  }
  const detail = teacherPayrollDetailLines(
    Number(teacher_id),
    Number(subject_id),
    Number(level_id),
    period_start,
    period_end
  );
  const t = db.prepare(`SELECT full_name FROM teachers WHERE id = ?`).get(teacher_id);
  const subj = db.prepare(`SELECT name FROM subjects WHERE id = ?`).get(subject_id);
  const lev = db.prepare(`SELECT name FROM levels WHERE id = ?`).get(level_id);
  res.json({
    teacher_name: t?.full_name,
    subject_name: subj?.name,
    level_name: lev?.name,
    period_start,
    period_end,
    ...detail,
  });
});

router.get('/summary', (req, res) => {
  const { period_start, period_end } = req.query;
  const ps = period_start || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const pe = period_end || new Date().toISOString().slice(0, 10);
  const teachers = db.prepare(`SELECT id, full_name FROM teachers WHERE status = 'active'`).all();
  const rows = teachers.map((t) => {
    const { total } = sumTeacherAccrued(t.id, ps, pe);
    const paidOut = db
      .prepare(
        `SELECT COALESCE(SUM(amount),0) AS s FROM teacher_payments
         WHERE teacher_id = ? AND status = 'paye'
           AND date(period_start) <= date(?) AND date(period_end) >= date(?)`
      )
      .get(t.id, pe, ps).s;
    return {
      teacher_id: t.id,
      teacher_name: t.full_name,
      accrued: total,
      paid_out: paidOut,
      balance: total - paidOut,
      period_start: ps,
      period_end: pe,
    };
  });
  res.json({ period_start: ps, period_end: pe, teachers: rows });
});

router.post('/', (req, res) => {
  const { teacher_id, amount, period_start, period_end, status, notes, confirm_overpay } = req.body || {};
  if (!teacher_id || amount == null || !period_start || !period_end) {
    return res.status(400).json({ error: 'Champs requis' });
  }
  if (!ensureMonthEditable(res, period_start, period_end)) return undefined;
  const amt = Number(amount);
  const { total } = sumTeacherAccrued(Number(teacher_id), period_start, period_end);
  const { sumTeacherPaidInPeriod, paymentStatus } = require('../services/teacherStats');
  const paidOut = sumTeacherPaidInPeriod(Number(teacher_id), period_start, period_end);
  const balance = total - paidOut;
  if (amt > balance + 0.02 && !confirm_overpay) {
    return res.status(400).json({
      error:
        'Le montant dépasse le solde restant pour cette période. Cochez la confirmation ou réduisez le montant.',
      code: 'OVERPAY_CONFIRM',
      balance: Math.round(balance * 100) / 100,
      accrued: Math.round(total * 100) / 100,
    });
  }

  const newPaidTotal = paidOut + amt;
  const autoStatus = paymentStatus(total, newPaidTotal);
  const st = status || autoStatus;

  const r = db
    .prepare(
      `INSERT INTO teacher_payments (teacher_id, amount, period_start, period_end, status, paid_at, notes, created_by)
       VALUES (?,?,?,?,?,?,?,?)`
    )
    .run(
      teacher_id,
      amt,
      period_start,
      period_end,
      st,
      st === 'paye' || st === 'partiel' ? new Date().toISOString().slice(0, 10) : null,
      notes || null,
      req.user.id
    );
  const tn = db.prepare(`SELECT full_name FROM teachers WHERE id = ?`).get(teacher_id)?.full_name || teacher_id;
  logActivity(
    req.user.id,
    'teacher_payment_recorded',
    `Versement professeur ${tn} : ${amt} DH (période ${period_start} → ${period_end}, statut ${st}).`
  );
  res.status(201).json({ id: r.lastInsertRowid });
});

router.get('/:id/detail', (req, res) => {
  const t = db.prepare(`SELECT * FROM teachers WHERE id = ?`).get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Professeur introuvable' });
  const ps = req.query.period_start || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const pe = req.query.period_end || new Date().toISOString().slice(0, 10);
  const { total, byStudent } = sumTeacherAccrued(t.id, ps, pe);
  res.json({ teacher: t, period_start: ps, period_end: pe, accrued: total, lines: byStudent.slice(0, 200) });
});

module.exports = router;
