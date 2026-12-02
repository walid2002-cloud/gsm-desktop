const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { db } = require('../db/database');
const {
  getPackValidationForLevel,
  getPackSubjectRates,
  validatePackTotals,
  findMatchingPack,
  getSuggestedPackPrice,
} = require('../services/packPricing');
const { logRemunerationChange } = require('../services/remunerationHistory');

const router = express.Router();
router.use(authMiddleware);
router.use(requireRole('ADMIN'));

router.get('/level/:levelId/packs', (req, res) => {
  const levelId = Number(req.params.levelId);
  const packs = db
    .prepare(
      `SELECT pp.* FROM pricing_packs pp
       JOIN pricing_pack_levels ppl ON ppl.pack_id = pp.id
       WHERE ppl.level_id = ? AND pp.is_active = 1`
    )
    .all(levelId);

  const out = packs.map((pack) => {
    const rates = getPackSubjectRates(pack.id);
    const validation = validatePackTotals(pack.pack_price, rates);
    return {
      ...pack,
      subjects: rates,
      validation,
    };
  });
  res.json({ packs: out, validation: getPackValidationForLevel(levelId) });
});

router.get('/level/:levelId/subject-rates', (req, res) => {
  const levelId = Number(req.params.levelId);
  const rows = db
    .prepare(
      `SELECT ts.subject_id, s.name AS subject_name, ts.teacher_id, t.full_name AS teacher_name,
              ts.remuneration_mode, ts.fixed_amount_per_student, ts.percentage_override,
              t.default_percentage
       FROM teacher_subjects ts
       JOIN subjects s ON s.id = ts.subject_id
       LEFT JOIN teachers t ON t.id = ts.teacher_id
       WHERE ts.level_id = ?
       ORDER BY s.name`
    )
    .all(levelId);
  res.json({ rates: rows });
});

router.put('/assign-teacher', (req, res) => {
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
        fixed_amount_per_student !== undefined && fixed_amount_per_student !== '' && fixed_amount_per_student != null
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

router.post('/suggest', (req, res) => {
  const { level_id, subject_ids } = req.body || {};
  if (!level_id || !Array.isArray(subject_ids)) {
    return res.status(400).json({ error: 'level_id et subject_ids requis' });
  }
  const ids = subject_ids.map(Number);
  const pack = findMatchingPack(Number(level_id), ids);
  const suggestedPrice = getSuggestedPackPrice(Number(level_id), ids);
  let validation = null;
  if (pack) {
    const rates = getPackSubjectRates(pack.id);
    validation = validatePackTotals(pack.pack_price, rates);
  }
  res.json({ pack, suggested_price: suggestedPrice, validation });
});

module.exports = router;
