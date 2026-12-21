import { roundMoney } from './money.js';
import { billingRuleFor, firstOfNextMonth, monthsBefore } from './paymentSchedule.js';

function monthOf(dateStr) {
  return String(dateStr || '').slice(0, 7);
}

function nextMonth(ym) {
  return firstOfNextMonth(`${monthOf(ym)}-01`).slice(0, 7);
}

/**
 * Changement de matières selon les règles v4 déjà en production :
 * 1–14 : 100 % du supplément, 15–25 : 50 %, 26–fin : 100 % qui couvre aussi le mois suivant.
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
  if (schedule) {
    monthExpected = baseExpected;
  } else if (increase > 0.009) {
    collectNowAmount = roundMoney(increase * rule.factor);
    monthExpected = roundMoney(baseExpected + collectNowAmount);
    if (rule.rule === 'r3_two_months') nextMonthExpected = current;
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
    deferredByRule: false,
    effectiveMonth,
    currentPrice: current,
    nextPrice: next,
    collectNowAmount,
    monthExpected,
    nextMonthExpected,
    freeze,
    rule: rule.rule,
    ruleLabel: rule.label,
    coveredMonths: schedule ? [] : rule.coveredMonths,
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
