const { db } = require('../db/database');
const { splitTotalAcrossSubjects } = require('./subscriptionSplit');
const { buildSubjectRows, computeSubscriptionSplits, syncSubjectHistory } = require('./subscriptionInsert');
const { roundMoney } = require('./money');

/**
 * Met à jour un abonnement actif (matières, prix mensuel, date début).
 * Ne modifie pas l'historique des paiements existants.
 */
function updateSubscriptionTx(subscriptionId, input, userId) {
  const sub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(subscriptionId);
  if (!sub) throw new Error('Abonnement introuvable');
  if (sub.status !== 'active') throw new Error('Seul un abonnement actif peut être modifié');

  const { subject_ids, total_price, start_date, notes } = input;
  if (!Array.isArray(subject_ids) || subject_ids.length === 0) {
    throw new Error('Au moins une matière est requise');
  }
  if (total_price == null || total_price === '') {
    throw new Error('Le prix mensuel est requis');
  }

  const monthly = roundMoney(total_price);
  const levelId = sub.level_id;
  const subjectIdList = subject_ids.map(Number);
  const ref = sub.normal_reference_price != null ? roundMoney(sub.normal_reference_price) : monthly;
  const { splits } = computeSubscriptionSplits(levelId, subjectIdList, monthly, ref);

  const paid = roundMoney(sub.paid_amount);
  const remaining = roundMoney(Math.max(0, monthly - paid));

  db.prepare(
    `UPDATE subscriptions SET total_price = ?, remaining_amount = ?, start_date = COALESCE(?, start_date), notes = COALESCE(?, notes) WHERE id = ?`
  ).run(monthly, remaining, start_date || null, notes !== undefined ? notes : null, subscriptionId);

  const prevSubjectIds = db
    .prepare(`SELECT subject_id FROM subscription_subjects WHERE subscription_id = ?`)
    .all(subscriptionId)
    .map((r) => r.subject_id);
  const newSubjectIds = subject_ids.map(Number);
  const removedIds = prevSubjectIds.filter((id) => !newSubjectIds.includes(id));

  db.prepare(`DELETE FROM subscription_subjects WHERE subscription_id = ?`).run(subscriptionId);
  const insLine = db.prepare(
    `INSERT INTO subscription_subjects (
      subscription_id, subject_id, teacher_id, subject_amount, teacher_percentage, teacher_amount, school_amount,
      remuneration_mode, fixed_amount_per_student
    ) VALUES (?,?,?,?,?,?,?,?,?)`
  );
  for (const sp of splits) {
    insLine.run(
      subscriptionId,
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

  syncSubjectHistory(sub.student_id, levelId, newSubjectIds, { removedIds });
  return subscriptionId;
}

module.exports = { updateSubscriptionTx };
