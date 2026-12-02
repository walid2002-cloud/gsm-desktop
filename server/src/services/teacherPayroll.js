const { db } = require('../db/database');
const { breakdownPaidAmountForSubscription } = require('./revenue');

/**
 * Synthèse versements profs : agrège les paiements élèves sur la période,
 * ventilés par matière (poids subject_amount) puis part prof.
 */
function teacherPayrollSynthesis(periodStart, periodEnd, filters = {}) {
  const { teacher_id, level_id, subject_id } = filters;
  const payments = db
    .prepare(
      `SELECT p.id, p.amount, p.payment_date, p.subscription_id,
              sub.student_id, sub.level_id, sub.total_price AS sub_total
       FROM payments p
       JOIN subscriptions sub ON sub.id = p.subscription_id
       WHERE date(p.payment_date) >= date(?) AND date(p.payment_date) <= date(?)
       ORDER BY p.id`
    )
    .all(periodStart, periodEnd);

  const agg = new Map();

  for (const pay of payments) {
    const parts = breakdownPaidAmountForSubscription(pay.subscription_id, pay.amount);
    const lines = db
      .prepare(
        `SELECT ss.subject_id, ss.teacher_id, subj.name AS subject_name
         FROM subscription_subjects ss
         JOIN subjects subj ON subj.id = ss.subject_id
         WHERE ss.subscription_id = ?`
      )
      .all(pay.subscription_id);

    const lineBySub = new Map(lines.map((l) => [l.subject_id, l]));

    for (const part of parts) {
      if (!part.teacher_id) continue;

      const key = `${part.teacher_id}|${part.subject_id}|${pay.level_id}`;
      const ln = lineBySub.get(part.subject_id);
      const subjectName = ln?.subject_name || '';

      const poolOnLine = part.per_subject_pool;
      if (!agg.has(key)) {
        agg.set(key, {
          teacher_id: part.teacher_id,
          subject_id: part.subject_id,
          subject_name: subjectName,
          level_id: pay.level_id,
          total_subject_pool: 0,
          salary_accrued: 0,
          pct_weighted: 0,
          studentIds: new Set(),
        });
      }
      const row = agg.get(key);
      row.total_subject_pool += poolOnLine;
      row.salary_accrued += part.teacher_share;
      row.pct_weighted += part.teacher_percentage * poolOnLine;
      row.studentIds.add(pay.student_id);
    }
  }

  const levelNames = {};
  db.prepare(`SELECT id, name FROM levels`)
    .all()
    .forEach((l) => {
      levelNames[l.id] = l.name;
    });

  const teachers = db.prepare(`SELECT id, full_name FROM teachers`).all();
  const tmap = Object.fromEntries(teachers.map((t) => [t.id, t.full_name]));

  const rowsAll = [];
  for (const row of agg.values()) {
    const effPct =
      row.total_subject_pool > 0.001 ? row.pct_weighted / row.total_subject_pool : 0;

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
  const { sumTeacherPaidInPeriod } = require('./teacherStats');
  for (const tid of Object.keys(teacherSalaryTotal)) {
    paidPerTeacher[tid] = sumTeacherPaidInPeriod(Number(tid), periodStart, periodEnd);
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

/**
 * Lignes détail pour un prof + matière + niveau sur une période (élèves / montants).
 */
function teacherPayrollDetailLines(teacherId, subjectId, levelId, periodStart, periodEnd) {
  const payments = db
    .prepare(
      `SELECT p.id, p.amount, p.payment_date, p.subscription_id, sub.student_id, sub.total_price
       FROM payments p
       JOIN subscriptions sub ON sub.id = p.subscription_id
       WHERE date(p.payment_date) >= date(?) AND date(p.payment_date) <= date(?)
         AND sub.level_id = ?`
    )
    .all(periodStart, periodEnd, levelId);

  const out = [];
  for (const pay of payments) {
    const parts = breakdownPaidAmountForSubscription(pay.subscription_id, pay.amount);
    const stu = db.prepare(`SELECT full_name FROM students WHERE id = ?`).get(pay.student_id);
    for (const part of parts) {
      if (part.teacher_id !== Number(teacherId) || part.subject_id !== Number(subjectId)) continue;
      out.push({
        student_id: pay.student_id,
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

module.exports = { teacherPayrollSynthesis, teacherPayrollDetailLines };
