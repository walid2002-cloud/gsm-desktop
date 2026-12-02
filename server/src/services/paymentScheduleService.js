const { roundMoney } = require('./money');

/**
 * Échéancier GSM — source unique de vérité pour :
 *   1. le montant du premier mois, calculé d'après le jour d'inscription ;
 *   2. les échéances mensuelles, toujours fixées au 1er du mois ;
 *   3. le calcul du retard et le seuil de désactivation.
 *
 * Règle du premier paiement (indépendante de la longueur du mois) :
 *   • jour 1 → 15       : 100 % du prix mensuel, couvre le mois en cours
 *   • jour 16 → 20      :  50 % du prix mensuel, couvre le mois en cours
 *   • jour 21 → dernier :   0 %, l'abonnement démarre au 1er du mois suivant
 *
 * Dans les trois cas la prochaine échéance est le 1er du mois suivant :
 * la date à laquelle l'élève a payé la première fois n'influence plus
 * jamais ses échéances ultérieures.
 */

/** Dernier jour de retard toléré avant que la désactivation soit proposée. */
const LATE_DEACTIVATION_DAYS = 7;

/** Un élève entre dans « Élèves à appeler » au-delà de ce nombre de jours (15 non, 16 oui). */
const CALL_LIST_AFTER_DAYS = 15;

const FULL_MONTH_LAST_DAY = 15;
const HALF_MONTH_LAST_DAY = 20;

/** Ancre à midi : neutralise les décalages d'heure d'été sur les calculs de dates. */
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

