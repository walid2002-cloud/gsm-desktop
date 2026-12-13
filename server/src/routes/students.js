const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { insertSubscriptionTx } = require('../services/subscriptionInsert');
const { computeFirstPayment } = require('../services/firstPaymentSchedule');
const { getLevelIfUsable } = require('../services/activeLevels');
const { ensureMonthEditable } = require('../middleware/monthLock');

const router = express.Router();
router.use(authMiddleware);

function findStudentByPhone(phone) {
  const p = String(phone || '').trim();
  if (!p || p.length < 9) return null;
  return db
    .prepare(
      `SELECT s.id, s.full_name, l.name AS level_name
       FROM students s
       JOIN levels l ON l.id = s.level_id
       WHERE s.status != 'archive'
         AND s.student_phone IS NOT NULL
         AND trim(s.student_phone) = trim(?)
       LIMIT 1`
    )
    .get(p);
}

function listStudentsSql() {
  return `
    SELECT s.*, l.name AS level_name,
      ls.id AS active_subscription_id,
      ls.total_price AS subscription_total,
      ls.payment_status AS subscription_payment_status,
      ls.start_date AS subscription_start,
      ls.due_date AS subscription_due,
      ls.paid_amount AS subscription_paid,
      ls.remaining_amount AS subscription_remaining,
      agg.subject_names,
      lp.last_payment_date,
      lp.last_payment_amount
    FROM students s
    JOIN levels l ON l.id = s.level_id
    LEFT JOIN subscriptions ls ON ls.id = (
      SELECT id FROM subscriptions
      WHERE student_id = s.id AND status = 'active'
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    )
    LEFT JOIN (
      SELECT ss.subscription_id,
             GROUP_CONCAT(DISTINCT subj.name) AS subject_names
      FROM subscription_subjects ss
      JOIN subjects subj ON subj.id = ss.subject_id
      GROUP BY ss.subscription_id
    ) agg ON agg.subscription_id = ls.id
    LEFT JOIN (
      SELECT subscription_id, MAX(payment_date) AS last_payment_date,
             (SELECT amount FROM payments p2 WHERE p2.subscription_id = p.subscription_id ORDER BY payment_date DESC LIMIT 1) AS last_payment_amount
      FROM payments p
      GROUP BY subscription_id
    ) lp ON lp.subscription_id = ls.id
    WHERE 1=1
  `;
}

