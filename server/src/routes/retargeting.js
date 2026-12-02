const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const {
  getRetargetingOpportunities,
  listRetargetingGlobal,
  buildWhatsAppMessage,
} = require('../services/retargeting');
const {
  analyzeStudentSubjects,
  getSubjectTimeline,
  buildSubjectWhatsApp,
} = require('../services/studentSubjectAnalysis');

const router = express.Router();
router.use(authMiddleware);
router.use(requireRole('ADMIN'));

router.get('/', (req, res) => {
  const { level_id, missing_subject_id, contact_status } = req.query;
  const rows = listRetargetingGlobal({
    level_id: level_id ? Number(level_id) : undefined,
    missing_subject_id: missing_subject_id ? Number(missing_subject_id) : undefined,
    contact_status,
  });
  res.json({ opportunities: rows });
});

router.get('/student/:id', (req, res) => {
  const data = getRetargetingOpportunities(Number(req.params.id));
  if (!data) return res.status(404).json({ error: 'Élève introuvable' });
  res.json(data);
});

router.get('/student/:id/subjects', (req, res) => {
  const data = analyzeStudentSubjects(Number(req.params.id));
  if (!data) return res.status(404).json({ error: 'Élève introuvable' });
  res.json(data);
});

router.get('/student/:id/subjects/:subjectId/history', (req, res) => {
  const student = db.prepare(`SELECT level_id FROM students WHERE id = ?`).get(req.params.id);
  if (!student) return res.status(404).json({ error: 'Élève introuvable' });
  const subject = db.prepare(`SELECT id, name FROM subjects WHERE id = ?`).get(req.params.subjectId);
  if (!subject) return res.status(404).json({ error: 'Matière introuvable' });
  const timeline = getSubjectTimeline(Number(req.params.id), Number(req.params.subjectId), student.level_id);
  res.json({ subject, timeline });
});

router.get('/student/:id/whatsapp', (req, res) => {
  const subjectIds = req.query.subjects
    ? String(req.query.subjects)
        .split(',')
        .map(Number)
        .filter(Boolean)
    : [];
  const mode = req.query.mode === 'repropose' ? 'repropose' : 'propose';
  if (subjectIds.length === 1) {
    const data = buildSubjectWhatsApp(Number(req.params.id), subjectIds[0], mode);
    if (!data) return res.status(404).json({ error: 'Élève introuvable' });
    return res.json(data);
  }
  const data = buildWhatsAppMessage(Number(req.params.id), subjectIds);
  if (!data) return res.status(404).json({ error: 'Élève introuvable' });
  res.json(data);
});

router.post('/contacts', (req, res) => {
  const { student_id, subject_id, result, message_preview, notes } = req.body || {};
  if (!student_id) return res.status(400).json({ error: 'Élève requis' });
  const r = db
    .prepare(
      `INSERT INTO retargeting_contacts (student_id, subject_id, contacted_by, contact_date, result, message_preview, notes)
       VALUES (?, ?, ?, date('now'), ?, ?, ?)`
    )
    .run(student_id, subject_id || null, req.user.id, result || 'contacted', message_preview || null, notes || null);
  logActivity(req.user.id, 'retargeting_contact', { student_id, subject_id, result });
  res.status(201).json({ id: r.lastInsertRowid });
});

router.patch('/history/:studentId/:subjectId', (req, res) => {
  const { status, exclude_retarget, notes } = req.body || {};
  const student = db.prepare(`SELECT level_id FROM students WHERE id = ?`).get(req.params.studentId);
  if (!student) return res.status(404).json({ error: 'Élève introuvable' });

  const existing = db
    .prepare(
      `SELECT * FROM student_subject_history WHERE student_id = ? AND subject_id = ? AND level_id = ?`
    )
    .get(req.params.studentId, req.params.subjectId, student.level_id);

  const nextStatus = status || existing?.status || 'never';
  const nextExclude =
    exclude_retarget !== undefined ? (exclude_retarget ? 1 : 0) : existing?.exclude_retarget || 0;

  db.prepare(
    `INSERT INTO student_subject_history (student_id, subject_id, level_id, status, exclude_retarget, notes, started_at, ended_at)
     VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, date('now')), CASE WHEN ? IN ('stopped','cancelled') THEN date('now') ELSE NULL END)
     ON CONFLICT(student_id, subject_id, level_id) DO UPDATE SET
       status = excluded.status,
       exclude_retarget = excluded.exclude_retarget,
       notes = COALESCE(excluded.notes, student_subject_history.notes),
       ended_at = CASE
         WHEN excluded.status IN ('stopped','cancelled') THEN COALESCE(student_subject_history.ended_at, date('now'))
         WHEN excluded.status = 'active' THEN NULL
         ELSE student_subject_history.ended_at
       END`
  ).run(
    req.params.studentId,
    req.params.subjectId,
    student.level_id,
    nextStatus,
    nextExclude,
    notes || null,
    existing?.started_at || null,
    nextStatus
  );
  logActivity(req.user.id, 'subject_history_updated', {
    student_id: req.params.studentId,
    subject_id: req.params.subjectId,
    status: nextStatus,
    exclude_retarget: nextExclude,
  });
  res.json({ ok: true });
});

module.exports = router;
