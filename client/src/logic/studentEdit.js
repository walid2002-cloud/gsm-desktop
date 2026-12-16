/**
 * Logique métier partagée pour :
 * - Correction de niveau / filière (compatibilité des matières + impact tarifaire)
 * - Ajout de matière (« Ce mois-ci » vs « Le mois prochain »)
 * - Calcul d'expressions simples (« 1200+350 » -> 1550) pour Caisse et Charges
 */

export function roundMoney(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function nextMonthOf(ym) {
  const [y, m] = String(ym || new Date().toISOString().slice(0, 7))
    .slice(0, 7)
    .split('-')
    .map(Number);
  const d = new Date(y, m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthNameFr(ym) {
  const [y, m] = String(ym || '').slice(0, 7).split('-').map(Number);
  if (!y || !m) return String(ym || '');
  const d = new Date(y, m - 1, 1);
  const label = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Calcule l'impact d'un changement de niveau / filière sur les matières existantes.
 */
export function computeLevelChangeImpact({
  currentSubjectIds = [],
  newLevelSubjects = [],
  currentPrice = 0,
  suggestedNewPrice = null,
}) {
  const allowedIds = new Set(newLevelSubjects.map((s) => Number(s.id)));
  const compatibleIds = currentSubjectIds.map(Number).filter((id) => allowedIds.has(id));
  const incompatibleIds = currentSubjectIds.map(Number).filter((id) => !allowedIds.has(id));
  const newPrice = suggestedNewPrice != null ? roundMoney(suggestedNewPrice) : roundMoney(currentPrice);
  const priceDelta = roundMoney(newPrice - roundMoney(currentPrice));

  return {
    compatibleIds,
    incompatibleIds,
    hasIncompatibility: incompatibleIds.length > 0,
    priceChanged: Math.abs(priceDelta) > 0.01,
    currentPrice: roundMoney(currentPrice),
    newPrice,
    priceDelta,
    requiresConfirmation: incompatibleIds.length > 0 || Math.abs(priceDelta) > 0.01,
  };
}

/**
 * Calcule le résumé de l'ajout d'une matière pour « Ce mois-ci » ou « Le mois prochain ».
 * Ex. Excellence Boukhari : déjà payé 500 DH, nouveau total 700 DH -> collectNowAmount = 200 DH.
 */
export function computeSubjectAdditionSummary({
  currentMonth,
  effectiveMode = 'this_month',
  currentTotal = 0,
  alreadyPaidForCourses = 0,
  newTotal = 0,
}) {
  const m = String(currentMonth || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const nextM = nextMonthOf(m);
  const curTotal = roundMoney(currentTotal);
  const paid = roundMoney(alreadyPaidForCourses);
  const targetTotal = roundMoney(newTotal);

  if (effectiveMode === 'next_month') {
    return {
      effectiveMode: 'next_month',
      effectiveMonth: nextM,
      effectiveMonthLabel: formatMonthNameFr(nextM),
      currentMonthUntouched: true,
      newTotalDue: targetTotal,
      alreadyPaid: paid,
      remainingToPay: targetTotal,
      collectNowAmount: 0,
      canCollectNow: false,
    };
  }

  const remaining = roundMoney(Math.max(targetTotal - paid, 0));
  const statusIfCollected = remaining <= 0.01 ? 'paye' : 'paye';
  const statusIfUnpaid = remaining <= 0.01 ? 'paye' : paid > 0 ? 'partiel' : 'non_paye';

  return {
    effectiveMode: 'this_month',
    effectiveMonth: m,
    effectiveMonthLabel: formatMonthNameFr(m),
    currentMonthUntouched: false,
    previousTotal: curTotal,
    newTotalDue: targetTotal,
    alreadyPaid: paid,
    remainingToPay: remaining,
    collectNowAmount: remaining,
    canCollectNow: remaining > 0.01,
    collectButtonLabel: remaining > 0.01 ? `Encaisser ${Math.round(remaining)} DH` : null,
    statusAfterCollect: statusIfCollected,
    statusWithoutCollect: statusIfUnpaid,
  };
}

/**
 * Parse une somme simple saisie au clavier : « 1200+350 » -> 1550, « 25+30+20 » -> 75.
 */
export function parseAmountExpression(input) {
  const raw = String(input ?? '').replace(/,/g, '.').replace(/\s+/g, '');
  if (!raw) return 0;
  if (!/^[0-9.+]+$/.test(raw)) return Number.NaN;
  const parts = raw.split('+').filter(Boolean);
  if (!parts.length) return 0;
  let sum = 0;
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isFinite(n) || n < 0) return Number.NaN;
    sum += n;
  }
  return roundMoney(sum);
}

/** « Décembre 2026 + Janvier 2027 » à partir de l'aperçu de facturation. */
export function coveredMonthsLabel(preview) {
  const list = preview?.coveredMonths || (preview?.coveredMonth ? [preview.coveredMonth] : []);
  return list.map((m) => formatMonthNameFr(m)).join(' + ') || '—';
}
