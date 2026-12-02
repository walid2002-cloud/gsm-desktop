const { roundMoney } = require('./money');

/**
 * Répartition du montant total sur N matières (parts égales) — mode pourcentage legacy.
 */
function splitTotalAcrossSubjects(totalAmount, subjectRows, getTeacherPct) {
  const n = subjectRows.length;
  if (!n || totalAmount == null) return [];
  const perSubject = totalAmount / n;
  return subjectRows.map((row) => {
    const pct = getTeacherPct(row);
    const teacherAmount = (perSubject * pct) / 100;
    const schoolAmount = perSubject - teacherAmount;
    return {
      subject_id: row.subject_id,
      teacher_id: row.teacher_id,
      subject_amount: roundMoney(perSubject),
      remuneration_mode: 'percentage',
      fixed_amount_per_student: null,
      teacher_percentage: pct,
      teacher_amount: roundMoney(teacherAmount),
      school_amount: roundMoney(schoolAmount),
    };
  });
}

/**
 * Répartition selon pack à montants fixes professeur.
 * discountRatio = monthlyPrice / refPrice (remise négociée).
 */
function splitFromFixedPack(monthlyPrice, refPrice, subjectRows, packRates) {
  const discountRatio = refPrice > 0 ? monthlyPrice / refPrice : 1;
  const rateMap = new Map(packRates.map((r) => [r.subject_id, Number(r.fixed_teacher_amount)]));

  let sumFixed = 0;
  for (const row of subjectRows) {
    sumFixed += rateMap.get(row.subject_id) || 0;
  }

  return subjectRows.map((row) => {
    const fixedBase = rateMap.get(row.subject_id) || 0;
    const fixedSnapshot = roundMoney(fixedBase * discountRatio);
    const weight = sumFixed > 0 ? fixedBase / sumFixed : 1 / subjectRows.length;
    const subjectAmount = roundMoney(monthlyPrice * weight);
    const schoolAmount = roundMoney(Math.max(0, subjectAmount - fixedSnapshot));

    return {
      subject_id: row.subject_id,
      teacher_id: row.teacher_id,
      subject_amount: subjectAmount,
      remuneration_mode: 'fixed_per_student',
      fixed_amount_per_student: fixedSnapshot,
      teacher_percentage: 0,
      teacher_amount: fixedSnapshot,
      school_amount: schoolAmount,
    };
  });
}

/**
 * Montants par matière déjà fixés (somme = total abonnement).
 */
function splitFromManualSubjectAmounts(rows) {
  if (!rows || !rows.length) return [];
  return rows.map((row) => {
    const amt = Number(row.subject_amount);
    const mode = row.remuneration_mode || 'percentage';
    if (mode === 'fixed_per_student') {
      const fixed = Number(row.fixed_amount_per_student || row.teacher_amount || 0);
      return {
        subject_id: row.subject_id,
        teacher_id: row.teacher_id != null ? row.teacher_id : null,
        subject_amount: amt,
        remuneration_mode: 'fixed_per_student',
        fixed_amount_per_student: fixed,
        teacher_percentage: 0,
        teacher_amount: fixed,
        school_amount: roundMoney(Math.max(0, amt - fixed)),
      };
    }
    const pct = Number(row.teacher_percentage);
    const teacherAmount = (amt * pct) / 100;
    return {
      subject_id: row.subject_id,
      teacher_id: row.teacher_id != null ? row.teacher_id : null,
      subject_amount: amt,
      remuneration_mode: 'percentage',
      fixed_amount_per_student: null,
      teacher_percentage: pct,
      teacher_amount: roundMoney(teacherAmount),
      school_amount: roundMoney(amt - teacherAmount),
    };
  });
}

/**
 * Répartition mixte : montant fixe / élève ou % de la part matière (parts égales).
 */
function splitFromAssignments(monthlyPrice, subjectRows) {
  const n = subjectRows.length;
  if (!n || monthlyPrice == null) return [];
  const perSubject = monthlyPrice / n;
  return subjectRows.map((row) => {
    if (row.remuneration_mode === 'fixed_per_student' && row.fixed_amount_per_student != null) {
      const fixed = Number(row.fixed_amount_per_student);
      return {
        subject_id: row.subject_id,
        teacher_id: row.teacher_id,
        subject_amount: roundMoney(perSubject),
        remuneration_mode: 'fixed_per_student',
        fixed_amount_per_student: fixed,
        teacher_percentage: 0,
        teacher_amount: roundMoney(fixed),
        school_amount: roundMoney(Math.max(0, perSubject - fixed)),
      };
    }
    const pct = Number(row.teacher_percentage) || 0;
    const teacherAmount = (perSubject * pct) / 100;
    return {
      subject_id: row.subject_id,
      teacher_id: row.teacher_id,
      subject_amount: roundMoney(perSubject),
      remuneration_mode: 'percentage',
      fixed_amount_per_student: null,
      teacher_percentage: pct,
      teacher_amount: roundMoney(teacherAmount),
      school_amount: roundMoney(perSubject - teacherAmount),
    };
  });
}

module.exports = {
  splitTotalAcrossSubjects,
  splitFromFixedPack,
  splitFromManualSubjectAmounts,
  splitFromAssignments,
};
