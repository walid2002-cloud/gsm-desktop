const jwt = require('jsonwebtoken');
const config = require('../config');
const { db } = require('../db/database');

function isPasswordChangeAllowedPath(req) {
  const url = String(req.originalUrl || req.url || '').split('?')[0];
  return /\/api\/auth\/(me|change-password)$/.test(url);
}

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    role: row.role,
    status: row.status,
    must_change_password: Number(row.must_change_password) === 1,
  };
}

function authMiddleware(req, res, next) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Non authentifié' });
  }
  const token = h.slice(7);
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    const row = db
      .prepare(
        `SELECT id, name, username, role, status, must_change_password FROM users WHERE id = ?`
      )
      .get(payload.id);
    if (!row || row.status !== 'active') {
      return res.status(401).json({ error: 'Session invalide ou expirée' });
    }
    req.user = publicUser(row);
    if (req.user.must_change_password && !isPasswordChangeAllowedPath(req)) {
      return res.status(403).json({
        error: 'Vous devez changer votre mot de passe avant de continuer.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    }
    next();
  } catch {
    return res.status(401).json({ error: 'Session invalide ou expirée' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Accès refusé pour ce rôle' });
    }
    next();
  };
}

module.exports = { authMiddleware, requireRole, publicUser };
