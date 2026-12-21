import { roundMoney } from './money.js';

/** Dernier jour de retard toléré avant que la désactivation soit proposée. */
export const LATE_DEACTIVATION_DAYS = 7;

/** Un élève est à réclamer au-delà de ce nombre de jours (7 non, 8 oui). */
export const CALL_LIST_AFTER_DAYS = 7;

// Règles v4 (identiques à gsm_billing_rule côté base) :
//   1 → 14 : 100 %   ·   15 → 25 : 50 %   ·   26 → fin : 1 mois = fin du mois + mois suivant
export const FULL_MONTH_LAST_DAY = 14;
export const HALF_MONTH_LAST_DAY = 25;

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
    r1_full_month: 'Du 1er au 14 : mois complet (100 %)',
    r2_half_month: 'Du 15 au 25 : demi-mois (50 %)',
    r3_two_months: 'Du 26 à la fin du mois : 1 mois payé = fin du mois + mois suivant',
    cas1_full_month: 'Inscription du 1 au 15 — mois complet (100 %)',
    cas2_half_month: 'Inscription du 16 au 20 — demi-mois (50 %)',
    cas3_next_month: 'Inscription du 21 à la fin du mois — rien à payer, début le mois suivant',
    override: 'Montant corrigé par l’administrateur',
  };
  return labels[rule] || rule;
}

/** Règle applicable à une date (ajout de matière ou inscription). */
export function billingRuleFor(dateStr) {
  const d = parseDate(dateStr);
  const day = d.getDate();
  const iso = formatDate(d);
  const m = monthOf(iso);
  if (day <= FULL_MONTH_LAST_DAY) {
    return { rule: 'r1_full_month', factor: 1, label: ruleLabel('r1_full_month'), coveredMonths: [m], nextDueDate: firstOfNextMonth(iso) };
  }
  if (day <= HALF_MONTH_LAST_DAY) {
    return { rule: 'r2_half_month', factor: 0.5, label: ruleLabel('r2_half_month'), coveredMonths: [m], nextDueDate: firstOfNextMonth(iso) };
  }
  return {
    rule: 'r3_two_months',
    factor: 1,
    label: ruleLabel('r3_two_months'),
    coveredMonths: [m, monthOf(firstOfNextMonth(iso))],
    nextDueDate: firstOfMonthOffset(iso, 2),
  };
}

export function computeFirstPayment(enrollmentDateStr, monthlyPrice, overrideAmount) {
  const monthly = roundMoney(monthlyPrice);
  const enrollment = formatDate(parseDate(enrollmentDateStr));
  const r = billingRuleFor(enrollment);
  let rule = r.rule;
  let amount = roundMoney(monthly * r.factor);
  if (overrideAmount != null && overrideAmount !== '') {
    rule = 'override';
    amount = roundMoney(Number(overrideAmount));
  }
  return {
    rule,
    ruleLabel: ruleLabel(rule),
    monthlyPrice: monthly,
    amountDueToday: amount,
    nextDueDate: r.nextDueDate,
    coveredMonth: r.coveredMonths[0],
    coveredMonths: r.coveredMonths,
    enrollmentDate: enrollment,
    daysInMonth: daysInMonth(enrollment),
  };
}

/** Montant attendu explicitement pour un mois (colonne month_expected), sinon null. */
export function explicitMonthExpected(sub, monthStr) {
  let map = sub?.month_expected;
  if (typeof map === 'string') {
    try { map = JSON.parse(map); } catch { map = null; }
  }
  const m = String(monthStr || '').slice(0, 7);
  if (!map || !m || !(m in map)) return null;
  const v = Number(map[m]);
  return Number.isFinite(v) ? roundMoney(v) : null;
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
  const dueMonth = sub?.due_date ? String(sub.due_date).slice(0, 7) : null;
  const explicit = dueMonth ? explicitMonthExpected(sub, dueMonth) : null;
  if (explicit != null) return explicit;
  // Premier mois explicite (règles v4) : due_date peut déjà être dans 2 mois
  const startExplicit = sub?.start_date ? explicitMonthExpected(sub, monthOf(sub.start_date)) : null;
  if (startExplicit != null && isFirstBillingPeriod(sub)) return startExplicit;
  if (!isFirstBillingPeriod(sub)) return monthly;

  switch (sub.billing_rule) {
    case 'r2_half_month':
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

/** Tarif figé d'un mois passé : `[tarif:YYYY-MM=150]`. Les mois suivants utilisent le tarif courant. */
export function priceTagForMonth(notes, monthStr) {
  const month = String(monthStr || '').slice(0, 7);
  if (!month) return null;
  const re = new RegExp(`\\[tarif:${month}=([0-9]+(?:\\.[0-9]+)?)\\]`);
  const match = String(notes || '').match(re);
  return match ? roundMoney(match[1]) : null;
}

export function hasEarlierFrozenPrice(notes, monthStr) {
  const month = String(monthStr || '').slice(0, 7);
  if (!month) return false;
  const re = /\[tarif:(\d{4}-\d{2})=/g;
  const text = String(notes || '');
  let match;
  while ((match = re.exec(text))) {
    if (match[1] < month) return true;
  }
  return false;
}

export function withFrozenMonthPrice(notes, monthStr, price) {
  const month = String(monthStr || '').slice(0, 7);
  if (!month || priceTagForMonth(notes, month) != null) return notes || '';
  const tag = `[tarif:${month}=${roundMoney(price)}]`;
  const base = String(notes || '').trim();
  return base ? `${base} ${tag}` : tag;
}

export function monthsBefore(startMonth, endMonth) {
  const out = [];
  let cursor = String(startMonth || '').slice(0, 7);
  const end = String(endMonth || '').slice(0, 7);
  if (!cursor || !end) return out;
  while (cursor < end && out.length < 36) {
    out.push(cursor);
    cursor = firstOfMonthOffset(`${cursor}-01`, 1).slice(0, 7);
  }
  return out;
}

export function expectedForViewedMonth(sub, monthStr) {
  const viewMonth = String(monthStr || '').slice(0, 7);
  const frozen = priceTagForMonth(sub?.notes, viewMonth);
  if (frozen != null) return frozen;
  const monthly = roundMoney(sub?.total_price || 0);
  const explicit = explicitMonthExpected(sub, monthStr);
  if (explicit != null) return explicit;
  const start = sub?.start_date || sub?.enrollment_date;
  if (!start) return monthly;
  const startMonth = monthOf(start);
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