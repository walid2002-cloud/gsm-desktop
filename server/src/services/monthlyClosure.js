const { db } = require('../db/database');
const { roundMoney } = require('./money');
const { getMonthlyFinanceOverview } = require('./financeOverview');
const { getTeacherPaymentSummary } = require('./teacherStats');

/** Erreur métier levée quand une écriture vise un mois clôturé. */
class MonthLockedError extends Error {
  constructor(month) {
    super(
      `Le mois ${month} est clôturé. Réouvrez-le depuis Finances › Clôture mensuelle pour effectuer une correction.`
    );
    this.name = 'MonthLockedError';
    this.code = 'MONTH_LOCKED';
    this.month = month;
    this.statusCode = 423;
  }
}

function normalizeMonth(value) {
  const str = String(value || '').trim();
  if (/^\d{4}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 7);
  return null;
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

/**
 * Synthèse financière d'un mois — agrège les services existants
 * (aucun calcul dupliqué : mêmes sources que les listes détaillées).
 */
function buildMonthSummary(monthStr) {
  const month = normalizeMonth(monthStr) || currentMonth();
  const finance = getMonthlyFinanceOverview(month);
  const payroll = getTeacherPaymentSummary(month);
  const f = finance.summary;

  return {
    month,
    expected_total: f.expected_total,
    collected_total: f.collected_total,
    remaining_total: f.remaining_total,
    collection_rate: f.collection_rate,
    students_total: f.students_total,
    students_paid: f.students_paid,
    students_partial: f.students_partial,
    students_late: f.students_late,
    students_unpaid: f.students_unpaid,
    teacher_share_total: f.teacher_share_total,
    school_share_total: f.school_share_total,
    teachers_paid_count: payroll.summary.paid_count,
    teachers_remaining_count: payroll.summary.remaining_count,
    teachers_remaining_total: payroll.summary.remaining_total,
    teachers_paid_total: roundMoney(payroll.rows.reduce((s, r) => s + r.paid, 0)),
    cycles: finance.cycles,
  };
}

function getClosure(monthStr) {
  const month = normalizeMonth(monthStr);
  if (!month) return null;
  return db.prepare(`SELECT * FROM monthly_closures WHERE month = ?`).get(month) || null;
}

/** Un mois est verrouillé uniquement si une clôture active existe. */
function isMonthLocked(monthStr) {
  const row = getClosure(monthStr);
  return !!row && row.status === 'closed';
}

/**
 * Garde-fou d'écriture : refuse toute opération datée dans un mois clôturé.
 * @param {string} dateStr date ISO (`YYYY-MM-DD`) ou mois (`YYYY-MM`)
 */
function assertMonthEditable(dateStr) {
  const month = normalizeMonth(dateStr);
  if (month && isMonthLocked(month)) throw new MonthLockedError(month);
}

function getMonthState(monthStr) {
  const month = normalizeMonth(monthStr) || currentMonth();
  const closure = getClosure(month);
  const summary = closure?.status === 'closed' ? JSON.parse(closure.snapshot) : buildMonthSummary(month);
  const events = db
    .prepare(
      `SELECT e.*, u.name AS user_name
       FROM monthly_closure_events e
       LEFT JOIN users u ON u.id = e.user_id
       WHERE e.month = ? ORDER BY e.created_at DESC, e.id DESC`
    )
    .all(month);

  return {
    month,
    is_closed: closure?.status === 'closed',
    is_frozen: closure?.status === 'closed',
    closure: closure
      ? {
          status: closure.status,
          closed_at: closure.closed_at,
          closed_by: closure.closed_by,
          reopened_at: closure.reopened_at,
          reopen_reason: closure.reopen_reason,
        }
      : null,
    summary,
    live_summary: closure?.status === 'closed' ? buildMonthSummary(month) : summary,
    events,
  };
}

/** Fige les valeurs financières du mois. Transactionnel. */
function closeMonth(monthStr, userId) {
  const month = normalizeMonth(monthStr);
  if (!month) throw new Error('Mois invalide');
  if (month > currentMonth()) throw new Error("Impossible de clôturer un mois qui n'a pas commencé");

  const existing = getClosure(month);
  if (existing?.status === 'closed') throw new Error(`Le mois ${month} est déjà clôturé`);

  const snapshot = JSON.stringify(buildMonthSummary(month));

  const tx = db.transaction(() => {
    if (existing) {
      db.prepare(
        `UPDATE monthly_closures
         SET status = 'closed', snapshot = ?, closed_at = datetime('now'), closed_by = ?,
             reopened_at = NULL, reopened_by = NULL, reopen_reason = NULL
         WHERE month = ?`
      ).run(snapshot, userId || null, month);
    } else {
      db.prepare(
        `INSERT INTO monthly_closures (month, status, snapshot, closed_by) VALUES (?, 'closed', ?, ?)`
      ).run(month, snapshot, userId || null);
    }
    db.prepare(
      `INSERT INTO monthly_closure_events (month, action, snapshot, user_id) VALUES (?, 'close', ?, ?)`
    ).run(month, snapshot, userId || null);
  });
  tx();

  return getMonthState(month);
}

/** Réouverture exceptionnelle — motif obligatoire, tracé. */
function reopenMonth(monthStr, userId, reason) {
  const month = normalizeMonth(monthStr);
  if (!month) throw new Error('Mois invalide');

  const motif = String(reason || '').trim();
  if (motif.length < 5) throw new Error('Un motif de réouverture est obligatoire (5 caractères minimum)');

  const existing = getClosure(month);
  if (!existing || existing.status !== 'closed') throw new Error(`Le mois ${month} n'est pas clôturé`);

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE monthly_closures
       SET status = 'reopened', reopened_at = datetime('now'), reopened_by = ?, reopen_reason = ?
       WHERE month = ?`
    ).run(userId || null, motif, month);
    db.prepare(
      `INSERT INTO monthly_closure_events (month, action, reason, user_id) VALUES (?, 'reopen', ?, ?)`
    ).run(month, motif, userId || null);
  });
  tx();

  return getMonthState(month);
}

/** Liste des mois exploitables (12 derniers + tout mois déjà clôturé). */
function listMonths() {
  const closures = db.prepare(`SELECT * FROM monthly_closures ORDER BY month DESC`).all();
  const byMonth = new Map(closures.map((c) => [c.month, c]));

  const months = [];
  const now = new Date();
  for (let i = 0; i < 12; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  for (const c of closures) if (!months.includes(c.month)) months.push(c.month);
  months.sort((a, b) => b.localeCompare(a));

  return months.map((month) => {
    const c = byMonth.get(month);
    return {
      month,
      status: c?.status === 'closed' ? 'closed' : c ? 'reopened' : 'open',
      closed_at: c?.closed_at || null,
      reopened_at: c?.reopened_at || null,
    };
  });
}

module.exports = {
  MonthLockedError,
  assertMonthEditable,
  buildMonthSummary,
  closeMonth,
  getClosure,
  getMonthState,
  isMonthLocked,
  listMonths,
  normalizeMonth,
  reopenMonth,
};
