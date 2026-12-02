/** Filtre les champs sensibles selon le rôle utilisateur. */

function stripSubjectFinancials(line, isAdmin) {
  if (isAdmin) return line;
  const {
    teacher_amount,
    teacher_percentage,
    school_amount,
    remuneration_mode,
    fixed_amount_per_student,
    percentage_override,
    default_percentage,
    remuneration_label,
    remuneration_type,
    ...rest
  } = line;
  return rest;
}

function stripSubscriptionFinancials(sub, isAdmin) {
  if (isAdmin) return sub;
  const { /* keep operational fields */ ...rest } = sub;
  return rest;
}

function stripSubscriptionList(rows, isAdmin) {
  if (isAdmin) return rows;
  return rows.map((r) => {
    const copy = { ...r };
    delete copy.discount_amount;
    return copy;
  });
}

function stripTeacherFields(teacher, isAdmin) {
  if (isAdmin) return teacher;
  const { default_percentage, fixed_amount_per_student, remuneration_type, ...rest } = teacher;
  return rest;
}

module.exports = {
  stripSubjectFinancials,
  stripSubscriptionFinancials,
  stripSubscriptionList,
  stripTeacherFields,
};