router.get('/', (req, res) => {
  const { q, status, level_id, payment_status, subject_id } = req.query;
  let sql = listStudentsSql();
  const params = [];
  if (q) {
    sql += ` AND (s.full_name LIKE ? OR s.student_phone LIKE ? OR s.parent_phone LIKE ?)`;
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (status) {
    sql += ` AND s.status = ?`;
    params.push(status);
  }
  if (level_id) {
    sql += ` AND s.level_id = ?`;
    params.push(level_id);
  }
  if (payment_status) {
    sql += ` AND ls.payment_status = ?`;
    params.push(payment_status);
  }
  if (subject_id) {
    sql += ` AND ls.id IN (SELECT subscription_id FROM subscription_subjects WHERE subject_id = ?)`;
    params.push(subject_id);
  }
  sql += ` ORDER BY s.created_at DESC`;
  const rows = db.prepare(sql).all(...params);
  res.json({ students: rows });
});

/** Classe de chaque élève (pour les identifiants du type TC-0123). */
router.get('/codes', (req, res) => {
  const rows = db
    .prepare(`SELECT s.id, COALESCE(l.name, '') AS level_name FROM students s LEFT JOIN levels l ON l.id = s.level_id`)
    .all();
  res.json({ levels: Object.fromEntries(rows.map((r) => [r.id, r.level_name])) });
});

router.get('/stats', (req, res) => {
  const isAdmin = req.user.role === 'ADMIN';
  const active = db.prepare(`SELECT COUNT(*) AS c FROM students WHERE status = 'active'`).get().c;
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const enrolledMonth = db
    .prepare(
      `SELECT COUNT(*) AS c FROM students
       WHERE status = 'active'
         AND date(COALESCE(enrollment_date, created_at)) >= date(?)`
    )
    .get(monthStart).c;
  const { countLateStudents } = require('../services/lateStudents');
  const overdue = countLateStudents(db);
  const alertCount = db
    .prepare(
      `SELECT COUNT(*) AS c FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       WHERE sub.status = 'active' AND s.status = 'active'
         AND (sub.payment_status IN ('en_retard','non_paye','partiel') OR date(sub.due_date) <= date('now', '+3 days'))`
    )
    .get().c;
  let paymentsTodayTotal = null;
  if (isAdmin) {
    const today = new Date().toISOString().slice(0, 10);
    paymentsTodayTotal =
      db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE date(payment_date) = date(?)`).get(today)
        .s || 0;
  }
  res.json({
    active_students: active,
    enrolled_this_month: enrolledMonth,
    overdue_subscriptions: overdue,
    alert_count: alertCount,
    payments_today_total: paymentsTodayTotal,
  });
});

router.get('/overview', requireRole('ADMIN'), (_req, res) => {
  const { getStudentsOverview } = require('../services/studentsOverview');
  res.json(getStudentsOverview(db));
});

router.get('/level/:levelId', requireRole('ADMIN'), (req, res) => {
  const { getLevelDetail } = require('../services/studentsOverview');
  const data = getLevelDetail(Number(req.params.levelId), db);
  if (!data) return res.status(404).json({ error: 'Classe introuvable' });
  res.json(data);
});

router.get('/check-phone', (req, res) => {
  const row = findStudentByPhone(req.query.phone);
  if (!row) return res.json({ exists: false });
  res.json({
    exists: true,
    student: { id: row.id, full_name: row.full_name, level_name: row.level_name },
  });
});

router.post('/enrollment', (req, res) => {
  const b = req.body || {};
  const {
    full_name,
    student_phone,
    parent_phone,
    cycle,
    level_id,
    notes,
    status,
    enrollment_date,
    subject_ids,
    total_price,
    normal_reference_price,
    start_date,
    first_payment_override,
  } = b;

  if (!full_name || !String(full_name).trim()) {
    return res.status(400).json({ error: 'Entrez le nom et prénom.' });
  }
  if (!level_id) {
    return res.status(400).json({ error: 'Choisissez un cours ou un niveau.' });
  }
  if (!Array.isArray(subject_ids) || subject_ids.length === 0) {
    return res.status(400).json({ error: 'Choisissez au moins une matière.' });
  }
  if (total_price == null || total_price === '' || Number(total_price) <= 0) {
    return res.status(400).json({ error: 'Entrez le prix mensuel.' });
  }

  const info = getLevelIfUsable(db, level_id);
  if (!info) return res.status(400).json({ error: 'Niveau invalide ou indisponible' });
  const effectiveCycle = cycle || info.cycle;
  if (cycle && info.cycle !== cycle) {
    return res.status(400).json({ error: 'Le niveau ne correspond pas au cycle choisi' });
  }

  if (student_phone) {
    const dupPhone = findStudentByPhone(student_phone);
    if (dupPhone) {
      return res.status(409).json({
        error: `Un élève avec ce numéro existe déjà : ${dupPhone.full_name}`,
        duplicate_id: dupPhone.id,
      });
    }
  }

  const enrollDate = enrollment_date || start_date || new Date().toISOString().slice(0, 10);
  if (!ensureMonthEditable(res, enrollDate)) return undefined;
  const isAdmin = req.user.role === 'ADMIN';
  const schedule = computeFirstPayment(
    enrollDate,
    Number(total_price),
    isAdmin && first_payment_override != null ? first_payment_override : null
  );

  let studentId;
  let enrollResult;
  try {
    const tx = db.transaction(() => {
      const r = db
        .prepare(
          `INSERT INTO students (full_name, student_phone, parent_phone, cycle, level_id, notes, status, enrollment_date, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
        )
        .run(
          full_name.trim(),
          student_phone || null,
          parent_phone || null,
          effectiveCycle,
          level_id,
          notes || null,
          status || 'active',
          enrollDate
        );
      studentId = r.lastInsertRowid;
      enrollResult = insertSubscriptionTx(
        {
          student_id: studentId,
          level_id,
          subject_ids,
          total_price,
          normal_reference_price,
          start_date: start_date || enrollDate,
          due_date: schedule.nextDueDate,
          initial_paid: schedule.amountDueToday,
          enrollment_date: enrollDate,
          billing_rule: schedule.rule,
          first_payment_override: isAdmin ? first_payment_override : null,
          isAdminOverride: isAdmin && first_payment_override != null,
          notes: b.subscription_notes ?? notes,
        },
        req.user.id
      );
      if (
        req.user.role === 'SECRETAIRE' &&
        schedule.amountDueToday > 0 &&
        !enrollResult.paymentId
      ) {
        throw new Error('Le premier paiement n\'a pas pu être enregistré.');
      }
    });
    tx();
  } catch (e) {
    console.error(e);
    return res.status(400).json({ error: e.message || 'Erreur inscription' });
  }

  const subscriptionId = enrollResult.subscriptionId;

  const subjectNamesList = subject_ids
    .map((id) => db.prepare(`SELECT name FROM subjects WHERE id = ?`).get(Number(id))?.name)
    .filter(Boolean);
  const subjNames = subjectNamesList.join(' + ');

  const who = req.user.role === 'ADMIN' ? 'Administrateur' : 'Secrétaire';
  logActivity(
    req.user.id,
    'student_enrolled',
    `${who} a inscrit ${full_name.trim()} — ${info.name} (${subjNames}) — ${Number(total_price)} DH/mois — 1er paiement ${enrollResult.firstPaymentAmount} DH (${schedule.ruleLabel}).`
  );

  res.status(201).json({
    student_id: studentId,
    subscription_id: subscriptionId,
    level_id: Number(level_id),
    level_name: info.name,
    subject_names: subjectNamesList,
    payment_preview: schedule,
    payment_collected: enrollResult.firstPaymentAmount > 0,
    first_payment: {
      amount: enrollResult.firstPaymentAmount,
      payment_id: enrollResult.paymentId,
      receipt_number: enrollResult.receiptNumber,
      payment_date: enrollDate,
    },
    payment_id: enrollResult.paymentId,
    receipt_number: enrollResult.receiptNumber,
    next_due_date: enrollResult.nextDueDate,
    payment_status: enrollResult.paymentStatus,
  });
});

