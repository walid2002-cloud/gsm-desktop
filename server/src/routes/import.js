const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { db } = require('../db/database');
const { buildTemplateWorkbook, buildErrorReport } = require('../services/import/parseFile');
const { previewStudents, commitStudents } = require('../services/import/studentImport');
const { previewTeachers, commitTeachers } = require('../services/import/teacherImport');
const { getAllLevels } = require('../services/import/levelMatcher');

const router = express.Router();
router.use(authMiddleware);

function loadLevelsWithSubjects() {
  const levels = getAllLevels();
  const subjectsByLevel = {};
  for (const l of levels) {
    subjectsByLevel[l.id] = db
      .prepare(
        `SELECT s.id, s.name FROM subjects s
         JOIN level_subjects ls ON ls.subject_id = s.id
         WHERE ls.level_id = ? ORDER BY s.name`
      )
      .all(l.id);
  }
  return { levels, subjectsByLevel };
}

router.get('/students/template', (req, res) => {
  const { levels } = loadLevelsWithSubjects();
  const buf = buildTemplateWorkbook('students', levels);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=gsm-modele-eleves.xlsx');
  res.send(buf);
});

router.get('/teachers/template', requireRole('ADMIN'), (req, res) => {
  const { levels, subjectsByLevel } = loadLevelsWithSubjects();
  const buf = buildTemplateWorkbook('teachers', levels, subjectsByLevel);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=gsm-modele-professeurs.xlsx');
  res.send(buf);
});

router.post('/students/preview', (req, res) => {
  try {
    const data = previewStudents(req.body || {});
    res.json(data);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Erreur lecture fichier' });
  }
});

router.post('/students/commit', (req, res) => {
  const { rows } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) {
    return res.status(400).json({ error: 'Aucune ligne à importer' });
  }
  try {
    const stats = commitStudents(rows, req.user.id);
    logActivity(req.user.id, 'student_bulk_import', {
      added: stats.added,
      updated: stats.updated,
      skipped: stats.skipped,
      errors: stats.errors,
    });
    res.json({ ok: true, stats });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e.message || 'Erreur import' });
  }
});

router.post('/students/error-report', (req, res) => {
  const { rows } = req.body || {};
  const buf = buildErrorReport(rows || [], 'students');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=gsm-import-eleves-erreurs.xlsx');
  res.send(buf);
});

router.post('/teachers/preview', requireRole('ADMIN'), (req, res) => {
  try {
    const data = previewTeachers(req.body || {});
    res.json(data);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Erreur lecture fichier' });
  }
});

router.post('/teachers/commit', requireRole('ADMIN'), (req, res) => {
  const { rows } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) {
    return res.status(400).json({ error: 'Aucune ligne à importer' });
  }
  try {
    const stats = commitTeachers(rows, req.user.id);
    logActivity(req.user.id, 'teacher_bulk_import', stats);
    res.json({ ok: true, stats });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e.message || 'Erreur import' });
  }
});

router.post('/teachers/error-report', requireRole('ADMIN'), (req, res) => {
  const { rows } = req.body || {};
  const buf = buildErrorReport(rows || [], 'teachers');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=gsm-import-profs-erreurs.xlsx');
  res.send(buf);
});

module.exports = router;
