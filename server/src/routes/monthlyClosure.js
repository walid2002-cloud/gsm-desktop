const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const {
  buildMonthSummary,
  closeMonth,
  getMonthState,
  listMonths,
  normalizeMonth,
  reopenMonth,
} = require('../services/monthlyClosure');

const router = express.Router();
router.use(authMiddleware, requireRole('ADMIN'));

/** Liste des mois avec leur statut (ouvert / clôturé / réouvert). */
router.get('/months', (_req, res) => {
  res.json({ months: listMonths() });
});

/** État complet d'un mois : KPI figés ou en direct + historique des clôtures. */
router.get('/:month', (req, res) => {
  const month = normalizeMonth(req.params.month);
  if (!month) return res.status(400).json({ error: 'Mois invalide (format attendu : AAAA-MM)' });
  try {
    res.json(getMonthState(month));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/** KPI en direct sans tenir compte du figeage (comparaison avant réouverture). */
router.get('/:month/live', (req, res) => {
  const month = normalizeMonth(req.params.month);
  if (!month) return res.status(400).json({ error: 'Mois invalide (format attendu : AAAA-MM)' });
  res.json({ summary: buildMonthSummary(month) });
});

router.post('/:month/close', (req, res) => {
  const month = normalizeMonth(req.params.month);
  if (!month) return res.status(400).json({ error: 'Mois invalide (format attendu : AAAA-MM)' });
  try {
    const state = closeMonth(month, req.user.id);
    logActivity(req.user.id, 'month_closed', {
      month,
      collected_total: state.summary.collected_total,
      remaining_total: state.summary.remaining_total,
      school_share_total: state.summary.school_share_total,
    });
    res.json(state);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.post('/:month/reopen', (req, res) => {
  const month = normalizeMonth(req.params.month);
  if (!month) return res.status(400).json({ error: 'Mois invalide (format attendu : AAAA-MM)' });
  try {
    const state = reopenMonth(month, req.user.id, req.body?.reason);
    logActivity(req.user.id, 'month_reopened', { month, reason: String(req.body?.reason || '').trim() });
    res.json(state);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

module.exports = router;
