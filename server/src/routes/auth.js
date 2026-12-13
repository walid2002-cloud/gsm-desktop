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

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const loginFailures = new Map();

function loginThrottleKey(req, username) {
  return `${req.ip}|${String(username).trim().toLowerCase()}`;
}

function recentFailures(key) {
  const entry = loginFailures.get(key);
  if (!entry || Date.now() - entry.first > LOGIN_WINDOW_MS) {
    loginFailures.delete(key);
    return 0;
  }
  return entry.count;
}

function recordFailure(key) {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry || now - entry.first > LOGIN_WINDOW_MS) loginFailures.set(key, { first: now, count: 1 });
  else entry.count += 1;
  if (loginFailures.size > 5000) {
    for (const [k, v] of loginFailures) if (now - v.first > LOGIN_WINDOW_MS) loginFailures.delete(k);
  }
}

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Identifiants requis' });
  }
  const throttleKey = loginThrottleKey(req, username);
  if (recentFailures(throttleKey) >= LOGIN_MAX_FAILURES) {
    return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans 15 minutes.' });
  }
  const user = db
    .prepare(`SELECT * FROM users WHERE lower(trim(username)) = lower(trim(?)) AND status = 'active'`)
    .get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    recordFailure(throttleKey);
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }
  loginFailures.delete(throttleKey);
  const safe = publicUser(user);
  const token = signUser(safe);
  logActivity(user.id, 'login', { username: user.username });
  res.json({ token, user: safe });
});

router.get('/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

/** Modifier son propre nom affiché (ex. bandeau « Bonjour, … »). */
router.patch('/me', authMiddleware, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name || name.length > 80) return res.status(400).json({ error: 'Nom invalide (1 à 80 caractères).' });
  db.prepare(`UPDATE users SET name = ? WHERE id = ?`).run(name, req.user.id);
  res.json({ user: { ...req.user, name } });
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
