/**
 * Source de vérité unique — statuts paiement et alertes actives.
 *
 * Règles :
 *   PAID      : remaining_due <= 0
 *   OVERDUE   : remaining_due > 0 AND due_date < today
 *   DUE_TODAY : remaining_due > 0 AND due_date == today
 *   UPCOMING  : remaining_due > 0 AND due_date > today
 */
const { roundMoney, SETTLED_REMAINDER } = require('./money');
const { expectedForCurrentPeriod, isFirstBillingPeriod } = require('./paymentScheduleService');

const ALERT_STATUS = {
  PAID: 'paid',
  OVERDUE: 'overdue',
  DUE_TODAY: 'due_today',
  UPCOMING: 'upcoming',
};

/** Alias frontend historiques */
const FRONTEND_STATUS = {
  paid: 'paid',
  overdue: 'late',
  due_today: 'today',
  upcoming: 'upcoming',
};

function todayStr(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function subscriptionId(sub) {
  return sub.id ?? sub.subscription_id;
}

function periodPayWindowEnd(sub, today = todayStr()) {
  const due = (sub.due_date || '').slice(0, 10);
  const t = String(today || todayStr()).slice(0, 10);
  if (!due) return t;
  return due < t ? t : due;
}

function getPaidForCurrentPeriod(sub, dbConn, today = todayStr()) {
  const sid = subscriptionId(sub);
  // Après le 1er mois, seuls les paiements à partir de l'échéance comptent :
  // le règlement du mois précédent ne doit plus soldater le mois suivant.
  const periodStart = isFirstBillingPeriod(sub)
    ? sub.billing_period_start || sub.start_date
    : sub.due_date || sub.billing_period_start || sub.start_date;
  if (!sid || !periodStart) return roundMoney(Number(sub.paid_amount) || 0);

  const row = dbConn
    .prepare(
      `SELECT COALESCE(SUM(amount),0) AS s FROM payments
       WHERE subscription_id = ? AND date(payment_date) >= date(?)
         AND date(payment_date) <= date(?)`
    )
    .get(sid, periodStart, periodPayWindowEnd(sub, today));
  return roundMoney(row?.s || 0);
}

function getRemainingDue(sub, dbConn) {
  const expected = expectedForCurrentPeriod(sub);
  const paid = dbConn ? getPaidForCurrentPeriod(sub, dbConn) : roundMoney(Number(sub.paid_amount) || 0);
  return roundMoney(Math.max(0, expected - paid));
}

/**
 * @returns {{
 *   status: 'paid'|'overdue'|'due_today'|'upcoming',
 *   alertStatus: string,
 *   paymentStatus: string,
 *   remainingDue: number,
 *   paidThisPeriod: number,
 *   isPartial: boolean,
 *   isOverdue: boolean,
 * }}
 */
function getPaymentAlertStatus(sub, today = todayStr(), dbConn = null) {
  // Montant attendu, et non prix mensuel brut : la première période peut être
  // à 50 % ou à 0 % selon la date d'inscription.
  const expected = expectedForCurrentPeriod(sub);
  const due = (sub.due_date || '').slice(0, 10);
  const paidThisPeriod = dbConn
    ? getPaidForCurrentPeriod(sub, dbConn, today)
    : roundMoney(Number(sub.paid_amount) || 0);
  const remainingDue = roundMoney(Math.max(0, expected - paidThisPeriod));
  const isPartial = paidThisPeriod > SETTLED_REMAINDER && remainingDue > SETTLED_REMAINDER;

  if (remainingDue <= SETTLED_REMAINDER) {
    return statusResult(ALERT_STATUS.PAID, 'paye', remainingDue, paidThisPeriod, false, false);
  }

  if (due && due < today) {
    return statusResult(
      ALERT_STATUS.OVERDUE,
      isPartial ? 'partiel' : 'en_retard',
      remainingDue,
      paidThisPeriod,
      isPartial,
      true
    );
  }

  if (due === today) {
    return statusResult(
      ALERT_STATUS.DUE_TODAY,
      isPartial ? 'partiel' : 'non_paye',
      remainingDue,
      paidThisPeriod,
      isPartial,
      false
    );
  }

  if (due && due > today) {
    return statusResult(
      ALERT_STATUS.UPCOMING,
      isPartial ? 'partiel' : 'non_paye',
      remainingDue,
      paidThisPeriod,
      isPartial,
      false
    );
  }

  return statusResult(
    ALERT_STATUS.UPCOMING,
    isPartial ? 'partiel' : 'non_paye',
    remainingDue,
    paidThisPeriod,
    isPartial,
    false
  );
}

function statusResult(status, paymentStatus, remainingDue, paidThisPeriod, isPartial, isOverdue) {
  return {
    status,
    alertStatus: toFrontendAlertStatus(status),
    paymentStatus,
    remainingDue,
    paidThisPeriod,
    isPartial,
    isOverdue,
  };
}

function toFrontendAlertStatus(status) {
  if (status === ALERT_STATUS.OVERDUE) return 'late';
  if (status === ALERT_STATUS.DUE_TODAY) return 'today';
  if (status === ALERT_STATUS.UPCOMING) return 'upcoming';
  return 'paid';
}

function parseStatusFilter(raw) {
  const s = String(raw || '').trim().toLowerCase();
  const map = {
    overdue: ALERT_STATUS.OVERDUE,
    late: ALERT_STATUS.OVERDUE,
    en_retard: ALERT_STATUS.OVERDUE,
    due_today: ALERT_STATUS.DUE_TODAY,
    today: ALERT_STATUS.DUE_TODAY,
    upcoming: ALERT_STATUS.UPCOMING,
    paid: ALERT_STATUS.PAID,
  };
  return map[s] || null;
}

function alertLabelFor(status, isPartial) {
  if (status === ALERT_STATUS.PAID) return 'Payé';
  if (status === ALERT_STATUS.OVERDUE) return isPartial ? 'En retard (partiel)' : 'En retard';
  if (status === ALERT_STATUS.DUE_TODAY) return "Aujourd'hui";
  if (status === ALERT_STATUS.UPCOMING) return 'À venir';
  return 'À payer';
}

function alertTypeFor(status) {
  if (status === ALERT_STATUS.OVERDUE) return 'danger';
  if (status === ALERT_STATUS.DUE_TODAY) return 'warning';
  if (status === ALERT_STATUS.UPCOMING) return 'info';
  return 'success';
}

function listActiveSubscriptionRows(dbConn) {
  return dbConn
    .prepare(
      `SELECT
         sub.id,
         sub.id AS subscription_id,
         sub.student_id,
         sub.total_price,
         sub.paid_amount,
         sub.remaining_amount,
         sub.due_date,
         sub.payment_status,
         sub.billing_period_start,
         sub.start_date,
         sub.status AS subscription_status,
         s.full_name,
         s.student_phone,
         s.parent_phone,
         s.status AS student_status,
         l.name AS level_name,
         GROUP_CONCAT(DISTINCT subj.name) AS subjects
       FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       JOIN levels l ON l.id = sub.level_id
       LEFT JOIN subscription_subjects ss ON ss.subscription_id = sub.id
       LEFT JOIN subjects subj ON subj.id = ss.subject_id
       WHERE sub.status = 'active' AND s.status = 'active'
         AND COALESCE(s.continuation_status, 'continuing') != 'stopped'
       GROUP BY sub.id, s.id, l.id
       ORDER BY sub.due_date ASC, s.full_name COLLATE NOCASE`
    )
    .all();
}

function decorateAlertRow(row, today, dbConn) {
  const st = getPaymentAlertStatus(row, today, dbConn);
  return {
    student_id: row.student_id,
    subscription_id: subscriptionId(row),
    full_name: row.full_name,
    student_phone: row.student_phone,
    parent_phone: row.parent_phone,
    level_name: row.level_name,
    subjects: row.subjects || '',
    monthly_price: roundMoney(row.total_price || 0),
    remaining_amount: st.remainingDue,
    paid_amount: st.paidThisPeriod,
    payment_status: st.paymentStatus,
    due_date: row.due_date,
    status: st.status,
    alertStatus: st.alertStatus,
    alertLabel: alertLabelFor(st.status, st.isPartial),
    alertType: alertTypeFor(st.status),
    isPartial: st.isPartial,
    isOverdue: st.isOverdue,
  };
}

function buildAlertsSnapshot(dbConn, today = todayStr()) {
  refreshAllSubscriptionPaymentStatuses(dbConn, today);

  const rows = listActiveSubscriptionRows(dbConn);
  const decorated = rows.map((r) => decorateAlertRow(r, today, dbConn));

  const lists = {
    overdue: decorated.filter((a) => a.status === ALERT_STATUS.OVERDUE),
    due_today: decorated.filter((a) => a.status === ALERT_STATUS.DUE_TODAY),
    upcoming: decorated.filter((a) => a.status === ALERT_STATUS.UPCOMING),
  };

  const summary = {
    overdue: lists.overdue.length,
    dueToday: lists.due_today.length,
    upcoming: lists.upcoming.length,
    totalActive: lists.overdue.length + lists.due_today.length + lists.upcoming.length,
    badge: lists.overdue.length + lists.due_today.length + lists.upcoming.length,
  };

  const alerts = decorated.filter((a) => a.status !== ALERT_STATUS.PAID);

  const counts = {
    late: summary.overdue,
    today: summary.dueToday,
    upcoming: summary.upcoming,
    total: summary.totalActive,
    overdue: summary.overdue,
    due_today: summary.dueToday,
  };

  const consistency = verifyConsistency(summary, lists);

  return { today, summary, counts, alerts, lists, consistency };
}

function verifyConsistency(summary, lists) {
  const checks = {
    overdue: summary.overdue === lists.overdue.length,
    dueToday: summary.dueToday === lists.due_today.length,
    upcoming: summary.upcoming === lists.upcoming.length,
    badge: summary.badge === summary.totalActive,
  };
  return { ok: Object.values(checks).every(Boolean), checks };
}

function syncSubscriptionPaymentFields(sub, dbConn, today = todayStr()) {
  const st = getPaymentAlertStatus(sub, today, dbConn);
  const sid = subscriptionId(sub);
  if (!sid) return st;
  dbConn
    .prepare(
      `UPDATE subscriptions SET payment_status = ?, remaining_amount = ?, paid_amount = ? WHERE id = ?`
    )
    .run(st.paymentStatus, st.remainingDue, st.paidThisPeriod, sid);
  return st;
}

function refreshAllSubscriptionPaymentStatuses(dbConn, today = todayStr()) {
  const rows = dbConn.prepare(`SELECT * FROM subscriptions WHERE status = 'active'`).all();
  for (const sub of rows) {
    syncSubscriptionPaymentFields(sub, dbConn, today);
  }
}

function countOverdue(dbConn, today = todayStr()) {
  return buildAlertsSnapshot(dbConn, today).summary.overdue;
}

function countDueToday(dbConn, today = todayStr()) {
  return buildAlertsSnapshot(dbConn, today).summary.dueToday;
}

function countActiveAlerts(dbConn, today = todayStr()) {
  return buildAlertsSnapshot(dbConn, today).summary.badge;
}

function listActiveSubscriptions(dbConn) {
  return listActiveSubscriptionRows(dbConn);
}

function decorateSubscriptionAlert(sub, today, dbConn) {
  return decorateAlertRow(sub, today, dbConn);
}

function countAlertBuckets(dbConn, today = todayStr()) {
  return buildAlertsSnapshot(dbConn, today).counts;
}

module.exports = {
  ALERT_STATUS,
  todayStr,
  subscriptionId,
  getPaidForCurrentPeriod,
  getRemainingDue,
  getPaymentAlertStatus,
  buildAlertsSnapshot,
  verifyConsistency,
  listActiveSubscriptionRows,
  listActiveSubscriptions,
  decorateAlertRow,
  decorateSubscriptionAlert,
  countOverdue,
  countDueToday,
  countActiveAlerts,
  countAlertBuckets,
  syncSubscriptionPaymentFields,
  refreshAllSubscriptionPaymentStatuses,
  parseStatusFilter,
};
