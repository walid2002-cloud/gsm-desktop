const express = require('express');
const { db } = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { insertSubscriptionTx } = require('../services/subscriptionInsert');
const { ensureMonthEditable } = require('../middleware/monthLock');

const router = express.Router();
router.use(authMiddleware);

const { computeFirstPayment } = require('../services/firstPaymentSchedule');

router.post('/', (req, res) => {
  const {
    student_id,
    level_id,
    subject_ids,
    subject_lines,
    total_price,
    normal_reference_price,
    start_date,
    due_date,
    initial_paid,
    payment_method,
    notes,
    enrollment_date,
  } = req.body || {};
  if (!student_id || !level_id) {
    return res.status(400).json({ error: 'Élève et niveau requis' });
  }
  const hasLines = Array.isArray(subject_lines) && subject_lines.length > 0;
  if (!hasLines && (!Array.isArray(subject_ids) || subject_ids.length === 0)) {
    return res.status(400).json({ error: 'Au moins une matière est requise' });
  }
  if (total_price == null || !start_date) {
    return res.status(400).json({ error: 'Prix mensuel et date de début requis' });
  }
  const stu = db.prepare(`SELECT * FROM students WHERE id = ?`).get(student_id);
  if (!stu) return res.status(404).json({ error: 'Élève introuvable' });

  const enrollDate = enrollment_date || start_date;
  if (!ensureMonthEditable(res, enrollDate)) return undefined;
  const schedule = computeFirstPayment(enrollDate, Number(total_price));
  const finalDue = due_date || schedule.nextDueDate;
  const finalPaid = initial_paid != null && initial_paid !== '' ? initial_paid : schedule.amountDueToday;

  let subId;
  try {
    const tx = db.transaction(() =>
      insertSubscriptionTx(
        {
          ...req.body,
          due_date: finalDue,
          initial_paid: finalPaid,
          enrollment_date: enrollDate,
          billing_rule: schedule.rule,
        },
        req.user.id
      )
    );
    subId = tx().subscriptionId;
  } catch (e) {
    console.error(e);
    return res.status(400).json({ error: e.message || 'Erreur abonnement' });
  }
  logActivity(req.user.id, 'subscription_created', { subscription_id: subId, student_id });
  res.status(201).json({ id: subId, payment_preview: schedule });
});

router.get('/', (req, res) => {
  const isAdmin = req.user.role === 'ADMIN';
  const { status, level_id, student_id, active_only } = req.query;
  let sql = `
    SELECT sub.*, s.full_name AS student_name, s.student_phone, l.name AS level_name,
      (SELECT GROUP_CONCAT(subj.name, ', ') FROM subscription_subjects ss
       JOIN subjects subj ON subj.id = ss.subject_id WHERE ss.subscription_id = sub.id) AS subject_names
    FROM subscriptions sub
    JOIN students s ON s.id = sub.student_id
    JOIN levels l ON l.id = sub.level_id
    WHERE 1=1
  `;
  const params = [];
  if (status) {
    sql += ` AND sub.status = ?`;
    params.push(status);
  } else if (active_only === '1' || active_only === 'true') {
    sql += ` AND sub.status = 'active'`;
  }
  if (level_id) {
    sql += ` AND sub.level_id = ?`;
    params.push(level_id);
  }
  if (student_id) {
    sql += ` AND sub.student_id = ?`;
    params.push(student_id);
  }
  sql += ` ORDER BY sub.created_at DESC LIMIT 500`;
  const rows = db.prepare(sql).all(...params);
  if (isAdmin) return res.json({ subscriptions: rows });
  const filtered = rows.map(({ discount_amount, normal_reference_price, ...rest }) => rest);
  res.json({ subscriptions: filtered });
});

router.patch('/:id', (req, res) => {
  const { subject_ids, total_price, start_date, notes } = req.body || {};
  const { updateSubscriptionTx } = require('../services/subscriptionUpdate');
  try {
    const tx = db.transaction(() =>
      updateSubscriptionTx(Number(req.params.id), { subject_ids, total_price, start_date, notes }, req.user.id)
    );
    tx();
  } catch (e) {
    console.error(e);
    const { humanizeError } = require('../utils/humanizeError');
    return res.status(400).json({ error: humanizeError(e) });
  }
  logActivity(req.user.id, 'subscription_updated', { subscription_id: req.params.id });
  res.json({ ok: true });
});

router.get('/:id/detail', (req, res) => {
  const isAdmin = req.user.role === 'ADMIN';
  const sub = db
    .prepare(
      `SELECT sub.*, s.full_name AS student_name, l.name AS level_name
       FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       JOIN levels l ON l.id = sub.level_id
       WHERE sub.id = ?`
    )
    .get(req.params.id);
  if (!sub) return res.status(404).json({ error: 'Abonnement introuvable' });
  let lines = db
    .prepare(
      `SELECT ss.*, subj.name AS subject_name
       FROM subscription_subjects ss
       JOIN subjects subj ON subj.id = ss.subject_id
       WHERE ss.subscription_id = ?`
    )
    .all(req.params.id);
  if (!isAdmin) {
    lines = lines.map(
      ({
        teacher_amount,
        teacher_percentage,
        school_amount,
        teacher_id,
        remuneration_mode,
        fixed_amount_per_student,
        ...rest
      }) => rest
    );
  }
  const pays = db
    .prepare(`SELECT * FROM payments WHERE subscription_id = ? ORDER BY payment_date DESC, id DESC`)
    .all(req.params.id);
  res.json({ subscription: sub, subjects: lines, payments: pays });
});

router.post('/:id/renew', (req, res) => {
  const old = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(req.params.id);
  if (!old) return res.status(404).json({ error: 'Abonnement introuvable' });
  const {
    total_price,
    normal_reference_price,
    start_date,
    due_date,
    initial_paid,
    payment_method,
    notes,
    subject_lines,
  } = req.body || {};
  if (!due_date) return res.status(400).json({ error: 'Nouvelle date d’échéance requise' });
  if (!ensureMonthEditable(res, start_date || old.due_date)) return undefined;

  let subjectIds;
  let linesPayload = subject_lines;
  if (linesPayload && linesPayload.length) {
    subjectIds = linesPayload.map((l) => Number(l.subject_id));
  } else {
    subjectIds = db
      .prepare(`SELECT subject_id FROM subscription_subjects WHERE subscription_id = ? ORDER BY id`)
      .all(req.params.id)
      .map((r) => r.subject_id);
  }

  let subId;
  try {
    const tx = db.transaction(() => {
      db.prepare(`UPDATE subscriptions SET status = 'renewed' WHERE id = ?`).run(old.id);
      return insertSubscriptionTx(
        {
          student_id: old.student_id,
          level_id: old.level_id,
          subject_ids: subjectIds,
          subject_lines: linesPayload,
          total_price: total_price ?? old.total_price,
          normal_reference_price: normal_reference_price ?? old.normal_reference_price,
          start_date: start_date || old.due_date,
          due_date,
          initial_paid,
          payment_method,
          notes,
        },
        req.user.id
      );
    });
    subId = tx().subscriptionId;
  } catch (e) {
    console.error(e);
    return res.status(400).json({ error: e.message || 'Erreur renouvellement' });
  }
  logActivity(req.user.id, 'subscription_renewed', { old_id: old.id, new_id: subId });
  res.status(201).json({ id: subId });
});

module.exports = router;