/** Nombre de jours du mois contenant `dateStr` (gère 28, 29, 30 et 31). */
function daysInMonth(dateStr) {
  const d = parseDate(dateStr);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

/** 1er du mois de `dateStr`. */
function firstOfMonth(dateStr) {
  const d = parseDate(dateStr);
  return formatDate(new Date(d.getFullYear(), d.getMonth(), 1));
}

/** 1er du mois, décalé de `n` mois. C'est LA forme canonique d'une échéance GSM. */
function firstOfMonthOffset(dateStr, n) {
  const d = parseDate(dateStr);
  return formatDate(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

/** 1er du mois suivant `dateStr`. */
function firstOfNextMonth(dateStr) {
  return firstOfMonthOffset(dateStr, 1);
}

/**
 * Échéance normalisée : toute date est ramenée au 1er de son mois.
 * Garantit l'invariant « tous les élèves paient le 1er ».
 */
function normalizeDueDate(dateStr) {
  if (!dateStr) return null;
  return firstOfMonth(dateStr);
}

/** Mois `YYYY-MM` d'une date. */
function monthOf(dateStr) {
  return String(dateStr).slice(0, 7);
}

/**
 * Montant du premier mois et première échéance, selon le jour d'inscription.
 *
 * @param {string} enrollmentDateStr date d'inscription (`YYYY-MM-DD`)
 * @param {number} monthlyPrice      prix mensuel de l'abonnement
 * @param {number|string} [overrideAmount] montant imposé par l'ADMIN, qui court-circuite la règle
 */
function computeFirstPayment(enrollmentDateStr, monthlyPrice, overrideAmount) {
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
    // Inscription tardive : rien à régler pour le mois en cours.
    rule = 'cas3_next_month';
    amount = 0;
    coveredMonth = monthOf(firstOfNextMonth(enrollment));
  }

  return {
    rule,
    ruleLabel: ruleLabel(rule),
    monthlyPrice: monthly,
    amountDueToday: amount,
    // Invariant : la prochaine échéance est toujours le 1er du mois suivant.
    nextDueDate: firstOfNextMonth(enrollment),
    coveredMonth,
    enrollmentDate: enrollment,
    daysInMonth: daysInMonth(enrollment),
  };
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

/**
 * Un abonnement est dans sa toute première période tant qu'aucun paiement
 * complet ne l'a fait avancer : `billing_period_start` vaut encore la date
 * d'inscription et l'échéance est le 1er du mois suivant.
 */
function isFirstBillingPeriod(sub) {
  if (!sub || !sub.start_date || !sub.due_date) return false;
  const periodStart = (sub.billing_period_start || sub.start_date).slice(0, 10);
  if (periodStart !== sub.start_date.slice(0, 10)) return false;
  return sub.due_date.slice(0, 10) === firstOfNextMonth(sub.start_date);
}

/**
 * Montant réellement attendu pour la période de facturation en cours.
 *
 * Vaut le prix mensuel plein, sauf pour la toute première période où la règle
 * d'inscription s'applique : un élève inscrit le 18 doit 50 % et non 100 %,
 * un élève inscrit le 25 ne doit rien. Sans cela ils apparaîtraient
 * indûment en paiement partiel.
 */
function expectedForCurrentPeriod(sub) {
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

/**
 * Montant attendu pour un mois affiché (vue mensuelle / synthèse classe).
 * Applique la règle du premier mois uniquement au mois d'inscription.
 */
function expectedForViewedMonth(sub, monthStr) {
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

/** Bornes calendaires d'un mois YYYY-MM (évite le piège YYYY-MM-31). */
function monthBounds(monthStr) {
  const m = (monthStr || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  const lastDay = new Date(y, mo, 0).getDate();
  return {
    month: m,
    monthStart: `${m}-01`,
    monthEnd: `${m}-${String(lastDay).padStart(2, '0')}`,
  };
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

/** Jours de retard : 0 si l'échéance n'est pas encore dépassée. */
function daysLate(dueDateStr, today = todayStr()) {
  if (!dueDateStr) return 0;
  const due = parseDate(dueDateStr);
  const now = parseDate(today);
  const diff = Math.floor((now - due) / 86400000);
  return diff > 0 ? diff : 0;
}

/**
 * La désactivation pour impayé n'est proposée qu'après une semaine complète
 * de retard (échéance 1er → bouton disponible le 8).
 * Jamais automatique : cette fonction n'autorise que l'affichage de l'action.
 */
function canDeactivateForLateness(dueDateStr, today = todayStr()) {
  return daysLate(dueDateStr, today) >= LATE_DEACTIVATION_DAYS;
}

/** Jours restants avant que la désactivation devienne disponible. */
function daysUntilDeactivationAllowed(dueDateStr, today = todayStr()) {
  return Math.max(0, LATE_DEACTIVATION_DAYS - daysLate(dueDateStr, today));
}

/** Plus de 15 jours de retard : 15 jours exclus, 16 jours inclus. */
function isCallListEligible(dueDateStr, today = todayStr()) {
  return daysLate(dueDateStr, today) > CALL_LIST_AFTER_DAYS;
}

/**
 * Plus d'un mois de retard : aujourd'hui est strictement après l'échéance + 1 mois.
 * Échéance au 1er novembre, le 1er décembre = un mois pile (non) ; le 2 décembre = oui.
 */
function isMoreThanOneMonthLate(dueDateStr, today = todayStr()) {
  if (!dueDateStr) return false;
  const threshold = firstOfMonthOffset(dueDateStr, 1);
  return String(today).slice(0, 10) > threshold;
}

module.exports = {
  LATE_DEACTIVATION_DAYS,
  CALL_LIST_AFTER_DAYS,
  FULL_MONTH_LAST_DAY,
  HALF_MONTH_LAST_DAY,
  computeFirstPayment,
  ruleLabel,
  formatDate,
  parseDate,
  daysInMonth,
  firstOfMonth,
  firstOfMonthOffset,
  firstOfNextMonth,
  normalizeDueDate,
  monthOf,
  daysLate,
  canDeactivateForLateness,
  daysUntilDeactivationAllowed,
  isCallListEligible,
  isMoreThanOneMonthLate,
  todayStr,
  isFirstBillingPeriod,
  expectedForCurrentPeriod,
  expectedForViewedMonth,
  monthBounds,
};