router.get('/:id/detail-full', (req, res) => {
  const isAdmin = req.user.role === 'ADMIN';
  const s = db
    .prepare(`SELECT s.*, l.name AS level_name FROM students s JOIN levels l ON l.id = s.level_id WHERE s.id = ?`)
    .get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Élève introuvable' });

  const subs = db
    .prepare(
      `SELECT sub.*, l.name AS level_name
       FROM subscriptions sub
       JOIN levels l ON l.id = sub.level_id
       WHERE sub.student_id = ?
       ORDER BY sub.created_at DESC`
    )
    .all(req.params.id);

  const enriched = subs.map((sub) => {
    let lines = db
      .prepare(
        `SELECT ss.*, subj.name AS subject_name, t.full_name AS teacher_name
         FROM subscription_subjects ss
         JOIN subjects subj ON subj.id = ss.subject_id
         LEFT JOIN teachers t ON t.id = ss.teacher_id
         WHERE ss.subscription_id = ?`
      )
      .all(sub.id);
    if (!isAdmin) {
      lines = lines.map((row) => {
        const {
          teacher_amount,
          teacher_percentage,
          school_amount,
          remuneration_mode,
          fixed_amount_per_student,
          ...rest
        } = row;
        return rest;
      });
    }
    const pays = db
      .prepare(
        `SELECT p.*, r.receipt_number FROM payments p
         LEFT JOIN receipts r ON r.payment_id = p.id
         WHERE p.subscription_id = ? ORDER BY p.payment_date DESC, p.id DESC`
      )
      .all(sub.id);
    return { ...sub, subject_lines: lines, payments: pays };
  });

  let subjectAnalysis = null;
  if (isAdmin) {
    try {
      const { analyzeStudentSubjects } = require('../services/studentSubjectAnalysis');
      subjectAnalysis = analyzeStudentSubjects(Number(req.params.id));
    } catch {
      /* ignore */
    }
  }

  res.json({
    student: s,
    subscriptions: enriched,
    subjectAnalysis: isAdmin ? subjectAnalysis : undefined,
    retargeting: isAdmin && subjectAnalysis
      ? {
          student: subjectAnalysis.student,
          currentSubjects: subjectAnalysis.current,
          opportunities: subjectAnalysis.to_propose,
          pastSubjects: subjectAnalysis.past,
        }
      : undefined,
  });
});

