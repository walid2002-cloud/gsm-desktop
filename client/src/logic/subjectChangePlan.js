import { roundMoney } from './money.js';
import { billingRuleFor, firstOfNextMonth, monthsBefore } from './paymentSchedule.js';

function monthOf(dateStr) {
  return String(dateStr || '').slice(0, 7);
}

function nextMonth(ym) {
  return firstOfNextMonth(`${monthOf(ym)}-01`).slice(0, 7);
}

/**
 * Ajout de matière pour un élève déjà inscrit :
 * 1–14 : 100 % du supplément, 15–25 : 50 %,
 * 26–fin : rien ce mois-ci ; la matière est ajoutée tout de suite et payée à partir du mois suivant.
 * « Le mois prochain » ne change rien au mois en cours.
 */
export function planSubjectSetChange({
  currentPrice = 0,
  nextPrice = 0,
  mode = 'this_month',
  today,
  currentMonth,
  startDate,
  currentMonthExpected = null,
}) {
  const month = monthOf(currentMonth || today || new Date().toISOString().slice(0, 10));
  const asOf = monthOf(today) === month ? String(today).slice(0, 10) : `${month}-01`;
  const current = roundMoney(currentPrice);
  const next = roundMoney(nextPrice);
  const increase = roundMoney(Math.max(0, next - current));
  const rule = billingRuleFor(asOf);
  const schedule = mode === 'next_month';
  const effectiveMonth = schedule ? nextMonth(month) : month;
  const baseExpected = currentMonthExpected == null ? current : roundMoney(currentMonthExpected);

  let collectNowAmount = 0;
  let monthExpected = next;
  let nextMonthExpected = null;
  let deferredByRule = false;
  let ruleName = rule.rule;
  let ruleLabelText = rule.label;
  let covered = rule.coveredMonths;
  if (schedule) {
    monthExpected = baseExpected;
  } else if (increase > 0.009 && rule.rule === 'r3_two_months') {
    // Après le 25 : aucun supplément ce mois-ci, le nouveau tarif commence le mois suivant
    monthExpected = baseExpected;
    deferredByRule = true;
    ruleName = 'r3_next_month';
    ruleLabelText = 'Après le 25 : rien à payer ce mois-ci, la matière est payée à partir du mois suivant';
    covered = [];
  } else if (increase > 0.009) {
    collectNowAmount = roundMoney(increase * rule.factor);
    monthExpected = roundMoney(baseExpected + collectNowAmount);
  } else if (rule.rule === 'r3_two_months') {
    monthExpected = baseExpected;
  }

  const freeze = monthsBefore(monthOf(startDate), schedule ? effectiveMonth : month).map((m) => ({
    month: m,
    price: current,
  }));
  if (!schedule) {
    freeze.push({ month, price: monthExpected });
    if (nextMonthExpected != null) freeze.push({ month: nextMonth(month), price: nextMonthExpected });
  }

  return {
    schedule,
    deferredByRule,
    effectiveMonth,
    currentPrice: current,
    nextPrice: next,
    collectNowAmount,
    monthExpected,
    nextMonthExpected,
    freeze,
    rule: ruleName,
    ruleLabel: ruleLabelText,
    coveredMonths: schedule ? [] : covered,
  };
}

export function notesWithFreezes(notes, freeze = []) {
  return notes || '';
}

export function freezesBefore(startDate, effectiveMonth, price) {
  return monthsBefore(monthOf(startDate), monthOf(effectiveMonth)).map((month) => ({
    month,
    price: roundMoney(price),
  }));
}

export function mergeMonthExpected(current, freeze = []) {
  const map = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {};
  for (const row of freeze) {
    if (map[row.month] == null) map[row.month] = roundMoney(row.price);
  }
  return map;
}
