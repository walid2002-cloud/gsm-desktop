const express = require('express');
const fs = require('fs');
const path = require('path');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { db, dbPath, engine } = require('../db/database');
const { exportDatabase } = require('../db/jsonBackup');

const router = express.Router();
router.use(authMiddleware, requireRole('ADMIN'));

router.get('/db-path', (_req, res) => {
  res.json({ dbPath, userDataDir: path.dirname(dbPath) });
});

router.get('/backup', (_req, res) => {
  if (engine === 'postgres') {
    try {
      const dump = exportDatabase(db);
      const stamp = dump.exported_at.slice(0, 16).replace(/[:T]/g, '-');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="gsm-backup-${stamp}.json"`);
      return res.send(JSON.stringify(dump));
    } catch (e) {
      return res.status(500).json({ error: e.message || 'Échec de l’export' });
    }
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
      error:
        'En ligne, la restauration se fait depuis un ordinateur avec scripts/restore-pg-from-json.cjs (voir README, section Sauvegardes).',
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
