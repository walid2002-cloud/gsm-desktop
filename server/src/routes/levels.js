const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { listActiveLevels } = require('../services/activeLevels');

const router = express.Router();
router.use(authMiddleware);

router.get('/', (req, res) => {
  const includeInactive = req.query.all === '1' && req.user?.role === 'ADMIN';
  const levels = includeInactive
    ? db.prepare(`SELECT * FROM levels ORDER BY cycle, id`).all()
    : listActiveLevels(db);
  res.json({ levels });
});

router.post('/', requireRole('ADMIN'), (req, res) => {
  const { cycle, name } = req.body || {};
  if (!cycle || !name) return res.status(400).json({ error: 'Cycle et nom requis' });
  const r = db.prepare(`INSERT INTO levels (cycle, name) VALUES (?, ?)`).run(cycle, name.trim());
  res.status(201).json({ id: r.lastInsertRowid });
});

module.exports = router;
