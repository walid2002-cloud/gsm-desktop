const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware);

router.get('/', (req, res) => {
  const rows = db.prepare(`SELECT key, value FROM settings ORDER BY key`).all();
  if (req.user.role === 'SECRETAIRE') {
    const pricing = rows.filter((r) => r.key.startsWith('pricing.'));
    return res.json({ settings: pricing });
  }
  res.json({ settings: rows });
});

router.put('/', requireRole('ADMIN'), (req, res) => {
  const { key, value } = req.body || {};
  if (!key) return res.status(400).json({ error: 'Clé requise' });
  db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
    key,
    String(value ?? '')
  );
  res.json({ ok: true });
});

module.exports = router;
