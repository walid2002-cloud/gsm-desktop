import { roundMoney } from './money.js';

/** Dernier jour de retard toléré avant que la désactivation soit proposée. */
export const LATE_DEACTIVATION_DAYS = 7;

/** Un élève est à réclamer au-delà de ce nombre de jours (7 non, 8 oui). */
export const CALL_LIST_AFTER_DAYS = 7;

const FULL_MONTH_LAST_DAY = 15;
const HALF_MONTH_LAST_DAY = 20;

function parseDate(dateStr) {
  const d = new Date(String(dateStr).slice(0, 10) + 'T12:00:00');
  if (Number.isNaN(d.getTime())) throw new Error(`Date invalide : ${dateStr}`);
  return d;
}

function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysInMonth(dateStr) {
  const d = parseDate(dateStr);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

export function firstOfMonth(dateStr) {
  const d = parseDate(dateStr);
  return formatDate(new Date(d.getFullYear(), d.getMonth(), 1));
}

function firstOfMonthOffset(dateStr, n) {
  const d = parseDate(dateStr);
  return formatDate(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

export function firstOfNextMonth(dateStr) {
  return firstOfMonthOffset(dateStr, 1);
}

export function normalizeDueDate(dateStr) {
  if (!dateStr) return null;
  return firstOfMonth(dateStr);
}

function monthOf(dateStr) {
  return String(dateStr).slice(0, 7);
}

function ruleLabel(rule) {
  const labels = {
    cas1_full_month: 'Inscription du 1 au 15 — mois complet (100 %)',
    cas2_half_month: 'Inscription du 16 au 20 — demi-mois (50 %)',
    cas3_next_month: 'Inscription du 21 à la fin du mois — rien à payer, début le mois suivant',
    override: 'Montant corrigé par l’administrateur',
  };
  return labels[rule] || rule;
}

export function computeFirstPayment(enrollmentDateStr, monthlyPrice, overrideAmount) {
  const monthly = roundMoney(monthlyPrice);
  const d = parseDate(enrollmentDateStr);
  const day = d.getDate();
  const enrollment = formatDate(d);

  let rule;
  let amount;
  let coveredMonth;

  if (overrideAmount != null && overrideAmount !== '') {
    rule = 'override';
    amount = roundMoney(Number(overrideAmount));
    coveredMonth = monthOf(enrollment);
  } else if (day <= FULL_MONTH_LAST_DAY) {
    rule = 'cas1_full_month';
    amount = monthly;
    coveredMonth = monthOf(enrollment);
  } else if (day <= HALF_MONTH_LAST_DAY) {
    rule = 'cas2_half_month';
    amount = roundMoney(monthly / 2);
    coveredMonth = monthOf(enrollment);
  } else {
    rule = 'cas3_next_month';
    amount = 0;
    coveredMonth = monthOf(firstOfNextMonth(enrollment));
  }

  return {
    rule,
    ruleLabel: ruleLabel(rule),
    monthlyPrice: monthly,
    amountDueToday: amount,
    nextDueDate: firstOfNextMonth(enrollment),
    coveredMonth,
    enrollmentDate: enrollment,
    daysInMonth: daysInMonth(enrollment),
  };
}

export function isFirstBillingPeriod(sub) {
  if (!sub || !sub.start_date || !sub.due_date) return false;
  const start = String(sub.start_date).slice(0, 10);
  const periodRaw = String(sub.billing_period_start || sub.start_date);
  // DB GSM : billing_period_start est souvent YYYY-MM (pas une date complète).
  if (periodRaw.length === 7) {
    if (periodRaw !== start.slice(0, 7)) return false;
  } else if (periodRaw.slice(0, 10) !== start) {
    return false;
  }
  return String(sub.due_date).slice(0, 10) === firstOfNextMonth(start);
}

export function expectedForCurrentPeriod(sub) {
  const monthly = roundMoney(sub?.total_price || 0);
  if (!isFirstBillingPeriod(sub)) return monthly;

  switch (sub.billing_rule) {
    case 'cas2_half_month':
      return roundMoney(monthly / 2);
    case 'cas3_next_month':
      return 0;
    case 'override': {
      const o = sub.first_payment_override;
      return o == null || o === '' ? monthly : roundMoney(Number(o));
    }
    default:
      return monthly;
  }
}

export function expectedForViewedMonth(sub, monthStr) {
  const monthly = roundMoney(sub?.total_price || 0);
  const start = sub?.start_date || sub?.enrollment_date;
  if (!start) return monthly;
  const startMonth = monthOf(start);
  const viewMonth = String(monthStr || '').slice(0, 7);
  if (!viewMonth) return expectedForCurrentPeriod(sub);
  if (viewMonth < startMonth) return 0;
  if (viewMonth === startMonth) {
    return expectedForCurrentPeriod({
      ...sub,
      start_date: start,
      billing_period_start: start,
      due_date: firstOfNextMonth(start),
    });
  }
  return monthly;
}

export function monthBounds(monthStr) {
  const m = (monthStr || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  const lastDay = new Date(y, mo, 0).getDate();
  return {
    month: m,
    monthStart: `${m}-01`,
    monthEnd: `${m}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

export function daysLate(dueDateStr, today = todayStr()) {
  if (!dueDateStr) return 0;
  const due = parseDate(dueDateStr);
  const now = parseDate(today);
  const diff = Math.floor((now - due) / 86400000);
  return diff > 0 ? diff : 0;
}

export function isCallListEligible(dueDateStr, today = todayStr()) {
  return daysLate(dueDateStr, today) > CALL_LIST_AFTER_DAYS;
}

export function isMoreThanOneMonthLate(dueDateStr, today = todayStr()) {
  if (!dueDateStr) return false;
  const threshold = firstOfMonthOffset(dueDateStr, 1);
  return String(today).slice(0, 10) > threshold;
}