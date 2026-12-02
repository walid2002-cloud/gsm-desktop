const { db } = require('../db/database');
const { teacherPayrollSynthesis } = require('./teacherPayroll');
const { formatRemunerationLabel, resolveTeacherRate, MISSING_RATE_LABEL } = require('./teacherRates');

function monthToPeriod(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  const start = `${monthStr}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const end = `${monthStr}-${String(lastDay).padStart(2, '0')}`;
  return { period_start: start, period_end: end };
}

function sumTeacherPaidInPeriod(teacherId, periodStart, periodEnd) {
  return (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount),0) AS s FROM teacher_payments
         WHERE teacher_id = ?
           AND date(period_start) >= date(?)
           AND date(period_end) <= date(?)`
      )
      .get(teacherId, periodStart, periodEnd)?.s || 0
  );
}

function paymentStatus(accrued, paid) {
  const bal = accrued - paid;
  if (accrued <= 0.01) return 'paye';
  if (paid <= 0.01) return 'non_paye';
  if (bal <= 0.02) return 'paye';
  return 'partiel';
}

function countStudentsForTeacher(teacherId) {
  return db
    .prepare(
      `SELECT COUNT(DISTINCT sub.student_id) AS c
       FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id
       JOIN students s ON s.id = sub.student_id
       WHERE ss.teacher_id = ? AND sub.status = 'active' AND s.status = 'active'`
    )
    .get(teacherId).c;
}

function countStudentsForAssignment(teacherId, levelId, subjectId) {
  return db
    .prepare(
      `SELECT COUNT(DISTINCT sub.student_id) AS c
       FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id
       JOIN students s ON s.id = sub.student_id
       WHERE ss.teacher_id = ? AND sub.level_id = ? AND ss.subject_id = ?
         AND sub.status = 'active' AND s.status = 'active'`
    )
    .get(teacherId, levelId, subjectId).c;
}

function countPaidStudentsForAssignment(teacherId, levelId, subjectId, periodStart, periodEnd) {
  const rows = db
    .prepare(
      `SELECT DISTINCT sub.student_id, sub.id AS subscription_id, sub.total_price
       FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id
       JOIN students s ON s.id = sub.student_id
       WHERE ss.teacher_id = ? AND sub.level_id = ? AND ss.subject_id = ?
         AND sub.status = 'active' AND s.status = 'active'`
    )
    .all(teacherId, levelId, subjectId);

  let paid = 0;
  for (const r of rows) {
    const monthPay = db
      .prepare(
        `SELECT COALESCE(SUM(amount),0) AS s FROM payments
         WHERE subscription_id = ? AND date(payment_date) BETWEEN date(?) AND date(?)`
      )
      .get(r.subscription_id, periodStart, periodEnd);
    if ((monthPay?.s || 0) > 0.01) paid++;
  }
  return paid;
}

function enrichTeacherListRow(teacher) {
  const assigns = db
    .prepare(
      `SELECT ts.*, l.name AS level_name, s.name AS subject_name
       FROM teacher_subjects ts
       JOIN levels l ON l.id = ts.level_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE ts.teacher_id = ?`
    )
    .all(teacher.id);

  const subjectNames = [...new Set(assigns.map((a) => a.subject_name))];
  const levelNames = [...new Set(assigns.map((a) => a.level_name))];
  const studentCount = countStudentsForTeacher(teacher.id);

  const pct =
    assigns.length === 1 && assigns[0].percentage_override != null
      ? assigns[0].percentage_override
      : teacher.default_percentage;

  return {
    ...teacher,
    subjects_label: subjectNames.join(', ') || '—',
    classes_label: levelNames.map(shortLevel).join(', ') || '—',
    assignments: assigns,
    student_count: studentCount,
    display_percentage: pct,
  };
}

function shortLevel(name) {
  if (!name) return '';
  return name
    .replace(/^2ème?\s*Bac\s*/i, '2 Bac ')
    .replace(/^1ère?\s*Bac\s*/i, '1 Bac ')
    .replace(/Sciences Expérimentales/i, 'Exp')
    .replace(/Sciences Physiques/i, 'PC')
    .replace(/Sciences de la Vie et de la Terre/i, 'SVT')
    .replace(/Sciences Mathématiques/i, 'SM');
}

