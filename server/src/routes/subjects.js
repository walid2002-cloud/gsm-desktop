const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware);

router.get('/', (req, res) => {
  res.json({ subjects: db.prepare(`SELECT * FROM subjects ORDER BY name`).all() });
});

router.post('/', requireRole('ADMIN'), (req, res) => {
  const { name } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Nom requis' });
  const r = db.prepare(`INSERT INTO subjects (name) VALUES (?)`).run(name.trim());
  res.status(201).json({ id: r.lastInsertRowid });
});

router.patch('/:id', requireRole('ADMIN'), (req, res) => {
  const { name } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Nom requis' });
  db.prepare(`UPDATE subjects SET name = ? WHERE id = ?`).run(name.trim(), req.params.id);
  res.json({ ok: true });
});

router.delete('/:id', requireRole('ADMIN'), (req, res) => {
  try {
    db.prepare(`DELETE FROM subjects WHERE id = ?`).run(req.params.id);
  } catch (e) {
    return res.status(400).json({ error: 'Impossible de supprimer (références existantes)' });
  }
  res.json({ ok: true });
});

router.get('/by-level/:levelId', (req, res) => {
  const rows = db
    .prepare(
      `SELECT s.* FROM subjects s
       JOIN level_subjects ls ON ls.subject_id = s.id
       WHERE ls.level_id = ?
       ORDER BY s.name`
    )
    .all(req.params.levelId);
  res.json({ subjects: rows });
});

router.post('/link-level', requireRole('ADMIN'), (req, res) => {
  const { level_id, subject_id } = req.body || {};
  if (!level_id || !subject_id) return res.status(400).json({ error: 'Niveau et matière requis' });
  db.prepare(`INSERT OR IGNORE INTO level_subjects (level_id, subject_id) VALUES (?, ?)`).run(level_id, subject_id);
  res.json({ ok: true });
});

router.post('/unlink-level', requireRole('ADMIN'), (req, res) => {
  const { level_id, subject_id } = req.body || {};
  db.prepare(`DELETE FROM level_subjects WHERE level_id = ? AND subject_id = ?`).run(level_id, subject_id);
  res.json({ ok: true });
});

module.exports = router;
