const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../db/database');
const config = require('../config');
const { logActivity } = require('../utils/activity');
const { authMiddleware, publicUser } = require('../middleware/auth');

const router = express.Router();

function signUser(user) {
  return jwt.sign(
    { id: user.id, role: user.role, name: user.name, username: user.username },
    config.jwtSecret,
    { expiresIn: config.tokenExpiresIn }
  );
}

function validateNewPassword(password) {
  const value = String(password || '');
  if (value.length < 8) {
    return 'Le nouveau mot de passe doit contenir au moins 8 caractères.';
  }
  return null;
}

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
  const safe = publicUser(user);
  const token = signUser(safe);
  logActivity(user.id, 'login', { username: user.username });
  res.json({ token, user: safe });
});

router.get('/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

router.post('/change-password', authMiddleware, (req, res) => {
  const { current_password, new_password } = req.body || {};
  if (!current_password || !new_password) {
    return res.status(400).json({ error: 'Mot de passe actuel et nouveau mot de passe requis.' });
  }
  const invalid = validateNewPassword(new_password);
  if (invalid) return res.status(400).json({ error: invalid });
  if (current_password === new_password) {
    return res.status(400).json({ error: 'Le nouveau mot de passe doit être différent de l’actuel.' });
  }
  const row = db.prepare(`SELECT * FROM users WHERE id = ? AND status = 'active'`).get(req.user.id);
  if (!row || !bcrypt.compareSync(current_password, row.password_hash)) {
    return res.status(400).json({ error: 'Mot de passe actuel incorrect.' });
  }
  const hash = bcrypt.hashSync(new_password, 10);
  db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).run(hash, row.id);
  const updated = db
    .prepare(`SELECT id, name, username, role, status, must_change_password FROM users WHERE id = ?`)
    .get(row.id);
  logActivity(row.id, 'password_changed', { username: row.username });
  res.json({ ok: true, user: publicUser(updated), token: signUser(publicUser(updated)) });
});

module.exports = router;
