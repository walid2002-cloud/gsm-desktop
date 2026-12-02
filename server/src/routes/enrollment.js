const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { computeFirstPayment } = require('../services/firstPaymentSchedule');
const { db } = require('../db/database');

const router = express.Router();
router.use(authMiddleware);

router.get('/preview-payment', (req, res) => {
  const { enrollment_date, monthly_price, override_amount } = req.query;
  if (!enrollment_date || monthly_price == null) {
    return res.status(400).json({ error: 'Date d’inscription et prix mensuel requis' });
  }
  const isAdmin = req.user.role === 'ADMIN';
  const override = isAdmin && override_amount != null ? override_amount : null;
  const result = computeFirstPayment(enrollment_date, Number(monthly_price), override);
  res.json(result);
});

router.get('/pack-prices', (_req, res) => {
  const rows = db.prepare(`SELECT key, value FROM settings WHERE key LIKE 'pricing.pack%'`).all();
  const packs = {};
  for (const r of rows) packs[r.key.replace('pricing.', '')] = Number(r.value);
  res.json({ packs });
});

router.get('/suggest-pack', (req, res) => {
  const { level_id, subject_ids } = req.query;
  if (!level_id) return res.status(400).json({ error: 'level_id requis' });
  const ids = subject_ids ? String(subject_ids).split(',').map(Number).filter(Boolean) : [];
  const { findMatchingPack, getSuggestedPackPrice, getPackSubjectRates, validatePackTotals } = require('../services/packPricing');
  const pack = ids.length ? findMatchingPack(Number(level_id), ids) : null;
  const suggested_price = ids.length ? getSuggestedPackPrice(Number(level_id), ids) : null;
  let validation = null;
  if (pack) {
    const rates = getPackSubjectRates(pack.id);
    validation = validatePackTotals(pack.pack_price, rates);
  }
  if (req.user.role !== 'ADMIN') {
    return res.json({
      suggested_price,
      pack: pack
        ? { id: pack.id, name: pack.name, pack_price: pack.pack_price, pack_type: pack.pack_type }
        : null,
    });
  }
  res.json({ pack, suggested_price, validation });
});

module.exports = router;
