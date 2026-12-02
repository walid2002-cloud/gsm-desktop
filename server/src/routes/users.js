const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');

const router = express.Router();
router.use(authMiddleware, requireRole('ADMIN'));

router.get('/', (req, res) => {
  const users = db
    .prepare(
      `SELECT id, name, username, role, status, must_change_password, created_at FROM users ORDER BY role, name`
    )
    .all()
    .map((u) => ({ ...u, must_change_password: Number(u.must_change_password) === 1 }));
  res.json({ users });
});

router.post('/', (req, res) => {
  const { name, username, password, role } = req.body || {};
  if (!name || !username || !password || !role) {
    return res.status(400).json({ error: 'Champs requis' });
  }
  if (role !== 'SECRETAIRE') {
    return res.status(400).json({ error: 'Seuls les comptes secrétaire peuvent être créés ici' });
  }
  const hash = bcrypt.hashSync(password, 10);
  try {
    const r = db
      .prepare(
        `INSERT INTO users (name, username, password_hash, role, status, must_change_password) VALUES (?,?,?,?, 'active', 1)`
      )
      .run(name.trim(), username.trim(), hash, role);
    logActivity(req.user.id, 'user_created', { id: r.lastInsertRowid, username });
    res.status(201).json({ id: r.lastInsertRowid });
  } catch (e) {
    return res.status(400).json({ error: 'Nom d’utilisateur déjà utilisé' });
  }
});

router.patch('/:id', (req, res) => {
  const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Utilisateur introuvable' });
  const { name, status, password } = req.body || {};
  if (password) {
    const hash = bcrypt.hashSync(password, 10);
    db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?`).run(
      hash,
      req.params.id
    );
  }
  if (name) db.prepare(`UPDATE users SET name = ? WHERE id = ?`).run(name.trim(), req.params.id);
  if (status && u.role === 'SECRETAIRE') {
    db.prepare(`UPDATE users SET status = ? WHERE id = ?`).run(status, req.params.id);
  }
  logActivity(req.user.id, 'user_updated', { id: Number(req.params.id) });
  res.json({ ok: true });
});

module.exports = router;