router.get('/:id', (req, res) => {
  const s = db
    .prepare(`SELECT s.*, l.name AS level_name FROM students s JOIN levels l ON l.id = s.level_id WHERE s.id = ?`)
    .get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Élève introuvable' });
  const subs = db
    .prepare(
      `SELECT sub.*, l.name AS level_name
       FROM subscriptions sub
       JOIN levels l ON l.id = sub.level_id
       WHERE sub.student_id = ?
       ORDER BY sub.created_at DESC`
    )
    .all(req.params.id);
  res.json({ student: s, subscriptions: subs });
});

router.post('/', (req, res) => {
  const {
    full_name,
    student_phone,
    parent_phone,
    cycle,
    level_id,
    notes,
    status,
    enrollment_date,
  } = req.body || {};
  if (!full_name || !level_id) {
    return res.status(400).json({ error: 'Nom et cours ou niveau requis' });
  }
  const info = getLevelIfUsable(db, level_id);
  if (!info) return res.status(400).json({ error: 'Niveau invalide ou indisponible' });
  const effectiveCycle = cycle || info.cycle;
  if (cycle && info.cycle !== cycle) {
    return res.status(400).json({ error: 'Le niveau ne correspond pas au cycle choisi' });
  }

  const dup = db
    .prepare(
      `SELECT id, full_name FROM students
       WHERE status != 'archive' AND lower(trim(full_name)) = lower(trim(?))
         AND (
           (? IS NOT NULL AND ? != '' AND student_phone = ?)
           OR ((? IS NULL OR ? = '') AND (student_phone IS NULL OR student_phone = ''))
         )`
    )
    .get(full_name.trim(), student_phone, student_phone, student_phone, student_phone, student_phone);
  if (dup) {
    return res.status(409).json({
      error: `Un élève similaire existe déjà : ${dup.full_name}. Vérifiez les doublons avant de créer.`,
      duplicate_id: dup.id,
    });
  }

  const r = db
    .prepare(
      `INSERT INTO students (full_name, student_phone, parent_phone, cycle, level_id, notes, status, enrollment_date, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    )
    .run(
      full_name.trim(),
      student_phone || null,
      parent_phone || null,
      effectiveCycle,
      level_id,
      notes || null,
      status || 'active',
      enrollment_date || null
    );
  logActivity(
    req.user.id,
    'student_created',
    `Création fiche élève : ${full_name.trim()} (niveau id ${level_id}).`
  );
  res.status(201).json({ id: r.lastInsertRowid });
});

router.patch('/:id', (req, res) => {
  const s = db.prepare(`SELECT * FROM students WHERE id = ?`).get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Élève introuvable' });
  const b = req.body || {};
  const nextLevel = b.level_id !== undefined ? Number(b.level_id) : s.level_id;
  let nextCycle = b.cycle !== undefined ? b.cycle : s.cycle;
  if (b.level_id !== undefined) {
    const info = getLevelIfUsable(db, nextLevel);
    if (!info) return res.status(400).json({ error: 'Niveau invalide ou indisponible' });
    nextCycle = b.cycle || info.cycle;
    if (b.cycle && info.cycle !== b.cycle) {
      return res.status(400).json({ error: 'Le niveau ne correspond pas au cycle choisi' });
    }
  } else if (b.cycle !== undefined) {
    const info = getLevelIfUsable(db, nextLevel);
    if (!info) return res.status(400).json({ error: 'Niveau invalide ou indisponible' });
    if (info.cycle !== nextCycle) {
      return res.status(400).json({ error: 'Le niveau ne correspond pas au cycle choisi' });
    }
  }
  const fields = [];
  const vals = [];
  const map = [
    ['full_name', b.full_name],
    ['student_phone', b.student_phone],
    ['parent_phone', b.parent_phone],
    ['cycle', b.level_id !== undefined ? nextCycle : b.cycle],
    ['level_id', b.level_id],
    ['notes', b.notes],
    ['status', b.status],
    ['enrollment_date', b.enrollment_date],
  ];
  for (const [k, v] of map) {
    if (v !== undefined) {
      fields.push(`${k} = ?`);
      vals.push(v);
    }
  }
  if (!fields.length) return res.status(400).json({ error: 'Rien à modifier' });
  fields.push(`updated_at = datetime('now')`);
  vals.push(req.params.id);
  db.prepare(`UPDATE students SET ${fields.join(', ')} WHERE id = ?`).run(...vals);

  if (b.status === 'archive') {
    logActivity(req.user.id, 'student_archived', `Élève #${req.params.id} archivé.`);
  } else {
    logActivity(req.user.id, 'student_updated', `Élève #${req.params.id} modifié.`);
  }
  res.json({ ok: true });
});

