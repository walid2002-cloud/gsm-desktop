const { db } = require('../db/database');

/**
 * Ventile un montant payé par l'élève vers les matières de l'abonnement.
 * Mode fixe : fixed_amount × (paidAmount / monthlyPrice) × discount déjà dans le snapshot.
 * Mode % : poids subject_amount puis pourcentage.
 */
function breakdownPaidAmountForSubscription(subscriptionId, paidAmount) {
  const subs = db
    .prepare(
      `SELECT ss.subject_id, ss.teacher_id, ss.teacher_percentage, ss.subject_amount,
              ss.remuneration_mode, ss.fixed_amount_per_student, ss.teacher_amount,
              sub.total_price, sub.normal_reference_price
       FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id
       WHERE ss.subscription_id = ?
       ORDER BY ss.id`
    )
    .all(subscriptionId);

  const n = subs.length;
  if (!n) return [];

  const monthlyPrice = Number(subs[0].total_price || 0);
  const totalPaid = Number(paidAmount);
  const payRatio = monthlyPrice > 0.001 ? totalPaid / monthlyPrice : 0;
  const sumAmt = subs.reduce((a, s) => a + Number(s.subject_amount || 0), 0);

  return subs.map((s) => {
    const mode = s.remuneration_mode || 'percentage';

    if (mode === 'fixed_per_student') {
      const fixed = Number(s.fixed_amount_per_student ?? s.teacher_amount ?? 0);
      const teacher = fixed * payRatio;
      const weight = sumAmt > 0 ? Number(s.subject_amount || 0) / sumAmt : 1 / n;
      const per = totalPaid * weight;
      return {
        subject_id: s.subject_id,
        teacher_id: s.teacher_id,
        remuneration_mode: mode,
        fixed_amount_per_student: fixed,
        per_subject_pool: per,
        teacher_share: teacher,
        school_share: Math.max(0, per - teacher),
        teacher_percentage: 0,
      };
    }

    const pct = Number(s.teacher_percentage);
    const weight = sumAmt > 0 ? Number(s.subject_amount || 0) / sumAmt : 1 / n;
    const per = totalPaid * weight;
    const teacher = (per * pct) / 100;
    return {
      subject_id: s.subject_id,
      teacher_id: s.teacher_id,
      remuneration_mode: mode,
      fixed_amount_per_student: null,
      per_subject_pool: per,
      teacher_share: teacher,
      school_share: per - teacher,
      teacher_percentage: pct,
    };
  });
}

function sumTeacherAccrued(teacherId, periodStart, periodEnd) {
  const payments = db
    .prepare(
      `SELECT p.id, p.amount, p.subscription_id, p.payment_date
       FROM payments p
       WHERE date(p.payment_date) >= date(?) AND date(p.payment_date) <= date(?)`
    )
    .all(periodStart, periodEnd);

  let total = 0;
  const byStudent = [];
  for (const pay of payments) {
    const parts = breakdownPaidAmountForSubscription(pay.subscription_id, pay.amount);
    for (const part of parts) {
      if (part.teacher_id === teacherId) {
        total += part.teacher_share;
        byStudent.push({
          payment_id: pay.id,
          payment_date: pay.payment_date,
          amount: pay.amount,
          teacher_share: part.teacher_share,
          subject_id: part.subject_id,
        });
      }
    }
  }
  return { total, byStudent };
}

function schoolShareForPeriod(periodStart, periodEnd) {
  const payments = db
    .prepare(
      `SELECT p.amount, p.subscription_id
       FROM payments p
       WHERE date(p.payment_date) >= date(?) AND date(p.payment_date) <= date(?)`
    )
    .all(periodStart, periodEnd);

  let school = 0;
  let teachers = 0;
  for (const pay of payments) {
    const parts = breakdownPaidAmountForSubscription(pay.subscription_id, pay.amount);
    for (const part of parts) {
      school += part.school_share;
      teachers += part.teacher_share;
    }
  }
  return { school, teachers, paymentsTotal: payments.reduce((a, p) => a + p.amount, 0) };
}

module.exports = {
  breakdownPaidAmountForSubscription,
  sumTeacherAccrued,
  schoolShareForPeriod,
};
