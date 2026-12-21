/**
 * Logique métier partagée pour :
 * - Correction de niveau / filière (compatibilité des matières + impact tarifaire)
 * - Ajout de matière (« Ce mois-ci » vs « Le mois prochain »)
 * - Calcul d'expressions simples (« 1200+350 » -> 1550) pour Caisse et Charges
 */

import { planSubjectSetChange } from './subjectChangePlan.js';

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
 * Résumé d'un ajout ou d'un retrait.
 * Le mois prochain ne change rien maintenant.
 * Ce mois-ci proratise uniquement la hausse de tarif (1–14 plein, 15–25 moitié, 26–fin : le supplément couvre aussi le mois suivant).
 */
export function computeSubjectAdditionSummary({
  currentMonth,
  effectiveMode = 'this_month',
  currentTotal = 0,
  alreadyPaidForCourses = 0,
  newTotal = 0,
  today,
  startDate,
  currentMonthExpected = null,
}) {
  const m = String(currentMonth || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const paid = roundMoney(alreadyPaidForCourses);
  const plan = planSubjectSetChange({
    currentPrice: currentTotal,
    nextPrice: newTotal,
    mode: effectiveMode,
    today: today || new Date().toISOString().slice(0, 10),
    currentMonth: m,
    startDate: startDate || `${m}-01`,
    currentMonthExpected,
  });
  const remaining = plan.collectNowAmount;
  return {
    effectiveMode: plan.schedule ? 'next_month' : 'this_month',
    effectiveMonth: plan.effectiveMonth,
    effectiveMonthLabel: formatMonthNameFr(plan.effectiveMonth),
    currentMonthUntouched: plan.schedule,
    previousTotal: plan.currentPrice,
    newTotalDue: plan.nextPrice,
    monthExpected: plan.monthExpected,
    alreadyPaid: paid,
    remainingToPay: remaining,
    collectNowAmount: remaining,
    canCollectNow: remaining > 0.01,
    collectButtonLabel: remaining > 0.01 ? `Encaisser ${Math.round(remaining)} DH` : null,
    deferredByRule: plan.deferredByRule,
    rule: plan.rule,
    ruleLabel: plan.ruleLabel,
    statusAfterCollect: remaining <= 0.01 ? 'paye' : 'paye',
    statusWithoutCollect: remaining <= 0.01 ? 'paye' : paid > 0 ? 'partiel' : 'non_paye',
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
