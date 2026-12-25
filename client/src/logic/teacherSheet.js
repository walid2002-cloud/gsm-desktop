/**
 * Fiche professeur : tous ses élèves groupe par groupe (classe — matière),
 * avec, pour l'administration, ce que chacun a payé ce mois et la part du professeur.
 * @param sections teacherReportPack().sections (payment_lists paid / unpaid / overdue_over_month)
 * @param lines lignes de la carte salaire du professeur (buildSalaryBoard), null = sans montants
 */
export function buildTeacherGroups(sections = [], lines = null, { scoped = false, paidOnly = false } = {}) {
  const withMoney = Array.isArray(lines);
  const nameOf = (st) => st.full_name || st.student_name || st.name || 'Élève';
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'fr', { sensitivity: 'base' });
  const money = new Map();
  for (const l of lines || []) {
    const k = `${l.level_name}|${l.subject_name}|${Number(l.student_id)}`;
    const cur = money.get(k) || { paid: 0, share: 0, name: l.student_name, level: l.level_name, subject: l.subject_name };
    cur.paid += Number(l.subject_pool || 0);
    cur.share += Number(l.teacher_share || 0);
    money.set(k, cur);
  }
  const used = new Set();
  const groups = sections.map((sec) => {
    const lists = sec.payment_lists || {};
    const seen = new Set();
    const students = [];
    const pool = paidOnly && !withMoney ? [...(lists.paid || [])] : [...(lists.paid || []), ...(lists.unpaid || []), ...(lists.overdue_over_month || [])];
    for (const st of pool) {
      const id = Number(st.student_id ?? st.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const k = `${sec.level_name}|${sec.subject_name}|${id}`;
      const mm = money.get(k);
      if (mm) used.add(k);
      if (paidOnly && withMoney && !(mm && mm.paid > 0)) continue;
      students.push(withMoney ? { name: nameOf(st), paid: mm ? mm.paid : 0, share: mm ? mm.share : 0 } : { name: nameOf(st) });
    }
    students.sort(byName);
    return { title: `${sec.level_name} — ${sec.subject_name}`, students };
  });
  // Paiement d'un élève qui n'est plus suivi (ex. arrêté) : compté quand même dans le salaire
  for (const [k, mm] of money) {
    if (used.has(k)) continue;
    const title = `${mm.level} — ${mm.subject}`;
    let g = groups.find((x) => x.title === title);
    if (!g) {
      if (scoped) continue;
      g = { title, students: [] };
      groups.push(g);
    }
    g.students.push({ name: mm.name, paid: mm.paid, share: mm.share });
    g.students.sort(byName);
  }
  const out = groups
    .filter((g) => g.students.length)
    .sort((a, b) => a.title.localeCompare(b.title, 'fr'))
    .map((g) => ({ ...g, subtotal: Math.round(g.students.reduce((a, x) => a + Number(x.share || 0), 0) * 100) / 100 }));
  const amount = Math.round(out.reduce((a, g) => a + g.subtotal, 0) * 100) / 100;
  return { groups: out, amount };
}
