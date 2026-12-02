const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { listDebts, getStudentDebt } = require('../services/debts');

const router = express.Router();
router.use(authMiddleware);

/** Dettes détaillées mois par mois — accessible ADMIN et SECRETAIRE (relances). */
router.get('/', (req, res) => {
  const scope = req.query.scope === 'all' ? 'all' : 'past';
  const includeArchived = req.query.include_archived === '1';
  res.json(listDebts({ scope, includeArchived, search: req.query.q || '' }));
});

router.get('/student/:id', (req, res) => {
  res.json(getStudentDebt(Number(req.params.id)));
});

module.exports = router;
