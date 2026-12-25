/**
 * Découpage d’un mois par matière.
 * Encaissé, part prof, compteurs et listes sont les sommes des mêmes lignes élève.
 */
import { applyRateChanges, breakdownPaidAmountForSubscription } from './revenue.js';
import { roundMoney } from './money.js';
import { monthToPeriod } from './teacherPayroll.js';

function inMonth(date, start, end) {
  const d = String(date || '').slice(0, 10);
  return d >= start && d <= end;
}

/**
 * @param {object} args
 * @param {number} args.levelId
 * @param {string} args.month YYYY-MM
 * @param {object} args.fin gsm_admin_finance_context
 * @param {{subject_id:number, subject_name:string}[]} args.levelSubjects
 * @param {object} [args.tracking] suivi de classe (échéance / retard), même mois
 */
export function buildLevelSubjectBreakdown({ levelId, month, fin, levelSubjects, tracking }) {
  const { period_start, period_end } = monthToPeriod(month);
  const studentsById = Object.fromEntries((fin.students || []).map((s) => [Number(s.id), s]));
  const activeSubs = (fin.subscriptions || []).filter(
    (s) => s.status === 'active' && Number(s.level_id) === Number(levelId)
  );
  const subsById = Object.fromEntries(activeSubs.map((s) => [Number(s.id), s]));
  const ssBySub = {};
  for (const ss of fin.subscription_subjects || []) {
    const sid = Number(ss.subscription_id);
    if (!subsById[sid]) continue;
    if (!ssBySub[sid]) ssBySub[sid] = [];
    ssBySub[sid].push(ss);
  }
  const payments = (fin.payments || []).filter(
    (p) => inMonth(p.payment_date, period_start, period_end) && subsById[Number(p.subscription_id)]
  );
  const assigns = (fin.teacher_subjects || []).filter((a) => Number(a.level_id) === Number(levelId));
  const teachersById = Object.fromEntries((fin.teachers || []).map((t) => [Number(t.id), t]));
  const trackByStudent = Object.fromEntries(
    (tracking?.students || []).map((s) => [Number(s.student_id), s])
  );

  const subjects = (levelSubjects || []).map((ls) => {
    const subjectId = Number(ls.subject_id);
    const assign = assigns.find((a) => Number(a.subject_id) === subjectId);
    const rows = [];

    for (const sub of activeSubs) {
      const lines = ssBySub[Number(sub.id)] || [];
      const line = lines.find((ss) => Number(ss.subject_id) === subjectId);
      if (!line) continue;
      const stu = studentsById[Number(sub.student_id)];
      if (!stu || stu.status !== 'active') continue;

      let collected = 0;
      let teacherShare = 0;
      let lastDate = null;
      const teacherId = Number(assign?.teacher_id || line.teacher_id) || null;
      for (const pay of payments) {
        if (Number(pay.subscription_id) !== Number(sub.id)) continue;
        const parts = breakdownPaidAmountForSubscription(
          applyRateChanges(lines, sub.level_id, pay.payment_date, fin.teacher_rate_changes),
          sub.total_price,
          pay.amount,
          pay.allocated_subject_id
        );
        const part = parts.find((p) => Number(p.subject_id) === subjectId);
        if (!part) continue;
        collected += Number(part.per_subject_pool || 0);
        if (!teacherId || Number(part.teacher_id) === teacherId) {
          teacherShare += Number(part.teacher_share || 0);
        }
        const d = String(pay.payment_date || '').slice(0, 10);
        if (d && (!lastDate || d > lastDate)) lastDate = d;
      }

      const expected = roundMoney(line.subject_amount);
      const paidAmount = roundMoney(collected);
      const share = roundMoney(teacherShare);
      const tracked = trackByStudent[Number(stu.id)];
      const overdue = tracked?.bucket === 'overdue_over_month' && paidAmount <= 0.009;
      rows.push({
        student_id: stu.id,
        full_name: stu.full_name,
        subscription_id: sub.id,
        paid_amount: paidAmount,
        paid_this_month: paidAmount,
        teacher_share: share,
        payment_date: paidAmount > 0.009 ? lastDate : null,
        amount_due: roundMoney(Math.max(0, expected - paidAmount)),
        due_date: tracked?.due_date || sub.due_date || null,
        days_late: overdue ? tracked?.days_late || 0 : 0,
        bucket: paidAmount > 0.009 ? 'paid' : overdue ? 'overdue_over_month' : 'unpaid',
      });
    }

    const paid = rows.filter((r) => r.bucket === 'paid');
    const unpaid = rows.filter((r) => r.bucket === 'unpaid');
    const overdue = rows.filter((r) => r.bucket === 'overdue_over_month');
    const collected_amount = roundMoney(rows.reduce((s, r) => s + r.paid_amount, 0));
    const teacher_share = roundMoney(rows.reduce((s, r) => s + r.teacher_share, 0));
    const expected_amount = roundMoney(rows.reduce((s, r) => s + r.paid_amount + r.amount_due, 0));
    const collection_rate = expected_amount > 0.009 ? Math.round((collected_amount / expected_amount) * 100) : 0;
    const teacher = assign ? teachersById[Number(assign.teacher_id)] : null;
    const mode = assign?.remuneration_mode || 'percentage';
    const pct = assign?.percentage_override ?? teacher?.default_percentage ?? null;
    const fixed = assign?.fixed_amount_per_student ?? null;
    const remuneration_label =
      mode === 'fixed_per_student'
        ? fixed != null
          ? `${roundMoney(fixed)} DH / élève`
          : 'Forfait à définir'
        : pct != null
          ? `${pct} %`
          : 'Taux à définir';

    return {
      subject_id: subjectId,
      subject_name: ls.subject_name || `Matière ${subjectId}`,
      teacher_id: teacher?.id || assign?.teacher_id || null,
      teacher_name: teacher?.full_name || null,
      remuneration_mode: mode,
      teacher_percentage: mode === 'percentage' ? pct : null,
      fixed_amount_per_student: mode === 'fixed_per_student' ? fixed : null,
      needs_rate:
        Boolean(assign?.teacher_id) &&
        ((mode === 'fixed_per_student' && fixed == null) || (mode === 'percentage' && pct == null)),
      remuneration_label,
      assignment_notes: assign?.notes || null,
      enrolled_count: rows.length,
      paid_count: paid.length,
      unpaid_count: unpaid.length,
      overdue_over_month_count: overdue.length,
      collected_amount,
      expected_amount,
      collection_rate,
      teacher_due: teacher_share,
      teacher_share,
      school_share: roundMoney(Math.max(0, collected_amount - teacher_share)),
      students: rows,
      payment_lists: { paid, unpaid, overdue_over_month: overdue },
    };
  });

  return { month, subjects };
}
