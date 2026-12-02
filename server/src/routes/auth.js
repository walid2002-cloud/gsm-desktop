const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../db/database');
const config = require('../config');
const { logActivity } = require('../utils/activity');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Identifiants requis' });
  }
  const user = db
    .prepare(`SELECT * FROM users WHERE lower(trim(username)) = lower(trim(?)) AND status = 'active'`)
    .get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }
  const token = jwt.sign(
    { id: user.id, role: user.role, name: user.name, username: user.username },
    config.jwtSecret,
    { expiresIn: config.tokenExpiresIn }
  );
  logActivity(user.id, 'login', { username: user.username });
  res.json({
    token,
    user: { id: user.id, name: user.name, username: user.username, role: user.role },
  });
});

router.get('/me', authMiddleware, (req, res) => {
  const user = db.prepare(`SELECT id, name, username, role, status FROM users WHERE id = ?`).get(req.user.id);
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });
  res.json({ user });
});

module.exports = router;
