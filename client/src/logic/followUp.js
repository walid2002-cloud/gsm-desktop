/**
 * Calcul des impayés (à réclamer / aujourd'hui / à venir), partagé entre
 * l'interface web et le rappel WhatsApp quotidien (api/cron).
 * Fonctions pures : aucune dépendance à Supabase ni au navigateur.
 */
import { roundMoney, SETTLED_REMAINDER } from './money.js';
import { daysLate, expectedForViewedMonth, isCallListEligible } from './paymentSchedule.js';

export const CALL_STATUS_LABELS = {
  a_appeler: 'À réclamer',
  appele: 'Appelé',
  a_rappeler: 'À rappeler',
};

export function paidSinceDue(payments, subscriptionId, dueDate, today) {
  const start = String(dueDate || '').slice(0, 10);
  if (!start) return 0;
  const end = String(today).slice(0, 10);
  return roundMoney(
    (payments || []).reduce((sum, p) => {
      if (Number(p.subscription_id) !== Number(subscriptionId)) return sum;
      const d = String(p.payment_date || '').slice(0, 10);
      if (d < start || d > end) return sum;
      return sum + Number(p.amount || 0);
    }, 0)
  );
}

/**
 * @param {{subs:any[], students:any[], levels:any[], payments:any[], logs:any[]}} rows
 * @param {string} today AAAA-MM-JJ
 */
export function computeFollowUp({ subs, students, levels, payments, logs }, today) {
  const studentById = Object.fromEntries((students || []).map((s) => [Number(s.id), s]));
  const levelName = Object.fromEntries((levels || []).map((l) => [Number(l.id), l.name]));
  const latestLog = {};
  for (const log of logs || []) {
    const key = `${log.student_id}|${String(log.due_date || '').slice(0, 10)}`;
    if (!latestLog[key]) latestLog[key] = log;
  }

  const claim = [];
  const todayRows = [];
  const upcoming = [];
  for (const sub of subs || []) {
    const stu = studentById[Number(sub.student_id)];
    if (!stu || stu.status !== 'active' || stu.continuation_status === 'stopped') continue;
    const due = String(sub.due_date || '').slice(0, 10);
    if (!due) continue;
    const expected = expectedForViewedMonth(sub, due.slice(0, 7));
    const paid = paidSinceDue(payments, sub.id, due, today);
    const remaining = roundMoney(Math.max(0, expected - paid));
    if (remaining <= SETTLED_REMAINDER) continue;
    const late = daysLate(due, today);
    const log = latestLog[`${stu.id}|${due}`];
    const row = {
      student_id: stu.id,
      subscription_id: sub.id,
      full_name: stu.full_name,
      level_name: levelName[Number(sub.level_id)] || levelName[Number(stu.level_id)] || '',
      phone: stu.student_phone || stu.parent_phone || null,
      student_phone: stu.student_phone,
      parent_phone: stu.parent_phone,
      amount_due: remaining,
      remaining_amount: remaining,
      monthly_price: expected,
      total_price: roundMoney(sub.total_price),
      due_date: due,
      days_late: late,
      isPartial: paid > SETTLED_REMAINDER,
      payment_status: paid > SETTLED_REMAINDER ? 'partiel' : 'en_retard',
      call_status: log?.status || 'a_appeler',
      call_status_label: CALL_STATUS_LABELS[log?.status] || CALL_STATUS_LABELS.a_appeler,
      call_date: log?.call_date || null,
      call_note: log?.note || null,
    };
    if (due === today) {
      todayRows.push({ ...row, alertStatus: 'today', payment_status: row.isPartial ? 'partiel' : 'non_paye' });
    } else if (due > today) {
      upcoming.push({ ...row, alertStatus: 'upcoming', payment_status: row.isPartial ? 'partiel' : 'non_paye' });
    } else if (isCallListEligible(due, today)) {
      claim.push({ ...row, alertStatus: 'late' });
    }
  }
  const byName = (a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''), 'fr');
  claim.sort((a, b) => b.days_late - a.days_late || byName(a, b));
  todayRows.sort(byName);
  upcoming.sort(byName);
  return {
    todayDate: today,
    claim,
    today: todayRows,
    upcoming,
    counts: { late: claim.length, today: todayRows.length, upcoming: upcoming.length },
  };
}

