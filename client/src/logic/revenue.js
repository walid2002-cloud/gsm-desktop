/**
 * Ventile un montant payé par l'élève vers les matières de l'abonnement.
 * @param {object[]} subscriptionSubjectsRows lignes subscription_subjects (+ total_price optionnel sur la première)
 * @param {number} subscriptionTotalPrice prix mensuel de l'abonnement
 * @param {number} paidAmount montant du paiement
 * @param {number|null} allocatedSubjectId paiement d'un supplément de matière : 100 % sur cette matière
 */
export function breakdownPaidAmountForSubscription(
  subscriptionSubjectsRows,
  subscriptionTotalPrice,
  paidAmount,
  allocatedSubjectId = null
) {
  const all = subscriptionSubjectsRows || [];
  const target = allocatedSubjectId != null
    ? all.filter((s) => Number(s.subject_id) === Number(allocatedSubjectId))
    : [];
  if (target.length) {
    // Supplément d'une matière ajoutée : ventilé sur cette seule matière, au prorata de son tarif
    const line = target[0];
    return breakdownPaidAmountForSubscription(target, Number(line.subject_amount || 0) || Number(paidAmount), paidAmount);
  }
  const subs = all;
  const n = subs.length;
  if (!n) return [];

  const monthlyPrice =
    Number(subscriptionTotalPrice) ||
    Number(subs[0].total_price || 0);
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
/**
 * Pourcentages modifiés par l'administration (table teacher_rate_changes) :
 * un changement vaut à partir de son mois, les mois précédents gardent l'ancien taux.
 * @returns lignes avec le taux en vigueur au mois du paiement
 */
export function applyRateChanges(lines, levelId, paymentDate, rateChanges) {
  if (!rateChanges || !rateChanges.length || !lines?.length) return lines;
  const month = String(paymentDate || '').slice(0, 7);
  if (!month) return lines;
  return lines.map((line) => {
    let best = null;
    for (const c of rateChanges) {
      if (
        Number(c.teacher_id) === Number(line.teacher_id) &&
        Number(c.subject_id) === Number(line.subject_id) &&
        Number(c.level_id) === Number(levelId) &&
        String(c.effective_month) <= month &&
        (!best || String(c.effective_month) > String(best.effective_month))
      ) {
        best = c;
      }
    }
    if (!best) return line;
    if (best.remuneration_mode === 'fixed_per_student') {
      return {
        ...line,
        remuneration_mode: 'fixed_per_student',
        fixed_amount_per_student: Number(best.fixed_amount_per_student || 0),
        teacher_amount: Number(best.fixed_amount_per_student || 0),
      };
    }
    return { ...line, remuneration_mode: 'percentage', teacher_percentage: Number(best.percentage) };
  });
}