router.post('/:id/deactivate', (req, res) => {
  const { deactivateStudent, checkLatenessDeactivationAllowed } = require('../services/studentStatusService');
  const confirm = req.body?.confirm === true;
  if (!confirm) {
    return res.status(400).json({ error: 'Confirmation requise pour désactiver cet élève.' });
  }
  const gate = checkLatenessDeactivationAllowed(db, Number(req.params.id));
  const adminOverride = req.user.role === 'ADMIN' && req.body?.admin_override === true;
  if (!gate.allowed && !adminOverride) {
    return res.status(400).json({ error: gate.reason || 'Désactivation non autorisée', days_late: gate.days_late });
  }
  try {
    const result = deactivateStudent(db, {
      studentId: Number(req.params.id),
      reason: req.body?.reason || 'Retard de paiement supérieur à une semaine',
      userId: req.user.id,
    });
    logActivity(req.user.id, 'student_deactivated', {
      student_id: result.student_id,
      reason: req.body?.reason || 'late_week',
      days_late: gate.days_late,
    });
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(e.code === 'NOT_FOUND' ? 404 : 400).json({ error: e.message });
  }
});

router.post('/:id/stop-continuing', requireRole('SECRETAIRE', 'ADMIN'), (req, res) => {
  const { markStudentStopped } = require('../services/studentStatusService');
  const confirm = req.body?.confirm === true;
  if (!confirm) {
    return res.status(400).json({ error: 'Confirmation requise.' });
  }
  try {
    const result = markStudentStopped(db, {
      studentId: Number(req.params.id),
      reason: req.body?.reason,
      userId: req.user.id,
      effectiveDate: req.body?.stopped_at || undefined,
    });
    logActivity(req.user.id, 'student_stopped_continuing', {
      student_id: result.student_id,
      reason: result.stopped_reason,
    });
    res.json({ ok: true, ...result });
  } catch (e) {
    const code = e.code === 'NOT_FOUND' ? 404 : 400;
    res.status(code).json({ error: e.message });
  }
});

router.post('/:id/resume-continuing', requireRole('SECRETAIRE', 'ADMIN'), (req, res) => {
  const { resumeStudentContinuation } = require('../services/studentStatusService');
  try {
    const result = resumeStudentContinuation(db, {
      studentId: Number(req.params.id),
      reason: req.body?.reason,
      userId: req.user.id,
    });
    logActivity(req.user.id, 'student_resumed_continuing', { student_id: result.student_id });
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(e.code === 'NOT_FOUND' ? 404 : 400).json({ error: e.message });
  }
});

router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id, full_name FROM students WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Élève introuvable' });
  try {
    const tx = db.transaction(() => {
      const payIds = db.prepare('SELECT id FROM payments WHERE student_id = ?').all(id).map((p) => p.id);
      if (payIds.length) {
        db.prepare(`DELETE FROM receipts WHERE payment_id IN (${payIds.map(() => '?').join(',')})`).run(...payIds);
        db.prepare('DELETE FROM payments WHERE student_id = ?').run(id);
      }
      db.prepare('DELETE FROM subscriptions WHERE student_id = ?').run(id);
      db.prepare('DELETE FROM students WHERE id = ?').run(id);
    });
    tx();
    logActivity(req.user.id, 'student_deleted', `Élève #${id} ${existing.full_name} supprimé.`);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Impossible de supprimer cet élève.' });
  }
});

module.exports = router;
