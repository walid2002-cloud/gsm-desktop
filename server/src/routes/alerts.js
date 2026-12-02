const express = require('express');
const { db } = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const {
  buildAlertsSnapshot,
  parseStatusFilter,
  ALERT_STATUS,
} = require('../services/alertService');

const router = express.Router();
router.use(authMiddleware);

function filterAlerts(snapshot, statusFilter) {
  const parsed = parseStatusFilter(statusFilter);
  if (!parsed) return snapshot.alerts;
  if (parsed === ALERT_STATUS.OVERDUE) return snapshot.lists.overdue;
  if (parsed === ALERT_STATUS.DUE_TODAY) return snapshot.lists.due_today;
  if (parsed === ALERT_STATUS.UPCOMING) return snapshot.lists.upcoming;
  return snapshot.alerts.filter((a) => a.status === parsed);
}

function handleAlerts(req, res, handler) {
  try {
    handler(req, res);
  } catch (e) {
    console.error('[alerts]', e);
    res.status(500).json({ error: e.message || 'Erreur serveur' });
  }
}

router.get('/summary', (req, res) => {
  handleAlerts(req, res, () => {
    const snapshot = buildAlertsSnapshot(db);
    res.json({
      today: snapshot.today,
      ...snapshot.summary,
      counts: snapshot.counts,
      consistency: snapshot.consistency,
    });
  });
});

router.get('/count', (req, res) => {
  handleAlerts(req, res, () => {
    const snapshot = buildAlertsSnapshot(db);
    res.json({ count: snapshot.summary.badge });
  });
});

router.get('/', (req, res) => {
  handleAlerts(req, res, () => {
    const snapshot = buildAlertsSnapshot(db);
    const status = req.query.status;
    const alerts = status ? filterAlerts(snapshot, status) : snapshot.alerts;

    res.json({
      today: snapshot.today,
      summary: snapshot.summary,
      counts: snapshot.counts,
      alerts,
      consistency: process.env.NODE_ENV !== 'production' ? snapshot.consistency : undefined,
    });
  });
});

module.exports = router;
