const fs = require('fs');
const path = require('path');
const { db } = require('../db/database');
const { roundMoney } = require('./money');
const { getClassSynthesis } = require('./classAnalytics');
const { getClassPaymentTracking } = require('./classPaymentTracking');
const { getPaymentAlertStatus, todayStr } = require('./alertService');
const { getTeacherFullDetail, monthToPeriod, shortLevel } = require('./teacherStats');
const { breakdownPaidAmountForSubscription } = require('./revenue');
const { formatRemunerationLabel, resolveTeacherRate, MISSING_RATE_LABEL } = require('./teacherRates');

const SCHOOL_NAME = 'GSM Sidi Moumen';

const PAY_LABEL = {
  paye: 'Payé',
  partiel: 'Partiellement payé',
  non_paye: 'Non payé',
  en_retard: 'En retard',
};

function formatDateFr(iso) {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('fr-FR');
}

function formatMonthLabel(monthStr) {
  if (!monthStr) return '—';
  const [y, m] = String(monthStr).slice(0, 7).split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

function schoolYearFromMonth(monthStr) {
  const [y, m] = String(monthStr).slice(0, 7).split('-').map(Number);
  if (m >= 9) return `${y}-${y + 1}`;
  return `${y - 1}-${y}`;
}

function sanitizeFilePart(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 48);
}

