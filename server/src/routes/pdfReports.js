const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/auth');
const {
  getClassReportData,
  getTeacherReportData,
  getStudentReportData,
} = require('../services/reportData');
const { buildReportHtml } = require('../services/reportHtml');

const router = express.Router();
router.use(authMiddleware);

function sendReport(res, data) {
  try {
    const html = buildReportHtml(data);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-GSM-Filename', encodeURIComponent(data.filename || 'GSM_rapport.pdf'));
    res.setHeader('X-GSM-Landscape', data.landscape ? '1' : '0');
    res.send(html);
  } catch (e) {
    console.error('[pdf-reports]', e);
    res.status(500).json({ error: e.message || 'Erreur génération rapport' });
  }
}

/** Rapport de classe — ADMIN + SECRETAIRE (sans finances internes) */
router.get('/class', (req, res) => {
  const { level_id, month, mode, subject_id } = req.query;
  if (!level_id) return res.status(400).json({ error: 'level_id requis' });
  const data = getClassReportData(level_id, month, mode || 'month', { subject_id });
  if (!data) return res.status(404).json({ error: 'Classe introuvable' });
  sendReport(res, data);
});

/** Rapport professeur — ADMIN uniquement (inclut paie) */
router.get('/teacher', requireRole('ADMIN'), (req, res) => {
  const { teacher_id, month, level_id, subject_id } = req.query;
  if (!teacher_id) return res.status(400).json({ error: 'teacher_id requis' });
  const data = getTeacherReportData(teacher_id, month, { level_id, subject_id });
  if (!data) return res.status(404).json({ error: 'Professeur introuvable' });
  sendReport(res, data);
});

/** Fiche élève — ADMIN + SECRETAIRE (sans finances internes) */
router.get('/student', (req, res) => {
  const { student_id } = req.query;
  if (!student_id) return res.status(400).json({ error: 'student_id requis' });
  const data = getStudentReportData(student_id);
  if (!data) return res.status(404).json({ error: 'Élève introuvable' });
  sendReport(res, data);
});

/** Métadonnées JSON (filename, landscape) sans HTML */
router.get('/meta', (req, res) => {
  const { type, level_id, teacher_id, student_id, month, mode } = req.query;
  let data = null;
  if (type === 'class') data = getClassReportData(level_id, month, mode || 'month', { subject_id: req.query.subject_id });
  else if (type === 'teacher' && req.user.role === 'ADMIN') {
    data = getTeacherReportData(teacher_id, month, { level_id: req.query.level_id, subject_id: req.query.subject_id });
  }
  else if (type === 'student') data = getStudentReportData(student_id);
  if (!data) return res.status(404).json({ error: 'Données introuvables' });
  res.json({
    filename: data.filename,
    landscape: !!data.landscape,
    title: data.type,
  });
});

module.exports = router;
