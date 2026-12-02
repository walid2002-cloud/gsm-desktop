const express = require('express');
const fs = require('fs');
const path = require('path');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { db, dbPath, engine } = require('../db/database');

const router = express.Router();
router.use(authMiddleware, requireRole('ADMIN'));

router.get('/db-path', (_req, res) => {
  res.json({ dbPath, userDataDir: path.dirname(dbPath) });
});

router.get('/backup', (_req, res) => {
  if (engine === 'postgres') {
    return res.status(400).json({
      error:
        'La sauvegarde fichier SQLite n’est disponible qu’en mode local. En production, utilisez pg_dump sur PostgreSQL.',
      engine,
    });
  }
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    /* continue with current file */
  }
  const name = `gsm-backup-${new Date().toISOString().slice(0, 10)}.sqlite`;
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  fs.createReadStream(dbPath).pipe(res);
});

router.post('/restore', express.raw({ type: () => true, limit: '80mb' }), (req, res) => {
  if (engine === 'postgres') {
    return res.status(400).json({
      error: 'La restauration d’un fichier SQLite n’est pas disponible en PostgreSQL.',
      engine,
    });
  }
  const buf = req.body;
  if (!buf || !buf.length) {
    return res.status(400).json({ error: 'Fichier vide.' });
  }
  const header = buf.subarray(0, 16).toString('utf8');
  if (!header.startsWith('SQLite format 3')) {
    return res.status(400).json({ error: 'Ce fichier n’est pas une base SQLite.' });
  }
  const tmp = `${dbPath}.incoming`;
  try {
    fs.writeFileSync(tmp, buf);
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      /* ignore */
    }
    try {
      db.close();
    } catch {
      /* ignore */
    }
    fs.copyFileSync(tmp, dbPath);
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    res.json({ ok: true, restartRequired: true });
    setTimeout(() => process.exit(0), 400);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    res.status(500).json({ error: e.message || 'Échec de la restauration' });
  }
});

module.exports = router;