function getTeacherFullDetail(teacherId, periodStart, periodEnd) {
  const teacher = db.prepare(`SELECT * FROM teachers WHERE id = ?`).get(teacherId);
  if (!teacher) return null;

  const assigns = db
    .prepare(
      `SELECT ts.*, l.name AS level_name, s.name AS subject_name
       FROM teacher_subjects ts
       JOIN levels l ON l.id = ts.level_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE ts.teacher_id = ?
       ORDER BY l.name, s.name`
    )
    .all(teacherId);

  const synthesisRows = teacherPayrollSynthesis(periodStart, periodEnd, { teacher_id: teacherId });

  const assignmentBreakdown = assigns.map((a) => {
    const resolved = resolveTeacherRate(a.level_id, a.subject_id);
    const mode = resolved.defined ? resolved.mode : a.remuneration_mode || 'percentage';
    const pct =
      resolved.mode === 'percentage' && resolved.percentage != null
        ? resolved.percentage
        : a.percentage_override != null
          ? a.percentage_override
          : teacher.default_percentage;
    const fixed = resolved.defined && resolved.mode === 'fixed_per_student' ? resolved.amount : null;
    const needsRate = !resolved.defined;
    const students = countStudentsForAssignment(teacherId, a.level_id, a.subject_id);
    const paidStudents = countPaidStudentsForAssignment(
      teacherId,
      a.level_id,
      a.subject_id,
      periodStart,
      periodEnd
    );
    const synth = synthesisRows.filter(
      (r) => r.level_id === a.level_id && r.subject_id === a.subject_id
    );
    const collected = synth.reduce((s, r) => s + r.total_subject_amount, 0);
    const teacherShare = resolved.defined
      ? synth.reduce((s, r) => s + r.salary_calculated, 0)
      : 0;
    return {
      level_id: a.level_id,
      subject_id: a.subject_id,
      level_name: a.level_name,
      subject_name: a.subject_name,
      remuneration_mode: mode,
      percentage: mode === 'percentage' ? pct : null,
      fixed_amount_per_student: fixed,
      needs_rate: needsRate,
      remuneration_label: needsRate
        ? MISSING_RATE_LABEL
        : formatRemunerationLabel(mode, fixed, pct, a.notes || resolved.mention),
      student_count: students,
      paid_student_count: paidStudents,
      unpaid_student_count: Math.max(0, students - paidStudents),
      collected: Math.round(collected * 100) / 100,
      teacher_share: Math.round(teacherShare * 100) / 100,
    };
  });

  const totalStudentsDistinct = countStudentsForTeacher(teacherId);
  const totalCollected = synthesisRows.reduce((s, r) => s + r.total_subject_amount, 0);
  const totalShare = synthesisRows.reduce((s, r) => s + r.salary_calculated, 0);
  const totalPaid = sumTeacherPaidInPeriod(teacherId, periodStart, periodEnd);
  const balance = Math.round((totalShare - totalPaid) * 100) / 100;

  const paymentHistory = db
    .prepare(
      `SELECT tp.* FROM teacher_payments tp
       WHERE tp.teacher_id = ?
         AND date(tp.period_start) >= date(?)
         AND date(tp.period_end) <= date(?)
       ORDER BY tp.paid_at DESC, tp.created_at DESC`
    )
    .all(teacherId, periodStart, periodEnd);

  const allHistory = db
    .prepare(
      `SELECT tp.* FROM teacher_payments tp
       WHERE tp.teacher_id = ?
       ORDER BY tp.period_start DESC, tp.created_at DESC
       LIMIT 24`
    )
    .all(teacherId);

  const historyWithBalance = allHistory.map((p) => {
    const ps = p.period_start;
    const pe = p.period_end;
    const syn = teacherPayrollSynthesis(ps, pe, { teacher_id: teacherId });
    const due = syn.reduce((s, r) => s + r.salary_calculated, 0);
    const paidInPeriod = sumTeacherPaidInPeriod(teacherId, ps, pe);
    return {
      ...p,
      amount_due: Math.round(due * 100) / 100,
      amount_paid_total: Math.round(paidInPeriod * 100) / 100,
      remaining: Math.round(Math.max(0, due - paidInPeriod) * 100) / 100,
      status_label: paymentStatus(due, paidInPeriod),
    };
  });

  return {
    teacher,
    period_start: periodStart,
    period_end: periodEnd,
    assignments: assignmentBreakdown,
    students: {
      total_distinct: totalStudentsDistinct,
      by_assignment: assignmentBreakdown.map((a) => ({
        label: `${a.level_name} — ${a.subject_name}`,
        count: a.student_count,
      })),
    },
    finances: {
      collected: Math.round(totalCollected * 100) / 100,
      teacher_share: Math.round(totalShare * 100) / 100,
      paid: Math.round(totalPaid * 100) / 100,
      balance,
      status: paymentStatus(totalShare, totalPaid),
    },
    payment_history: historyWithBalance,
    recent_payments: paymentHistory,
  };
}

function countPaidStudentsForTeacher(teacherId, periodStart, periodEnd) {
  return (
    db
      .prepare(
        `SELECT COUNT(DISTINCT sub.student_id) AS c
         FROM payments p
         JOIN subscriptions sub ON sub.id = p.subscription_id
         JOIN subscription_subjects ss ON ss.subscription_id = sub.id
         WHERE ss.teacher_id = ?
           AND date(p.payment_date) BETWEEN date(?) AND date(?)`
      )
      .get(teacherId, periodStart, periodEnd)?.c || 0
  );
}

