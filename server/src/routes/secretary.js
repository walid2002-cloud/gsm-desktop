const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/auth');
const {
  getStudentsOverview,
  getSecretaryLevelDetail,
  getSecretaryPaymentsOverview,
} = require('../services/secretaryOverview');

const router = express.Router();
router.use(authMiddleware, requireRole('SECRETAIRE', 'ADMIN'));

router.get('/students-overview', (req, res) => {
  const { db } = require('../db/database');
  res.json(getStudentsOverview(db));
});

router.get('/levels/:levelId', (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const data = getSecretaryLevelDetail(Number(req.params.levelId), month);
  if (!data) return res.status(404).json({ error: 'Classe introuvable' });
  res.json(data);
});

router.get('/payments-overview', (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  res.json(getSecretaryPaymentsOverview(month));
});

router.get('/call-list', (req, res) => {
  const { getCallListStudents } = require('../services/callList');
  res.json(getCallListStudents());
});

router.get('/call-list/:studentId/history', (req, res) => {
  const { getCallHistory } = require('../services/callList');
  res.json({ logs: getCallHistory(Number(req.params.studentId)) });
});

router.post('/call-list', requireRole('SECRETAIRE', 'ADMIN'), (req, res) => {
  const { recordCallLog } = require('../services/callList');
  const { student_id, subscription_id, due_date, status, call_date, note } = req.body || {};
  if (!student_id || !status) return res.status(400).json({ error: 'Élève et statut requis' });
  try {
    const log = recordCallLog({
      studentId: Number(student_id),
      subscriptionId: subscription_id ? Number(subscription_id) : null,
      dueDate: due_date || null,
      status,
      callDate: call_date || null,
      note,
      userId: req.user.id,
    });
    res.json({ ok: true, log });
  } catch (e) {
    res.status(e.code === 'NOT_FOUND' ? 404 : 400).json({ error: e.message });
  }
});

module.exports = router;
