import { applyRateChanges, breakdownPaidAmountForSubscription } from './revenue.js';

function round2(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return null;
  return Math.round(x * 100) / 100;
}

function ruleProblem(row) {
  if (!row?.teacher_id) return 'Professeur non affecté';
  const mode = row.remuneration_mode || 'percentage';
  if (mode === 'fixed_per_student') {
    const fixed = row.fixed_amount_per_student ?? row.teacher_amount;
    if (fixed == null || fixed === '' || !Number.isFinite(Number(fixed))) return 'Montant fixe manquant';
    return null;
  }
  if (row.teacher_percentage == null || row.teacher_percentage === '' || !Number.isFinite(Number(row.teacher_percentage))) {
    return 'Pourcentage manquant';
  }
  return null;
}

function ruleLabel(row) {
  const mode = row.remuneration_mode || 'percentage';
  if (mode === 'fixed_per_student') {
    const fixed = row.fixed_amount_per_student ?? row.teacher_amount;
    return `${round2(fixed)} DH par élève payé`;
  }
  return `${round2(row.teacher_percentage)} %`;
}

export function monthToPeriod(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  const start = `${monthStr}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const end = `${monthStr}-${String(lastDay).padStart(2, '0')}`;
  return { period_start: start, period_end: end };
}

function dateInRange(d, start, end) {
  const x = String(d || '').slice(0, 10);
  return x >= String(start).slice(0, 10) && x <= String(end).slice(0, 10);
}

function sumTeacherPaidInPeriod(teacherId, periodStart, periodEnd, teacherPayments) {
  let s = 0;
  for (const tp of teacherPayments || []) {
    if (Number(tp.teacher_id) !== Number(teacherId)) continue;
    const ps = String(tp.period_start || '').slice(0, 10);
    const pe = String(tp.period_end || '').slice(0, 10);
    if (ps >= String(periodStart).slice(0, 10) && pe <= String(periodEnd).slice(0, 10)) {
      s += Number(tp.amount || 0);
    }
  }
  return s;
}

function enrollmentPayable(sub, studentsById) {
  if (!sub) return false;
  if (sub.status && sub.status !== 'active') return false;
  const stu = studentsById?.[sub.student_id] || studentsById?.[Number(sub.student_id)];
  if (stu && stu.status && stu.status !== 'active') return false;
  return true;
}

function paymentsInPeriod(payments, periodStart, periodEnd) {
  return (payments || [])
    .filter((p) => dateInRange(p.payment_date, periodStart, periodEnd))
    .sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
}

function subjectNameFor(subjects, subjectId) {
  const s = (subjects || []).find((x) => x.id === subjectId);
  return s?.name || '';
}

/**
 * @param {object} ctx { payments, subscriptionSubjectsBySubId, subscriptionsById, teachers, levels, subjects, teacherPayments }
 */
export function teacherPayrollSynthesis(periodStart, periodEnd, filters = {}, ctx = {}) {
  const { teacher_id, level_id, subject_id } = filters;
  const {
    payments = [],
    subscriptionSubjectsBySubId = {},
    subscriptionsById = {},
    teachers = [],
    levels = [],
    subjects = [],
    teacherPayments = [],
    studentsById = {},
    rateChanges = [],
  } = ctx;

  const tmap = Object.fromEntries(teachers.map((t) => [t.id, t.full_name]));
  const levelNames = Object.fromEntries(levels.map((l) => [l.id, l.name]));

  const agg = new Map();

  for (const pay of paymentsInPeriod(payments, periodStart, periodEnd)) {
    const sub = subscriptionsById[pay.subscription_id];
    if (!enrollmentPayable(sub, studentsById)) continue;

    const ssRows = applyRateChanges(subscriptionSubjectsBySubId[pay.subscription_id] || [], sub.level_id, pay.payment_date, rateChanges);
    const parts = breakdownPaidAmountForSubscription(ssRows, sub.total_price, pay.amount, pay.allocated_subject_id);

    const lineBySub = new Map(
      ssRows.map((l) => [
        l.subject_id,
        { subject_id: l.subject_id, teacher_id: l.teacher_id, subject_name: subjectNameFor(subjects, l.subject_id) },
      ])
    );

    const levelId = sub.level_id;
    const studentId = sub.student_id;

    for (const part of parts) {
      if (!part.teacher_id) continue;

      const key = `${part.teacher_id}|${part.subject_id}|${levelId}`;
      const ln = lineBySub.get(part.subject_id);
      const subjectName = ln?.subject_name || subjectNameFor(subjects, part.subject_id);

      if (!agg.has(key)) {
        agg.set(key, {
          teacher_id: part.teacher_id,
          subject_id: part.subject_id,
          subject_name: subjectName,
          level_id: levelId,
          total_subject_pool: 0,
          salary_accrued: 0,
          pct_weighted: 0,
          studentIds: new Set(),
        });
      }
      const row = agg.get(key);
      row.total_subject_pool += part.per_subject_pool;
      row.salary_accrued += part.teacher_share;
      row.pct_weighted += part.teacher_percentage * part.per_subject_pool;
      row.studentIds.add(studentId);
    }
  }

  const rowsAll = [];
  for (const row of agg.values()) {
    const effPct = row.total_subject_pool > 0.001 ? row.pct_weighted / row.total_subject_pool : 0;

    rowsAll.push({
      teacher_id: row.teacher_id,
      teacher_name: tmap[row.teacher_id] || '—',
      subject_id: row.subject_id,
      subject_name: row.subject_name,
      level_id: row.level_id,
      level_name: levelNames[row.level_id] || '—',
      student_count: row.studentIds.size,
      total_subject_pool: row.total_subject_pool,
      salary_accrued: row.salary_accrued,
      teacher_percentage: effPct,
    });
  }

  const teacherSalaryTotal = {};
  for (const r of rowsAll) {
    teacherSalaryTotal[r.teacher_id] = (teacherSalaryTotal[r.teacher_id] || 0) + r.salary_accrued;
  }

  const paidPerTeacher = {};
  for (const tid of Object.keys(teacherSalaryTotal)) {
    paidPerTeacher[tid] = sumTeacherPaidInPeriod(Number(tid), periodStart, periodEnd, teacherPayments);
  }

  const rows = rowsAll
    .filter((r) => {
      if (teacher_id && r.teacher_id !== Number(teacher_id)) return false;
      if (level_id && r.level_id !== Number(level_id)) return false;
      if (subject_id && r.subject_id !== Number(subject_id)) return false;
      return true;
    })
    .map((r) => {
      const totSal = teacherSalaryTotal[r.teacher_id] || 0;
      const ratio = totSal > 0 ? r.salary_accrued / totSal : 0;
      const paidAlloc = (paidPerTeacher[r.teacher_id] || 0) * ratio;
      const salaryRounded = Math.round(r.salary_accrued * 100) / 100;
      const paidRounded = Math.round(paidAlloc * 100) / 100;
      return {
        teacher_id: r.teacher_id,
        teacher_name: r.teacher_name,
        subject_id: r.subject_id,
        subject_name: r.subject_name,
        level_id: r.level_id,
        level_name: r.level_name,
        student_count: r.student_count,
        total_subject_amount: Math.round(r.total_subject_pool * 100) / 100,
        teacher_percentage: Math.round(r.teacher_percentage * 100) / 100,
        salary_calculated: salaryRounded,
        paid_out: paidRounded,
        balance: Math.round((salaryRounded - paidRounded) * 100) / 100,
      };
    });

  rows.sort((a, b) => a.teacher_name.localeCompare(b.teacher_name) || a.subject_name.localeCompare(b.subject_name));
  return rows;
}

export function teacherPayrollDetailLines(teacherId, subjectId, levelId, periodStart, periodEnd, ctx = {}) {
  const { payments = [], subscriptionSubjectsBySubId = {}, subscriptionsById = {}, studentsById = {}, rateChanges = [] } = ctx;

  const out = [];
  for (const pay of paymentsInPeriod(payments, periodStart, periodEnd)) {
    const sub = subscriptionsById[pay.subscription_id];
    if (!enrollmentPayable(sub, studentsById) || Number(sub.level_id) !== Number(levelId)) continue;

    const ssRows = applyRateChanges(subscriptionSubjectsBySubId[pay.subscription_id] || [], sub.level_id, pay.payment_date, rateChanges);
    const parts = breakdownPaidAmountForSubscription(ssRows, sub.total_price, pay.amount, pay.allocated_subject_id);
    const stu = studentsById[sub.student_id];

    for (const part of parts) {
      if (part.teacher_id !== Number(teacherId) || part.subject_id !== Number(subjectId)) continue;
      out.push({
        student_id: sub.student_id,
        student_name: stu?.full_name || '—',
        payment_date: pay.payment_date,
        payment_id: pay.id,
        amount_subject_pool: Math.round(part.per_subject_pool * 100) / 100,
        teacher_percentage: part.teacher_percentage,
        teacher_share: Math.round(part.teacher_share * 100) / 100,
      });
    }
  }
  const totalPool = out.reduce((a, r) => a + r.amount_subject_pool, 0);
  const totalSalary = out.reduce((a, r) => a + r.teacher_share, 0);
  return { lines: out, total_subject_pool: totalPool, total_salary: totalSalary };
}

function paymentStatus(accrued, paid) {
  const bal = accrued - paid;
  if (accrued <= 0.01) return 'paye';
  if (paid <= 0.01) return 'non_paye';
  if (bal <= 0.02) return 'paye';
  return 'partiel';
}

function countStudentsForTeacher(teacherId, subscriptionSubjectsBySubId, subscriptionsById, studentsById) {
  const ids = new Set();
  for (const [subId, rows] of Object.entries(subscriptionSubjectsBySubId)) {
    if (!rows.some((r) => Number(r.teacher_id) === Number(teacherId))) continue;
    const sub = subscriptionsById[subId];
    if (!sub || sub.status !== 'active') continue;
    const stu = studentsById[sub.student_id];
    if (!stu || stu.status !== 'active') continue;
    ids.add(sub.student_id);
  }
  return ids.size;
}

function countPaidStudentsForTeacher(teacherId, periodStart, periodEnd, ctx) {
  const { payments = [], subscriptionSubjectsBySubId = {}, subscriptionsById = {}, studentsById = {}, rateChanges = [] } = ctx;
  const studentIds = new Set();
  for (const pay of paymentsInPeriod(payments, periodStart, periodEnd)) {
    const sub = subscriptionsById[pay.subscription_id];
    if (!enrollmentPayable(sub, studentsById)) continue;
    const rows = subscriptionSubjectsBySubId[pay.subscription_id] || [];
    if (rows.some((r) => Number(r.teacher_id) === Number(teacherId))) {
      studentIds.add(sub.student_id);
    }
  }
  return studentIds.size;
}

function monthlyPayrollByTeacher(periodStart, periodEnd, ctx) {
  const synthesis = teacherPayrollSynthesis(periodStart, periodEnd, {}, ctx);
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

  const { teachers = [], subscriptionSubjectsBySubId = {}, subscriptionsById = {}, studentsById = {}, teacherPayments = [] } =
    ctx;
  const rows = [];

  for (const t of teachers) {
    if (t.status !== 'active') continue;
    const agg = map.get(t.id) || {
      teacher_id: t.id,
      teacher_name: t.full_name,
      student_count: countStudentsForTeacher(t.id, subscriptionSubjectsBySubId, subscriptionsById, studentsById),
      collected: 0,
      teacher_share: 0,
    };
    const paid = sumTeacherPaidInPeriod(t.id, periodStart, periodEnd, teacherPayments);
    const share = Math.round(agg.teacher_share * 100) / 100;
    const paidR = Math.round(paid * 100) / 100;
    const balance = Math.round((share - paidR) * 100) / 100;
    const levelNames = agg.levels ? [...agg.levels].join(', ') : '';
    const subjectNames = agg.subjects ? [...agg.subjects].join(', ') : '';
    const paidStudentCount = countPaidStudentsForTeacher(t.id, periodStart, periodEnd, ctx);
    rows.push({
      teacher_id: t.id,
      teacher_name: t.full_name,
      student_count: agg.student_count,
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

function teacherPayrollDashboardStats(periodStart, periodEnd, ctx) {
  const rows = monthlyPayrollByTeacher(periodStart, periodEnd, ctx);
  const activeTeachers = (ctx.teachers || []).filter((t) => t.status === 'active').length;
  const remainingRows = rows.filter((r) => r.balance > 0.02);
  const totalDue = remainingRows.reduce((s, r) => s + r.balance, 0);
  const fullyPaid = rows.filter((r) => r.balance <= 0.02).length;
  return {
    active_teachers: activeTeachers,
    total_to_pay: Math.round(totalDue * 100) / 100,
    teachers_paid: fullyPaid,
    teachers_remaining: remainingRows.length,
  };
}

/**
 * Parts professeurs du mois, à partir des paiements encaissés.
 * student_count = élèves distincts ayant payé (pas les inscrits, pas une fois par matière).
 * Une règle absente est une erreur : elle n'invente ni 0 ni 50 %.
 */
export function buildSalaryBoard(monthStr, ctx = {}) {
  const month = monthStr || new Date().toISOString().slice(0, 7);
  const { period_start, period_end } = monthToPeriod(month);
  const {
    payments = [],
    subscriptionSubjectsBySubId = {},
    subscriptionsById = {},
    teachers = [],
    levels = [],
    subjects = [],
    studentsById = {},
    rateChanges = [],
    teacherPayments = [],
  } = ctx;
  const teacherName = Object.fromEntries(teachers.map((t) => [Number(t.id), t.full_name]));
  const levelName = Object.fromEntries(levels.map((l) => [Number(l.id), l.name]));
  const subjectName = Object.fromEntries(subjects.map((s) => [Number(s.id), s.name]));
  const byTeacher = new Map();
  const errors = [];

  function bucket(teacherId) {
    const id = Number(teacherId);
    if (!byTeacher.has(id)) {
      byTeacher.set(id, {
        teacher_id: id,
        teacher_name: teacherName[id] || `Professeur ${id}`,
        studentIds: new Set(),
        lines: [],
      });
    }
    return byTeacher.get(id);
  }

  for (const pay of paymentsInPeriod(payments, period_start, period_end)) {
    const sub = subscriptionsById[pay.subscription_id];
    if (!enrollmentPayable(sub, studentsById)) continue;
    const ssRows = applyRateChanges(subscriptionSubjectsBySubId[pay.subscription_id] || [], sub.level_id, pay.payment_date, rateChanges);
    const stu = studentsById[sub.student_id];
    const studentName = stu?.full_name || 'Élève';
    const level = levelName[Number(sub.level_id)] || '—';
    if (!ssRows.length) {
      errors.push({
        student_name: studentName,
        level_name: level,
        subject_name: '—',
        payment_id: pay.id,
        message: 'Aucune matière sur cet encaissement : part professeur non calculée',
      });
      continue;
    }
    const parts = breakdownPaidAmountForSubscription(ssRows, sub.total_price, pay.amount, pay.allocated_subject_id);
    // Associer chaque part à SA matière (un supplément ne concerne qu'une matière)
    parts.forEach((part) => {
      const row = ssRows.find((r) => Number(r.subject_id) === Number(part.subject_id)) || {};
      const subject = subjectName[Number(row.subject_id)] || 'Matière';
      const problem = ruleProblem(row);
      if (problem || !Number.isFinite(Number(part?.teacher_share))) {
        errors.push({
          student_name: studentName,
          level_name: level,
          subject_name: subject,
          payment_id: pay.id,
          message: problem || 'Calcul impossible',
        });
        return;
      }
      const share = round2(part.teacher_share);
      const pool = round2(part.per_subject_pool);
      if (share == null || pool == null) {
        errors.push({
          student_name: studentName,
          level_name: level,
          subject_name: subject,
          payment_id: pay.id,
          message: 'Montant illisible',
        });
        return;
      }
      const card = bucket(part.teacher_id);
      card.studentIds.add(Number(sub.student_id));
      card.lines.push({
        student_id: Number(sub.student_id),
        student_name: studentName,
        level_name: level,
        subject_name: subject,
        payment_id: pay.id,
        payment_date: String(pay.payment_date || '').slice(0, 10),
        subject_pool: pool,
        rule: ruleLabel(row),
        teacher_share: share,
      });
    });
  }

  const cards = [...byTeacher.values()]
    .map((card) => {
      const amount = round2(card.lines.reduce((s, line) => s + line.teacher_share, 0));
      const paid = round2(sumTeacherPaidInPeriod(card.teacher_id, period_start, period_end, teacherPayments)) || 0;
      const remaining = round2(Math.max(0, amount - paid)) || 0;
      return {
        teacher_id: card.teacher_id,
        teacher_name: card.teacher_name,
        amount,
        paid,
        remaining,
        status: remaining <= 0.01 ? 'paye' : paid > 0.01 ? 'partiel' : 'a_payer',
        student_count: card.studentIds.size,
        lines: card.lines,
      };
    })
    .filter((card) => card.lines.length > 0)
    .sort((a, b) => b.amount - a.amount || a.teacher_name.localeCompare(b.teacher_name, 'fr'));

  const total = round2(cards.reduce((s, card) => s + card.amount, 0)) ?? 0;
  return {
    month,
    period_start,
    period_end,
    total,
    total_paid: round2(cards.reduce((s, card) => s + card.paid, 0)) ?? 0,
    total_remaining: round2(cards.reduce((s, card) => s + card.remaining, 0)) ?? 0,
    student_count_meaning: 'eleves_ayant_paye',
    cards,
    errors,
  };
}

export function getTeacherPaymentSummary(monthStr, ctx = {}) {
  const month = monthStr || new Date().toISOString().slice(0, 7);
  const { period_start, period_end } = monthToPeriod(month);
  const rows = monthlyPayrollByTeacher(period_start, period_end, ctx);
  const stats = teacherPayrollDashboardStats(period_start, period_end, ctx);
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