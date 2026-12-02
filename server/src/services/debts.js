const { db } = require('../db/database');
const { roundMoney } = require('./money');

/**
 * Dettes détaillées mois par mois.
 *
 * Convention identique à `classAnalytics` : pour un mois donné, l'encaissé
 * correspond aux paiements datés dans ce mois calendaire, l'attendu au tarif
 * mensuel de l'abonnement (avec application de la règle du premier mois).
 *
 * Les dettes ne sont jamais fusionnées : chaque mois garde son propre détail.
 */

function monthOf(dateStr) {
  return String(dateStr || '').slice(0, 7);
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function addMonth(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Résout le tarif applicable à un mois donné, sans jamais réécrire le passé.
 *
 * `payments.total_due_snapshot` conserve le montant réellement facturé au moment
 * de chaque encaissement : c'est l'historique de prix dont on dispose. Un mois
 * écoulé est donc évalué au tarif de l'époque, jamais au tarif actuel — sinon
 * une hausse de prix en octobre inventerait une dette rétroactive en septembre.
 *
 * Le mois en cours utilise le tarif actuel de l'abonnement, pour rester aligné
 * sur le dashboard, les alertes et la synthèse par classe.
 */
function buildPriceResolver(sub, monthlyPayments) {
  const current = roundMoney(sub.total_price);
  const known = [...monthlyPayments.entries()]
    .filter(([, v]) => v.snapshot > 0)
    .map(([month, v]) => [month, roundMoney(v.snapshot)])
    .sort((a, b) => a[0].localeCompare(b[0]));

  const now = currentMonth();
  if (!known.length) return () => current;

  return (month) => {
    if (month >= now) return current;
    let price = null;
    for (const [m, p] of known) {
      if (m > month) break;
      price = p;
    }
    return price != null ? price : known[0][1];
  };
}

/** Premier mois facturé : la date de début d'origine, pas la période de facturation glissante. */
function firstBilledMonth(sub) {
  const start = monthOf(sub.start_date);
  const rolling = monthOf(sub.billing_period_start);
  if (!start) return rolling;
  if (!rolling) return start;
  return start < rolling ? start : rolling;
}

/**
 * Dernier mois facturable d'un abonnement.
 * Un abonnement inactif ne génère plus de dette après son dernier paiement.
 */
function lastBillableMonth(sub, lastPaymentMonth) {
  const now = currentMonth();
  if (sub.status === 'active') return now;
  const candidate = lastPaymentMonth || firstBilledMonth(sub);
  return candidate < now ? candidate : now;
}

function loadPaymentsByMonth() {
  const rows = db
    .prepare(
      `SELECT subscription_id,
              strftime('%Y-%m', payment_date) AS month,
              SUM(amount) AS paid,
              MAX(total_due_snapshot) AS snapshot
       FROM payments
       GROUP BY subscription_id, month`
    )
    .all();
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.subscription_id)) map.set(r.subscription_id, new Map());
    map.get(r.subscription_id).set(r.month, {
      paid: roundMoney(r.paid),
      snapshot: roundMoney(r.snapshot || 0),
    });
  }
  return map;
}

