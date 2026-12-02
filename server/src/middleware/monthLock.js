const { assertMonthEditable } = require('../services/monthlyClosure');

/**
 * Refuse une écriture datée dans un mois clôturé.
 * Répond 423 (Locked) et retourne false ; renvoie true si l'écriture est permise.
 *
 * @param {import('express').Response} res
 * @param {...string} dates dates ISO ou mois concernés par l'écriture
 */
function ensureMonthEditable(res, ...dates) {
  try {
    for (const d of dates) if (d) assertMonthEditable(d);
    return true;
  } catch (e) {
    res.status(e.statusCode || 423).json({ error: e.message, code: e.code || 'MONTH_LOCKED', month: e.month });
    return false;
  }
}

module.exports = { ensureMonthEditable };