function monthlyPayrollByTeacher(periodStart, periodEnd) {
  const synthesis = teacherPayrollSynthesis(periodStart, periodEnd);
  const map = new Map();

  for (const r of synthesis) {
    if (!map.has(r.teacher_id)) {
      map.set(r.teacher_id, {
        teacher_id: r.teacher_id,
        teacher_name: r.teacher_name,
        student_count: 0,
        collected: 0,
        teacher_share: 0,
        levels: new Set(),
        subjects: new Set(),
      });
    }
    const row = map.get(r.teacher_id);
    row.student_count += r.student_count;
    row.collected += r.total_subject_amount;
    row.teacher_share += r.salary_calculated;
    if (r.level_name) row.levels.add(shortLevel(r.level_name));
    if (r.subject_name) row.subjects.add(r.subject_name);
  }

  const teachers = db.prepare(`SELECT id, full_name, status FROM teachers ORDER BY full_name`).all();
  const rows = [];

  for (const t of teachers) {
    if (t.status !== 'active') continue;
    const agg = map.get(t.id) || {
      teacher_id: t.id,
      teacher_name: t.full_name,
      student_count: countStudentsForTeacher(t.id),
      collected: 0,
      teacher_share: 0,
    };
    const paid = sumTeacherPaidInPeriod(t.id, periodStart, periodEnd);
    const share = Math.round(agg.teacher_share * 100) / 100;
    const paidR = Math.round(paid * 100) / 100;
    const balance = Math.round((share - paidR) * 100) / 100;
    const levelNames = agg.levels ? [...agg.levels].join(', ') : '';
    const subjectNames = agg.subjects ? [...agg.subjects].join(', ') : '';
    const paidStudentCount = countPaidStudentsForTeacher(t.id, periodStart, periodEnd);
    rows.push({
      teacher_id: t.id,
      teacher_name: t.full_name,
      student_count: agg.student_count || countStudentsForTeacher(t.id),
      paid_student_count: paidStudentCount,
      level_names: levelNames,
      subject_names: subjectNames,
      collected: Math.round(agg.collected * 100) / 100,
      teacher_share: share,
      paid: paidR,
      balance,
      status: paymentStatus(share, paidR),
    });
  }

  rows.sort((a, b) => b.balance - a.balance || a.teacher_name.localeCompare(b.teacher_name));
  return rows;
}

function teacherPayrollDashboardStats(periodStart, periodEnd) {
  const rows = monthlyPayrollByTeacher(periodStart, periodEnd);
  const activeTeachers = db.prepare(`SELECT COUNT(*) AS c FROM teachers WHERE status = 'active'`).get().c;
  const remainingRows = rows.filter((r) => r.balance > 0.02);
  const totalDue = remainingRows.reduce((s, r) => s + r.balance, 0);
  const fullyPaid = rows.filter((r) => r.balance <= 0.02).length;
  const toPay = remainingRows.length;
  return {
    active_teachers: activeTeachers,
    total_to_pay: Math.round(totalDue * 100) / 100,
    teachers_paid: fullyPaid,
    teachers_remaining: toPay,
  };
}

/**
 * Source unique — paie profs pour un mois (stats + lignes + filtres).
 */
function getTeacherPaymentSummary(monthStr) {
  const month = monthStr || new Date().toISOString().slice(0, 7);
  const { period_start, period_end } = monthToPeriod(month);
  const rows = monthlyPayrollByTeacher(period_start, period_end);
  const stats = teacherPayrollDashboardStats(period_start, period_end);
  const remaining = rows.filter((r) => r.balance > 0.02);
  const paid = rows.filter((r) => r.balance <= 0.02);
  const remainingTotal = Math.round(remaining.reduce((s, r) => s + r.balance, 0) * 100) / 100;
  return {
    month,
    period_start,
    period_end,
    stats,
    rows,
    remaining,
    paid,
    summary: {
      remaining_count: remaining.length,
      remaining_total: remainingTotal,
      paid_count: paid.length,
    },
  };
}

function filterTeacherPayrollRows(rows, filter) {
  if (filter === 'remaining') return rows.filter((r) => r.balance > 0.02);
  if (filter === 'paid') return rows.filter((r) => r.balance <= 0.02);
  return rows;
}

module.exports = {
  monthToPeriod,
  sumTeacherPaidInPeriod,
  paymentStatus,
  countStudentsForTeacher,
  countPaidStudentsForTeacher,
  countStudentsForAssignment,
  countPaidStudentsForAssignment,
  enrichTeacherListRow,
  getTeacherFullDetail,
  monthlyPayrollByTeacher,
  teacherPayrollDashboardStats,
  getTeacherPaymentSummary,
  filterTeacherPayrollRows,
  shortLevel,
};
