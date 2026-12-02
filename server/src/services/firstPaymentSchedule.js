/**
 * Conservé pour compatibilité : la logique d'échéancier vit désormais dans
 * `paymentScheduleService.js`, source unique de vérité.
 */
const {
  computeFirstPayment,
  ruleLabel,
  formatDate,
  firstOfMonthOffset,
} = require('./paymentScheduleService');

/** Échéance située `n` mois après `dateStr`, ramenée au 1er du mois. */
const addMonthsToDateStr = firstOfMonthOffset;

module.exports = { computeFirstPayment, addMonthsToDateStr, formatDate, ruleLabel };
