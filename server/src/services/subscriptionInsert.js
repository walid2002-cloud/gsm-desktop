const { db } = require('../db/database');
const { splitTotalAcrossSubjects, splitFromFixedPack, splitFromAssignments } = require('./subscriptionSplit');
const { computePaymentStatusWithPartial } = require('./paymentStatus');
const { computeFirstPayment } = require('./firstPaymentSchedule');
const { roundMoney } = require('./money');
const { findMatchingPack, getPackSubjectRates, getSuggestedPackPrice } = require('./packPricing');
const { syncSubscriptionPaymentFields } = require('./alertService');

function getTeacherAssignment(levelId, subjectId) {
  const row = db
    .prepare(
      `SELECT ts.teacher_id, ts.percentage_override, ts.remuneration_mode, ts.fixed_amount_per_student,
              t.default_percentage
       FROM teacher_subjects ts
       JOIN teachers t ON t.id = ts.teacher_id
       WHERE ts.level_id = ? AND ts.subject_id = ? AND t.status = 'active'
       LIMIT 1`
    )
    .get(levelId, subjectId);

  const resolved = require('./teacherRates').resolveTeacherRate(levelId, subjectId);
  const mode = resolved.defined
    ? resolved.mode
    : row
      ? row.remuneration_mode || 'fixed_per_student'
      : 'fixed_per_student';
  const pct =
    resolved.mode === 'percentage' && resolved.percentage != null
      ? resolved.percentage
      : row
        ? row.percentage_override != null
          ? row.percentage_override
          : row.default_percentage
        : 50;

  return {
    teacher_id: row ? row.teacher_id : null,
    percentage: pct,
    remuneration_mode: mode,
    fixed_amount_per_student: resolved.mode === 'fixed_per_student' && resolved.defined ? resolved.amount : null,
  };
}

function buildSubjectRows(levelId, subjectIds) {
  const subjectRows = [];
  for (const sid of subjectIds) {
    const ls = db
      .prepare(`SELECT 1 FROM level_subjects WHERE level_id = ? AND subject_id = ?`)
      .get(levelId, sid);
    if (!ls) throw new Error(`Matière ${sid} non liée au niveau`);
    const ta = getTeacherAssignment(levelId, sid);
    subjectRows.push({
      subject_id: sid,
      teacher_id: ta.teacher_id,
      teacher_percentage: ta.percentage,
      remuneration_mode: ta.remuneration_mode,
      fixed_amount_per_student: ta.fixed_amount_per_student,
    });
  }
  return subjectRows;
}

function computeSubscriptionSplits(levelId, subjectIdList, monthlyPrice, refPrice) {
  const subjectRows = buildSubjectRows(levelId, subjectIdList);
  const anyPercentage = subjectRows.some((row) => row.remuneration_mode === 'percentage');
  if (anyPercentage) {
    return {
      splits: splitFromAssignments(monthlyPrice, subjectRows),
      pack: null,
    };
  }

  const pack = findMatchingPack(levelId, subjectIdList);

  if (pack && (pack.pack_type === 'full' || pack.pack_type === 'single_subject' || pack.pack_type === 'flexible')) {
    const rates = getPackSubjectRates(pack.id);
    if (rates.length && rates.some((r) => r.fixed_teacher_amount > 0)) {
      return {
        splits: splitFromFixedPack(monthlyPrice, refPrice, subjectRows, rates),
        pack,
      };
    }
  }

  return {
    splits: splitTotalAcrossSubjects(monthlyPrice, subjectRows, (row) => Number(row.teacher_percentage)),
    pack: null,
  };
}

function syncSubjectHistory(studentId, levelId, subjectIds, options = {}) {
  const { removedIds = [] } = options;
  const activeSet = new Set(subjectIds.map(Number));

  const upsertActive = db.prepare(
    `INSERT INTO student_subject_history (student_id, subject_id, level_id, status, started_at)
     VALUES (?, ?, ?, 'active', date('now'))
     ON CONFLICT(student_id, subject_id, level_id) DO UPDATE SET
       status = 'active',
       ended_at = NULL,
       started_at = COALESCE(student_subject_history.started_at, excluded.started_at)`
  );
  for (const sid of activeSet) {
    upsertActive.run(studentId, sid, levelId);
  }

  const markStopped = db.prepare(
    `INSERT INTO student_subject_history (student_id, subject_id, level_id, status, ended_at, started_at)
     VALUES (?, ?, ?, 'stopped', date('now'), date('now'))
     ON CONFLICT(student_id, subject_id, level_id) DO UPDATE SET
       status = 'stopped',
       ended_at = date('now')`
  );
  for (const sid of removedIds) {
    if (activeSet.has(sid)) continue;
    markStopped.run(studentId, sid, levelId);
  }
}

/**
 * @param {object} input
 * @param {number} userId
 * @returns {{ subscriptionId: number, paymentId: number|null, receiptNumber: string|null, firstPaymentAmount: number, nextDueDate: string, paymentStatus: string }}
 */