function getLogoDataUri() {
  // `report-logo.png` est la déclinaison compacte du logo GSM, taillée pour l'embarquer en base64.
  const candidates = [
    path.join(__dirname, '..', '..', '..', 'client', 'src', 'assets', 'gsm-logo-sm.png'),
    path.join(__dirname, '..', '..', '..', 'client', 'src', 'assets', 'gsm-logo.png'),
    path.join(__dirname, '..', '..', '..', 'build', 'report-logo.png'),
    path.join(__dirname, '..', '..', 'build', 'report-logo.png'),
    path.join(__dirname, '..', '..', '..', 'build', 'icon.png'),
    path.join(__dirname, '..', '..', 'build', 'icon.png'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const buf = fs.readFileSync(p);
        // Logo PNG complet (~170 Ko) gonfle le HTML et bloque l'IPC Electron — on l'omet.
        if (buf.length > 80_000) return null;
        return `data:image/png;base64,${buf.toString('base64')}`;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

function paymentLabel(status) {
  return PAY_LABEL[status] || status || '—';
}

function mapTrackingLists(tracking) {
  if (!tracking) return { paid: [], unpaid: [], overdue_over_month: [] };
  return {
    paid: (tracking.paid || []).map((s) => ({
      full_name: s.full_name,
      paid_amount: s.paid_amount,
      payment_date: s.payment_date,
      payment_date_label: formatDateFr(s.payment_date),
    })),
    unpaid: (tracking.unpaid || []).map((s) => ({
      full_name: s.full_name,
      amount_due: s.amount_due,
      due_date: s.due_date,
      due_date_label: formatDateFr(s.due_date),
    })),
    overdue_over_month: (tracking.overdue_over_month || []).map((s) => ({
      full_name: s.full_name,
      amount_due: s.amount_due,
      due_date: s.due_date,
      due_date_label: formatDateFr(s.due_date),
      days_late: s.days_late,
    })),
  };
}

function getClassReportDataCurrent(levelId, monthStr, filters = {}) {
  const month = (monthStr || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const level = db.prepare(`SELECT * FROM levels WHERE id = ?`).get(Number(levelId));
  if (!level) return null;
  const subjectId = filters.subject_id ? Number(filters.subject_id) : null;

  const today = todayStr();
  const activeSubs = db
    .prepare(
      `SELECT sub.*, s.full_name, s.student_phone, s.id AS student_id
       FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       WHERE sub.level_id = ? AND sub.status = 'active' AND s.status = 'active'
       ORDER BY s.full_name COLLATE NOCASE`
    )
    .all(Number(levelId));

  let paidCount = 0;
  let lateCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;

  const students = activeSubs.map((sub) => {
    const st = getPaymentAlertStatus(sub, today, db);
    let paymentStatus = st.paymentStatus;
    if (st.status === 'paid') {
      paidCount++;
      paymentStatus = 'paye';
    } else if (st.status === 'overdue') {
      lateCount++;
      if (st.isPartial) partialCount++;
      paymentStatus = st.isPartial ? 'partiel' : 'en_retard';
    } else if (st.isPartial) {
      partialCount++;
      unpaidCount++;
      paymentStatus = 'partiel';
    } else {
      unpaidCount++;
      paymentStatus = 'non_paye';
    }

    const subjNames = db
      .prepare(
        `SELECT GROUP_CONCAT(subj.name, ', ') AS names
         FROM subscription_subjects ss
         JOIN subjects subj ON subj.id = ss.subject_id
         WHERE ss.subscription_id = ?`
      )
      .get(sub.id)?.names;

    return {
      full_name: sub.full_name,
      phone: sub.student_phone || '—',
      subjects: subjNames || '—',
      monthly_price: roundMoney(sub.total_price),
      payment_status: paymentStatus,
      payment_label: paymentLabel(paymentStatus),
      due_date: sub.due_date,
    };
  });

  const subjectRows = db
    .prepare(
      `SELECT DISTINCT subj.id, subj.name, t.full_name AS teacher_name
       FROM level_subjects ls
       JOIN subjects subj ON subj.id = ls.subject_id
       LEFT JOIN teacher_subjects ts ON ts.level_id = ls.level_id AND ts.subject_id = ls.subject_id
       LEFT JOIN teachers t ON t.id = ts.teacher_id AND t.status = 'active'
       WHERE ls.level_id = ?
       ORDER BY subj.name`
    )
    .all(Number(levelId));

  const subjects = subjectRows.map((sr) => {
    const enrolled = db
      .prepare(
        `SELECT DISTINCT sub.id AS subscription_id, sub.total_price, sub.due_date,
                sub.billing_period_start, sub.start_date, sub.paid_amount
         FROM subscription_subjects ss
         JOIN subscriptions sub ON sub.id = ss.subscription_id
         JOIN students st ON st.id = sub.student_id
         WHERE ss.subject_id = ? AND sub.level_id = ? AND sub.status = 'active' AND st.status = 'active'`
      )
      .all(sr.id, Number(levelId));

    let paidStudents = 0;
    for (const row of enrolled) {
      const st = getPaymentAlertStatus(row, today, db);
      if (st.status === 'paid') paidStudents++;
    }

    const enrolledCount = enrolled.length;
    return {
      subject_name: sr.name,
      teacher_name: sr.teacher_name || 'Non assigné',
      enrolled_count: enrolledCount,
      paid_count: paidStudents,
      unpaid_count: Math.max(0, enrolledCount - paidStudents),
    };
  });

  const teacherCount = db
    .prepare(
      `SELECT COUNT(DISTINCT teacher_id) AS c FROM teacher_subjects
       WHERE level_id = ? AND teacher_id IS NOT NULL`
    )
    .get(Number(levelId)).c;

  const tracking = getClassPaymentTracking(level.id, month, { subjectId, today });
  const lists = mapTrackingLists(tracking);
  const scopeLabel = subjectNameFor(level.id, subjectId);

  return {
    type: 'class',
    school_name: SCHOOL_NAME,
    generated_at: new Date().toISOString(),
    level: { id: level.id, name: level.name },
    month,
    mode: 'current',
    period_label: `État au ${formatDateFr(today)}`,
    school_year: schoolYearFromMonth(month),
    scope_label: scopeLabel,
    summary: {
      total_students: tracking?.summary.total_students ?? students.length,
      paid_students: tracking?.summary.paid_students ?? paidCount,
      late_students: tracking?.summary.overdue_over_month ?? lateCount,
      partial_students: partialCount,
      unpaid_students: tracking?.summary.unpaid_students ?? unpaidCount,
      unpaid_current: tracking?.summary.unpaid_current ?? 0,
      overdue_over_month: tracking?.summary.overdue_over_month ?? 0,
      subject_count: subjects.length,
      teacher_count: teacherCount,
    },
    students,
    subjects,
    payment_lists: lists,
    landscape: (tracking?.summary.total_students || students.length) > 18,
    filename: `GSM_${sanitizeFilePart(shortLevel(level.name) || level.name)}${scopeLabel ? `_${sanitizeFilePart(scopeLabel)}` : ''}_Etat_${sanitizeFilePart(formatDateFr(today))}.pdf`,
  };
}

function subjectNameFor(levelId, subjectId) {
  if (!subjectId) return '';
  const row = db
    .prepare(
      `SELECT subj.name FROM subjects subj
       JOIN level_subjects ls ON ls.subject_id = subj.id
       WHERE ls.level_id = ? AND subj.id = ?`
    )
    .get(Number(levelId), Number(subjectId));
  return row?.name || '';
}

function getClassReportData(levelId, monthStr, mode = 'month', filters = {}) {
  if (mode === 'current') return getClassReportDataCurrent(levelId, monthStr, filters);

  const month = (monthStr || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const subjectId = filters.subject_id ? Number(filters.subject_id) : null;
  const synthesis = getClassSynthesis(Number(levelId), month);
  if (!synthesis) return null;

  const partialCount = synthesis.students.filter((s) => s.payment_status === 'partiel').length;

  const students = synthesis.students.map((s) => {
    const subjNames = db
      .prepare(
        `SELECT GROUP_CONCAT(subj.name, ', ') AS names
         FROM subscription_subjects ss
         JOIN subjects subj ON subj.id = ss.subject_id
         WHERE ss.subscription_id = ?`
      )
      .get(s.subscription_id)?.names;

    return {
      full_name: s.full_name,
      phone: s.phone || '—',
      subjects: subjNames || '—',
      monthly_price: s.monthly_price,
      payment_status: s.payment_status,
      payment_label: paymentLabel(s.payment_status),
      due_date: s.due_date,
    };
  });

  const subjects = synthesis.subjects.map((sub) => ({
    subject_name: sub.subject_name,
    teacher_name: sub.teacher_name || 'Non assigné',
    enrolled_count: sub.enrolled_count,
    paid_count: sub.fully_paid_count ?? sub.paid_count,
    unpaid_count: Math.max(0, (sub.enrolled_count || 0) - (sub.fully_paid_count ?? sub.paid_count)),
  }));

  const periodLabel =
    mode === 'current' ? `État au ${formatDateFr(todayStr())}` : formatMonthLabel(month);

  const tracking = getClassPaymentTracking(synthesis.level.id, month, { subjectId });
  const lists = mapTrackingLists(tracking);
  const scopeLabel = subjectNameFor(synthesis.level.id, subjectId);
  const summarySource = tracking?.summary || synthesis.summary;

  return {
    type: 'class',
    school_name: SCHOOL_NAME,
    generated_at: new Date().toISOString(),
    level: { id: synthesis.level.id, name: synthesis.level.name },
    month,
    mode,
    period_label: periodLabel,
    school_year: schoolYearFromMonth(month),
    scope_label: scopeLabel,
    summary: {
      total_students: summarySource.total_students,
      paid_students: summarySource.paid_students,
      late_students: summarySource.overdue_over_month ?? summarySource.late_students ?? 0,
      partial_students: partialCount,
      unpaid_students: summarySource.unpaid_students,
      unpaid_current: summarySource.unpaid_current ?? 0,
      overdue_over_month: summarySource.overdue_over_month ?? 0,
      subject_count: synthesis.summary.subject_count,
      teacher_count: synthesis.summary.teacher_count,
    },
    students,
    subjects,
    payment_lists: lists,
    landscape: (summarySource.total_students || students.length) > 22,
    filename: `GSM_${sanitizeFilePart(shortLevel(synthesis.level.name) || synthesis.level.name)}${scopeLabel ? `_${sanitizeFilePart(scopeLabel)}` : ''}_${sanitizeFilePart(formatMonthLabel(month))}.pdf`,
  };
}

function buildTeacherStudentSections(teacherId, periodStart, periodEnd) {
  const assigns = db
    .prepare(
      `SELECT ts.*, l.name AS level_name, s.name AS subject_name, t.default_percentage
       FROM teacher_subjects ts
       JOIN levels l ON l.id = ts.level_id
       JOIN subjects s ON s.id = ts.subject_id
       JOIN teachers t ON t.id = ts.teacher_id
       WHERE ts.teacher_id = ?
       ORDER BY l.name, s.name`
    )
    .all(teacherId);

  return assigns.map((a) => {
    const resolved = resolveTeacherRate(a.level_id, a.subject_id);
    const pct =
      resolved.mode === 'percentage' && resolved.percentage != null
        ? resolved.percentage
        : a.percentage_override != null
          ? a.percentage_override
          : a.default_percentage;
    const fixed = resolved.defined && resolved.mode === 'fixed_per_student' ? resolved.amount : null;
    const mode = resolved.defined ? resolved.mode : a.remuneration_mode || 'percentage';
    const rateLabel = resolved.defined
      ? formatRemunerationLabel(mode, fixed, pct, a.notes || resolved.mention)
      : MISSING_RATE_LABEL;

    const enrolled = db
      .prepare(
        `SELECT DISTINCT sub.id AS subscription_id, sub.total_price, sub.due_date,
                st.full_name, l.name AS level_name, subj.name AS subject_name
         FROM subscription_subjects ss
         JOIN subscriptions sub ON sub.id = ss.subscription_id
         JOIN students st ON st.id = sub.student_id
         JOIN levels l ON l.id = sub.level_id
         JOIN subjects subj ON subj.id = ss.subject_id
         WHERE ss.teacher_id = ? AND sub.level_id = ? AND ss.subject_id = ?
           AND sub.status = 'active' AND st.status = 'active'
         ORDER BY st.full_name COLLATE NOCASE`
      )
      .all(teacherId, a.level_id, a.subject_id);

    let paidStudents = 0;
    const students = enrolled.map((st) => {
      const monthly = roundMoney(st.total_price);
      const nSubj =
        db.prepare(`SELECT COUNT(*) AS c FROM subscription_subjects WHERE subscription_id = ?`).get(st.subscription_id)
          ?.c || 1;
      const subjectAlloc = roundMoney(monthly / nSubj);

      const monthPay = db
        .prepare(
          `SELECT COALESCE(SUM(amount),0) AS s FROM payments
           WHERE subscription_id = ? AND date(payment_date) BETWEEN date(?) AND date(?)`
        )
        .get(st.subscription_id, periodStart, periodEnd);
      const paidAmt = roundMoney(monthPay?.s || 0);

      let payStatus = 'non_paye';
      if (paidAmt >= monthly - 0.01) {
        payStatus = 'paye';
        paidStudents++;
      } else if (paidAmt > 0) {
        payStatus = 'partiel';
      }

      const breakdown = breakdownPaidAmountForSubscription(st.subscription_id, paidAmt);
      const line = breakdown.find((b) => b.subject_id === a.subject_id);
      const teacherAmount = line ? roundMoney(line.teacher_share) : 0;

      return {
        full_name: st.full_name,
        level_name: st.level_name,
        subject_name: st.subject_name,
        monthly_price: monthly,
        subject_amount: subjectAlloc,
        payment_status: payStatus,
        payment_label: paymentLabel(payStatus),
        teacher_amount: teacherAmount,
      };
    });

    return {
      level_id: a.level_id,
      subject_id: a.subject_id,
      level_name: a.level_name,
      subject_name: a.subject_name,
      rate_label: rateLabel,
      student_count: enrolled.length,
      paid_student_count: paidStudents,
      unpaid_student_count: Math.max(0, enrolled.length - paidStudents),
      students,
    };
  });
}

function getTeacherReportData(teacherId, monthStr, filters = {}) {
  const month = (monthStr || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const { period_start, period_end } = monthToPeriod(month);
  const detail = getTeacherFullDetail(Number(teacherId), period_start, period_end);
  if (!detail?.teacher) return null;

  const levelId = filters.level_id ? Number(filters.level_id) : null;
  const subjectId = filters.subject_id ? Number(filters.subject_id) : null;

  let sections = buildTeacherStudentSections(Number(teacherId), period_start, period_end);
  if (levelId) sections = sections.filter((s) => Number(s.level_id) === levelId);
  if (subjectId) sections = sections.filter((s) => Number(s.subject_id) === subjectId);

  let paidTotal = 0;
  let unpaidTotal = 0;
  let listedStudents = 0;
  for (const sec of sections) {
    const tr = getClassPaymentTracking(sec.level_id, month, { subjectId: sec.subject_id });
    sec.payment_lists = mapTrackingLists(tr);
    if (tr) {
      sec.paid_student_count = tr.summary.paid_students;
      sec.unpaid_student_count = tr.summary.unpaid_students;
      sec.student_count = tr.summary.total_students;
    }
    paidTotal += sec.paid_student_count;
    unpaidTotal += sec.unpaid_student_count;
    listedStudents += sec.student_count;
  }

  const fin = detail.finances || {};
  let assignments = (detail.assignments || []).map((a) => ({
    level_id: a.level_id,
    subject_id: a.subject_id,
    level_name: a.level_name,
    subject_name: a.subject_name,
    rate_label: a.remuneration_label || `${a.percentage}%`,
    student_count: a.student_count,
    paid_student_count: a.paid_student_count ?? 0,
    unpaid_student_count: Math.max(0, (a.student_count || 0) - (a.paid_student_count ?? 0)),
  }));
  if (levelId) assignments = assignments.filter((a) => Number(a.level_id) === levelId);
  if (subjectId) assignments = assignments.filter((a) => Number(a.subject_id) === subjectId);

  const scopeParts = [];
  if (assignments.length === 1) {
    scopeParts.push(assignments[0].level_name, assignments[0].subject_name);
  }
  const scopeLabel = scopeParts.filter(Boolean).join(' — ');

  return {
    type: 'teacher',
    school_name: SCHOOL_NAME,
    generated_at: new Date().toISOString(),
    teacher: {
      id: detail.teacher.id,
      full_name: detail.teacher.full_name,
      phone: detail.teacher.phone || '—',
    },
    month,
    period_label: formatMonthLabel(month),
    period_start,
    period_end,
    scope_label: scopeLabel,
    assignments,
    sections,
    totals: {
      total_students: listedStudents || detail.students?.total_distinct || 0,
      paid_students: paidTotal,
      unpaid_students: unpaidTotal,
      teacher_due: roundMoney(fin.teacher_share || 0),
      teacher_paid: roundMoney(fin.paid || 0),
      teacher_balance: roundMoney(fin.balance || 0),
      status: fin.status,
      status_label: paymentLabel(fin.status),
    },
    landscape: sections.some((s) => s.students.length > 12),
    filename: `GSM_Eleves_${sanitizeFilePart(detail.teacher.full_name)}${scopeLabel ? `_${sanitizeFilePart(scopeLabel)}` : ''}_${sanitizeFilePart(formatMonthLabel(month))}.pdf`,
  };
}

function getStudentReportData(studentId) {
  const s = db
    .prepare(`SELECT s.*, l.name AS level_name FROM students s JOIN levels l ON l.id = s.level_id WHERE s.id = ?`)
    .get(studentId);
  if (!s) return null;

  const activeSub = db
    .prepare(
      `SELECT sub.* FROM subscriptions sub
       WHERE sub.student_id = ? AND sub.status = 'active'
       ORDER BY sub.created_at DESC LIMIT 1`
    )
    .get(studentId);

  let subjects = '—';
  let monthlyPrice = 0;
  let dueDate = null;
  let paymentStatus = 'non_paye';
  let payments = [];

  if (activeSub) {
    monthlyPrice = roundMoney(activeSub.total_price);
    dueDate = activeSub.due_date;
    const alert = getPaymentAlertStatus(activeSub, todayStr(), db);
    paymentStatus = alert.paymentStatus;
    subjects =
      db
        .prepare(
          `SELECT GROUP_CONCAT(subj.name, ', ') AS names
           FROM subscription_subjects ss
           JOIN subjects subj ON subj.id = ss.subject_id
           WHERE ss.subscription_id = ?`
        )
        .get(activeSub.id)?.names || '—';

    payments = db
      .prepare(
        `SELECT p.payment_date, p.amount, r.receipt_number
         FROM payments p
         LEFT JOIN receipts r ON r.payment_id = p.id
         WHERE p.subscription_id = ?
         ORDER BY p.payment_date DESC, p.id DESC
         LIMIT 12`
      )
      .all(activeSub.id)
      .map((p) => ({
        date: p.payment_date,
        date_label: formatDateFr(p.payment_date),
        amount: roundMoney(p.amount),
        receipt: p.receipt_number || '—',
      }));
  }

  return {
    type: 'student',
    school_name: SCHOOL_NAME,
    generated_at: new Date().toISOString(),
    student: {
      id: s.id,
      full_name: s.full_name,
      phone: s.student_phone || s.parent_phone || '—',
      level_name: s.level_name,
      status: s.status,
      enrollment_date: s.enrollment_date || s.created_at,
    },
    subscription: activeSub
      ? {
          monthly_price: monthlyPrice,
          subjects,
          due_date: dueDate,
          due_date_label: formatDateFr(dueDate),
          payment_status: paymentStatus,
          payment_label: paymentLabel(paymentStatus),
        }
      : null,
    payments,
    filename: `GSM_${sanitizeFilePart(s.full_name)}.pdf`,
  };
}

module.exports = {
  SCHOOL_NAME,
  PAY_LABEL,
  getLogoDataUri,
  sanitizeFilePart,
  formatDateFr,
  formatMonthLabel,
  getClassReportData,
  getTeacherReportData,
  getStudentReportData,
};
