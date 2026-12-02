const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { getClassSynthesis } = require('../services/classAnalytics');

const router = express.Router();
router.use(authMiddleware);
router.use(requireRole('ADMIN'));

router.get('/monthly-overview', (req, res) => {
  const { getMonthlyFinanceOverview } = require('../services/financeOverview');
  const m = req.query.month || new Date().toISOString().slice(0, 7);
  res.json(getMonthlyFinanceOverview(m));
});

router.get('/levels-overview', (req, res) => {
  const { getTeachersLevelsOverview } = require('../services/financeOverview');
  res.json(getTeachersLevelsOverview());
});

router.get('/synthesis', (req, res) => {
  const { level_id, month } = req.query;
  if (!level_id) return res.status(400).json({ error: 'Niveau requis' });
  const m = month || new Date().toISOString().slice(0, 7);
  const data = getClassSynthesis(Number(level_id), m);
  if (!data) return res.status(404).json({ error: 'Niveau introuvable' });
  res.json(data);
});

router.post('/assign-teacher', (req, res) => {
  const {
    level_id,
    subject_id,
    teacher_id,
    percentage_override,
    remuneration_mode,
    fixed_amount_per_student,
  } = req.body || {};
  if (!level_id || !subject_id) return res.status(400).json({ error: 'Classe et matière requis' });
  try {
    const { logRemunerationChange } = require('../services/remunerationHistory');
    db.prepare(`DELETE FROM teacher_subjects WHERE level_id = ? AND subject_id = ?`).run(
      Number(level_id),
      Number(subject_id)
    );
    if (teacher_id) {
      const t = db.prepare(`SELECT id FROM teachers WHERE id = ?`).get(Number(teacher_id));
      if (!t) return res.status(404).json({ error: 'Professeur introuvable' });
      const mode = remuneration_mode === 'fixed_per_student' ? 'fixed_per_student' : 'percentage';
      const pct =
        percentage_override !== undefined && percentage_override !== '' && percentage_override != null
          ? Number(percentage_override)
          : null;
      const fixed =
        fixed_amount_per_student !== undefined &&
        fixed_amount_per_student !== '' &&
        fixed_amount_per_student != null
          ? Number(fixed_amount_per_student)
          : null;
      db.prepare(
        `INSERT INTO teacher_subjects (teacher_id, level_id, subject_id, percentage_override, remuneration_mode, fixed_amount_per_student)
         VALUES (?,?,?,?,?,?)`
      ).run(Number(teacher_id), Number(level_id), Number(subject_id), pct, mode, fixed);
      logRemunerationChange({
        level_id: Number(level_id),
        subject_id: Number(subject_id),
        teacher_id: Number(teacher_id),
        remuneration_mode: mode,
        fixed_amount: fixed,
        percentage: pct,
        userId: req.user.id,
      });
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

module.exports = router;
