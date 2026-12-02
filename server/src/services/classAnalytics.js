const { db } = require('../db/database');
const { roundMoney } = require('./money');
const { formatRemunerationLabel, resolveTeacherRate, computeTeacherShare, MISSING_RATE_LABEL } = require('./teacherRates');
const { todayStr } = require('./alertService');
const { getClassPaymentTracking, trackingByStudentId } = require('./classPaymentTracking');

/**
 * Synthèse par classe / niveau pour une période mensuelle.
 */
function getClassSynthesis(levelId, monthStr) {
  const level = db.prepare(`SELECT * FROM levels WHERE id = ?`).get(levelId);
  if (!level) return null;

  const today = todayStr();
  const tracking = getClassPaymentTracking(levelId, monthStr, { today, dbConn: db });
  const byStudent = trackingByStudentId(tracking);

  const activeSubs = db
    .prepare(
      `SELECT sub.*, s.full_name, s.student_phone, s.id AS student_id
       FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       WHERE sub.level_id = ? AND sub.status = 'active' AND s.status = 'active'
         AND COALESCE(s.continuation_status, 'continuing') != 'stopped'`
    )
    .all(levelId);

  const uniqueStudents = new Set(activeSubs.map((s) => s.student_id));
  let expectedTotal = 0;
  let collectedTotal = 0;
  let totalTeacherShare = 0;

  const studentsBilling = (tracking?.students || []).map((st) => {
    expectedTotal += st.expected_this_month;
    collectedTotal += st.paid_this_month;
    return {
      student_id: st.student_id,
      full_name: st.full_name,
      phone: st.phone,
      subscription_id: st.subscription_id,
      monthly_price: st.monthly_price,
      paid_this_month: st.paid_this_month,
      remaining_this_month: st.remaining_this_month,
      payment_status: st.payment_status,
      payment_date: st.payment_date,
      amount_due: st.amount_due,
      days_late: st.days_late,
      bucket: st.bucket,
      due_date: st.due_date,
    };
  });

  const subjectRows = db
    .prepare(
      `SELECT DISTINCT subj.id, subj.name, t.id AS teacher_id, t.full_name AS teacher_name,
              ts.percentage_override, ts.remuneration_mode, ts.fixed_amount_per_student, ts.notes,
              t.default_percentage
       FROM level_subjects ls
       JOIN subjects subj ON subj.id = ls.subject_id
       LEFT JOIN teacher_subjects ts ON ts.level_id = ls.level_id AND ts.subject_id = ls.subject_id
       LEFT JOIN teachers t ON t.id = ts.teacher_id AND t.status = 'active'
       WHERE ls.level_id = ?
       ORDER BY subj.name`
    )
    .all(levelId);

  const packValidation = require('./packPricing').getPackValidationForLevel(levelId);

  const subjects = subjectRows.map((sr) => {
    const resolved = resolveTeacherRate(levelId, sr.id);
    const mode = resolved.defined ? resolved.mode : sr.remuneration_mode || 'fixed_per_student';
    const pct =
      resolved.mode === 'percentage' && resolved.percentage != null
        ? resolved.percentage
        : sr.percentage_override != null
          ? sr.percentage_override
          : sr.default_percentage || 50;
    const fixedRate = resolved.defined && resolved.mode === 'fixed_per_student' ? roundMoney(resolved.amount) : null;
    const needsRate = Boolean(sr.teacher_id) && !resolved.defined;

    const enrolled = db
      .prepare(
        `SELECT COUNT(DISTINCT sub.student_id) AS c
         FROM subscription_subjects ss
         JOIN subscriptions sub ON sub.id = ss.subscription_id
         JOIN students st ON st.id = sub.student_id
         WHERE ss.subject_id = ? AND sub.level_id = ? AND sub.status = 'active' AND st.status = 'active'
           AND COALESCE(st.continuation_status, 'continuing') != 'stopped'`
      )
      .get(sr.id, levelId);

    const studentIds = db
      .prepare(
        `SELECT DISTINCT sub.student_id, sub.id AS subscription_id, sub.total_price, sub.payment_status,
                s.full_name, s.student_phone, sub.due_date
         FROM subscription_subjects ss
         JOIN subscriptions sub ON sub.id = ss.subscription_id
         JOIN students s ON s.id = sub.student_id
         WHERE ss.subject_id = ? AND sub.level_id = ? AND sub.status = 'active' AND s.status = 'active'
           AND COALESCE(s.continuation_status, 'continuing') != 'stopped'`
      )
      .all(sr.id, levelId);

    let paidStudents = 0;
    let unpaidStudents = 0;
    let overdueStudents = 0;
    let subjectExpected = 0;
    let subjectCollected = 0;
    let teacherShare = 0;

    for (const st of studentIds) {
      const monthly = roundMoney(st.total_price);
      const nSubjects = db
        .prepare(`SELECT COUNT(*) AS c FROM subscription_subjects WHERE subscription_id = ?`)
        .get(st.subscription_id).c;
      const alloc = roundMoney(monthly / nSubjects);
      subjectExpected += alloc;

      const tracked = byStudent.get(st.student_id);
      const paidAmt = tracked ? tracked.paid_this_month : 0;
      const subjectPaid = roundMoney((paidAmt / monthly) * alloc || 0);
      if (tracked?.bucket === 'paid') paidStudents++;
      else if (tracked?.bucket === 'overdue_over_month') overdueStudents++;
      else unpaidStudents++;
      subjectCollected += subjectPaid;

      const payRatio = monthly > 0.001 ? paidAmt / monthly : 0;
      teacherShare += computeTeacherShare(resolved, { alloc, payRatio });
    }

    const teacherDue = roundMoney(teacherShare);
    const collected = roundMoney(subjectCollected);
    const subjectStudents = studentIds.map((st) => {
      const monthlySt = roundMoney(st.total_price);
      const nSubj = db
        .prepare(`SELECT COUNT(*) AS c FROM subscription_subjects WHERE subscription_id = ?`)
        .get(st.subscription_id).c;
      const alloc = roundMoney(monthlySt / nSubj);
      const tracked = byStudent.get(st.student_id);
      const paidAmtSt = tracked ? tracked.paid_this_month : 0;
      const subjectPaidSt = roundMoney((paidAmtSt / monthlySt) * alloc || 0);
      const payRatioSt = monthlySt > 0.001 ? paidAmtSt / monthlySt : 0;

      return {
        student_id: st.student_id,
        full_name: st.full_name,
        phone: st.student_phone,
        monthly_price: st.total_price,
        paid_this_month: paidAmtSt,
        paid_amount: tracked?.paid_amount || paidAmtSt,
        payment_date: tracked?.payment_date || null,
        amount_due: tracked?.amount_due || 0,
        days_late: tracked?.days_late || 0,
        bucket: tracked?.bucket || 'unpaid',
        subject_allocated: alloc,
        subject_paid: subjectPaidSt,
        teacher_share: computeTeacherShare(resolved, { alloc, payRatio: payRatioSt }),
        payment_status: tracked?.payment_status || 'non_paye',
        due_date: tracked?.due_date || st.due_date,
        last_payment: tracked?.payment_date
          ? { payment_date: tracked.payment_date, amount: tracked.paid_amount }
          : db
              .prepare(
                `SELECT payment_date, amount FROM payments WHERE subscription_id = ? ORDER BY payment_date DESC LIMIT 1`
              )
              .get(st.subscription_id),
      };
    });

    return {
      subject_id: sr.id,
      subject_name: sr.name,
      teacher_id: sr.teacher_id,
      teacher_name: sr.teacher_name || 'Non assigné',
      remuneration_mode: mode,
      teacher_percentage: mode === 'percentage' ? pct : null,
      fixed_amount_per_student: fixedRate,
      assignment_notes: sr.notes || resolved.mention || null,
      needs_rate: needsRate,
      remuneration_label: needsRate
        ? MISSING_RATE_LABEL
        : formatRemunerationLabel(mode, fixedRate, pct, sr.notes || resolved.mention),
      enrolled_count: enrolled?.c || 0,
      paid_count: paidStudents,
      fully_paid_count: paidStudents,
      unpaid_count: unpaidStudents + overdueStudents,
      unpaid_current_count: unpaidStudents,
      overdue_over_month_count: overdueStudents,
      teacher_due: teacherDue,
      expected_amount: roundMoney(subjectExpected),
      collected_amount: collected,
      remaining_amount: roundMoney(Math.max(0, subjectExpected - collected)),
      collection_rate: subjectExpected > 0 ? roundMoney((collected / subjectExpected) * 100) : 0,
      teacher_share: teacherDue,
      school_share: roundMoney(Math.max(0, collected - teacherDue)),
      students: subjectStudents,
      payment_lists: {
        paid: subjectStudents.filter((s) => s.bucket === 'paid'),
        unpaid: subjectStudents.filter((s) => s.bucket === 'unpaid'),
        overdue_over_month: subjectStudents.filter((s) => s.bucket === 'overdue_over_month'),
      },
    };
  });

  for (const subj of subjects) {
    totalTeacherShare += subj.teacher_share;
  }

  const teacherCount = db
    .prepare(
      `SELECT COUNT(DISTINCT teacher_id) AS c FROM teacher_subjects
       WHERE level_id = ? AND teacher_id IS NOT NULL`
    )
    .get(levelId).c;

  return {
    level,
    month: monthStr.slice(0, 7),
    pack_validation: packValidation,
    payment_lists: tracking
      ? {
          paid: tracking.paid,
          unpaid: tracking.unpaid,
          overdue_over_month: tracking.overdue_over_month,
        }
      : { paid: [], unpaid: [], overdue_over_month: [] },
    summary: {
      total_students: uniqueStudents.size,
      paid_students: tracking?.summary.paid_students || 0,
      unpaid_students: tracking?.summary.unpaid_students || 0,
      unpaid_current: tracking?.summary.unpaid_current || 0,
      overdue_over_month: tracking?.summary.overdue_over_month || 0,
      late_students: tracking?.summary.overdue_over_month || 0,
      partial_students: studentsBilling.filter((s) => s.payment_status === 'partiel').length,
      expected_total: roundMoney(expectedTotal),
      collected_total: roundMoney(collectedTotal),
      remaining_total: roundMoney(Math.max(0, expectedTotal - collectedTotal)),
      collection_rate: expectedTotal > 0 ? roundMoney((collectedTotal / expectedTotal) * 100) : 0,
      teacher_share_total: roundMoney(totalTeacherShare),
      school_share_total: roundMoney(Math.max(0, collectedTotal - totalTeacherShare)),
      subject_count: subjects.length,
      teacher_count: teacherCount,
    },
    subjects,
    students: studentsBilling,
  };
}

module.exports = { getClassSynthesis };