function insertSubscriptionTx(input, userId) {
  const {
    student_id,
    level_id,
    subject_ids,
    subject_lines,
    total_price,
    normal_reference_price,
    start_date,
    due_date,
    initial_paid,
    payment_method,
    notes,
    enrollment_date,
    billing_rule,
    first_payment_override,
    isAdminOverride,
  } = input;

  const monthlyPrice = roundMoney(total_price);
  let subjectIdList;
  if (Array.isArray(subject_ids) && subject_ids.length > 0) {
    subjectIdList = subject_ids.map(Number);
  } else if (Array.isArray(subject_lines) && subject_lines.length > 0) {
    subjectIdList = subject_lines.map((sl) => Number(sl.subject_id));
  } else {
    throw new Error('Au moins une matière doit être sélectionnée');
  }

  const suggestedRef = getSuggestedPackPrice(level_id, subjectIdList);
  const ref =
    normal_reference_price != null && normal_reference_price !== ''
      ? roundMoney(normal_reference_price)
      : suggestedRef != null
        ? roundMoney(suggestedRef)
        : monthlyPrice;
  const discount = Math.max(0, roundMoney(ref - monthlyPrice));

  const { splits } = computeSubscriptionSplits(level_id, subjectIdList, monthlyPrice, ref);

  const enrollDate = enrollment_date || start_date || new Date().toISOString().slice(0, 10);
  const schedule = computeFirstPayment(
    enrollDate,
    monthlyPrice,
    isAdminOverride ? first_payment_override : null
  );

  const paid = roundMoney(initial_paid != null && initial_paid !== '' ? initial_paid : schedule.amountDueToday);
  const finalDue = due_date || schedule.nextDueDate;
  const finalRule = billing_rule || schedule.rule;
  const remaining = roundMoney(Math.max(0, monthlyPrice - paid));
  const payStatus = computePaymentStatusWithPartial(monthlyPrice, paid, finalDue);

  const sub = db
    .prepare(
      `INSERT INTO subscriptions (
        student_id, level_id, total_price, normal_reference_price, discount_amount,
        paid_amount, remaining_amount, start_date, due_date, status, payment_status,
        payment_method, notes, created_by, billing_rule, first_payment_override, billing_period_start
      ) VALUES (?,?,?,?,?,?,?,?,?,'active',?,?,?,?,?,?,?)`
    )
    .run(
      student_id,
      level_id,
      monthlyPrice,
      ref,
      discount,
      paid,
      remaining,
      start_date || enrollDate,
      finalDue,
      payStatus,
      payment_method || 'especes',
      notes || null,
      userId,
      finalRule,
      first_payment_override ?? null,
      enrollDate
    );
  const subId = sub.lastInsertRowid;
  const insLine = db.prepare(
    `INSERT INTO subscription_subjects (
      subscription_id, subject_id, teacher_id, subject_amount, teacher_percentage,
      teacher_amount, school_amount, remuneration_mode, fixed_amount_per_student
    ) VALUES (?,?,?,?,?,?,?,?,?)`
  );
  for (const sp of splits) {
    insLine.run(
      subId,
      sp.subject_id,
      sp.teacher_id,
      sp.subject_amount,
      sp.teacher_percentage,
      sp.teacher_amount,
      sp.school_amount,
      sp.remuneration_mode || 'percentage',
      sp.fixed_amount_per_student ?? null
    );
  }
  let paymentId = null;
  let receiptNumber = null;
  if (paid > 0) {
    const dup = db
      .prepare(
        `SELECT id FROM payments
         WHERE subscription_id = ? AND date(payment_date) = date(?) AND amount = ?
         LIMIT 1`
      )
      .get(subId, enrollDate, paid);
    if (dup) {
      paymentId = dup.id;
      const r = db.prepare(`SELECT receipt_number FROM receipts WHERE payment_id = ?`).get(paymentId);
      receiptNumber = r?.receipt_number ?? null;
    } else {
      const payResult = db.prepare(
        `INSERT INTO payments (
          student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
          payment_method, payment_date, next_due_date, receipt_generated, notes, created_by
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        student_id,
        subId,
        paid,
        monthlyPrice,
        0,
        remaining,
        payment_method || 'especes',
        enrollDate,
        finalDue,
        0,
        notes || null,
        userId
      );
      paymentId = payResult.lastInsertRowid;
      const { ensureReceiptForPayment } = require('./receiptService');
      receiptNumber = ensureReceiptForPayment(paymentId, userId);
    }
  }
  db.prepare(`UPDATE students SET level_id = ?, cycle = (SELECT cycle FROM levels WHERE id = ?) WHERE id = ?`).run(
    level_id,
    level_id,
    student_id
  );
  syncSubjectHistory(student_id, level_id, subjectIdList, userId);

  const syncedSub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(subId);
  const synced = syncSubscriptionPaymentFields(syncedSub, db, enrollDate);

  return {
    subscriptionId: subId,
    paymentId,
    receiptNumber,
    firstPaymentAmount: paid > 0 ? paid : 0,
    nextDueDate: finalDue,
    paymentStatus: synced.paymentStatus,
  };
}

module.exports = {
  insertSubscriptionTx,
  getTeacherAssignment,
  buildSubjectRows,
  computeSubscriptionSplits,
  syncSubjectHistory,
  getSuggestedPackPrice,
};