function buildStudentDebts({ studentId = null, includeArchived = false } = {}) {
  const params = [];
  let where = `WHERE 1=1`;
  if (studentId) {
    where += ` AND st.id = ?`;
    params.push(studentId);
  }
  if (!includeArchived && !studentId) {
    where += ` AND st.status <> 'archive'`;
  }

  const subs = db
    .prepare(
      `SELECT sub.id, sub.student_id, sub.level_id, sub.total_price, sub.start_date,
              sub.billing_period_start, sub.billing_rule, sub.first_payment_override, sub.status,
              st.full_name, st.status AS student_status, st.student_phone, st.parent_phone,
              l.name AS level_name
       FROM subscriptions sub
       JOIN students st ON st.id = sub.student_id
       LEFT JOIN levels l ON l.id = sub.level_id
       ${where}
       ORDER BY st.full_name`
    )
    .all(...params);

  const paymentsBySub = loadPaymentsByMonth();
  const byStudent = new Map();

  for (const sub of subs) {
    const subPayments = paymentsBySub.get(sub.id) || new Map();
    const paidMonths = [...subPayments.keys()].sort();
    const startMonth = firstBilledMonth(sub);
    if (!startMonth) continue;
    const endMonth = lastBillableMonth(sub, paidMonths[paidMonths.length - 1]);
    const priceFor = buildPriceResolver(sub, subPayments);

    for (let month = startMonth; month <= endMonth; month = addMonth(month, 1)) {
      const expected = priceFor(month);
      const paid = subPayments.get(month)?.paid || 0;
      if (expected <= 0 && paid <= 0) continue;

      if (!byStudent.has(sub.student_id)) {
        byStudent.set(sub.student_id, {
          student_id: sub.student_id,
          full_name: sub.full_name,
          student_status: sub.student_status,
          phone: sub.student_phone || sub.parent_phone || null,
          level_name: sub.level_name,
          months: new Map(),
        });
      }
      const entry = byStudent.get(sub.student_id);
      const prev = entry.months.get(month) || { month, expected: 0, paid: 0, subscription_id: sub.id };
      prev.expected = roundMoney(prev.expected + expected);
      prev.paid = roundMoney(prev.paid + paid);
      prev.remaining = roundMoney(Math.max(0, prev.expected - prev.paid));
      entry.months.set(month, prev);
    }
  }

  const now = currentMonth();
  const students = [];

  for (const entry of byStudent.values()) {
    const months = [...entry.months.values()]
      .filter((m) => m.remaining > 0.01)
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((m) => ({
        ...m,
        is_current_month: m.month === now,
        status: m.paid > 0.01 ? 'partiel' : 'non_paye',
      }));
    if (!months.length) continue;

    const pastMonths = months.filter((m) => !m.is_current_month);
    students.push({
      student_id: entry.student_id,
      full_name: entry.full_name,
      student_status: entry.student_status,
      phone: entry.phone,
      level_name: entry.level_name,
      months,
      months_count: months.length,
      past_months_count: pastMonths.length,
      total_expected: roundMoney(months.reduce((s, m) => s + m.expected, 0)),
      total_paid: roundMoney(months.reduce((s, m) => s + m.paid, 0)),
      total_debt: roundMoney(months.reduce((s, m) => s + m.remaining, 0)),
      past_debt: roundMoney(pastMonths.reduce((s, m) => s + m.remaining, 0)),
      oldest_month: months[0].month,
    });
  }

  students.sort((a, b) => b.total_debt - a.total_debt || a.full_name.localeCompare(b.full_name, 'fr'));
  return students;
}

/**
 * Vue globale « Dettes anciennes ».
 * @param {'all'|'past'} scope `past` exclut le mois en cours.
 */
function listDebts({ scope = 'past', includeArchived = false, search = '' } = {}) {
  let students = buildStudentDebts({ includeArchived });

  if (scope === 'past') {
    students = students
      .map((s) => ({
        ...s,
        months: s.months.filter((m) => !m.is_current_month),
      }))
      .filter((s) => s.months.length > 0)
      .map((s) => ({
        ...s,
        months_count: s.months.length,
        total_debt: s.past_debt,
        total_expected: roundMoney(s.months.reduce((a, m) => a + m.expected, 0)),
        total_paid: roundMoney(s.months.reduce((a, m) => a + m.paid, 0)),
        oldest_month: s.months[0].month,
      }))
      .sort((a, b) => b.total_debt - a.total_debt || a.full_name.localeCompare(b.full_name, 'fr'));
  }

  const term = String(search || '').trim().toLowerCase();
  if (term) {
    students = students.filter(
      (s) => s.full_name.toLowerCase().includes(term) || String(s.phone || '').includes(term)
    );
  }

  const byMonth = new Map();
  for (const s of students) {
    for (const m of s.months) {
      const agg = byMonth.get(m.month) || { month: m.month, students: 0, expected: 0, paid: 0, remaining: 0 };
      agg.students += 1;
      agg.expected = roundMoney(agg.expected + m.expected);
      agg.paid = roundMoney(agg.paid + m.paid);
      agg.remaining = roundMoney(agg.remaining + m.remaining);
      byMonth.set(m.month, agg);
    }
  }

  return {
    scope,
    students,
    by_month: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)),
    summary: {
      students_count: students.length,
      total_debt: roundMoney(students.reduce((s, x) => s + x.total_debt, 0)),
      months_impacted: byMonth.size,
      oldest_month: students.length
        ? students.map((s) => s.oldest_month).sort()[0]
        : null,
    },
  };
}

/** Détail des dettes d'un seul élève (fiche élève). */
function getStudentDebt(studentId) {
  const [entry] = buildStudentDebts({ studentId, includeArchived: true });
  if (!entry) {
    return { student_id: Number(studentId), months: [], total_debt: 0, months_count: 0 };
  }
  return entry;
}

module.exports = { listDebts, getStudentDebt, buildStudentDebts, buildPriceResolver };
