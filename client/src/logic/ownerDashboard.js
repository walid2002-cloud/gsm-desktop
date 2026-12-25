/**
 * Tableau de bord du propriétaire — calculs uniquement (aucun chiffre inventé).
 *
 * Jour (aujourd'hui / hier) :
 *   Entré  = paiements des élèves + frais d'inscription encaissés ce jour-là
 *   Sorti  = charges + salaires réellement versés ce jour-là
 *   Reste en caisse = Entré − Sorti
 * Mois (du 1er à aujourd'hui) :
 *   Entré    = paiements + frais d'inscription du mois
 *   Sorti    = charges du mois (les salaires ont leur propre case)
 *   Salaires = salaires dus du mois (part des profs sur l'argent encaissé, page Salaires)
 *   Gagné    = Entré − Sorti − Salaires  (un salaire n'est jamais compté deux fois)
 */

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sum = (list, key = 'amount') => r2((list || []).reduce((a, x) => a + (Number(x[key]) || 0), 0));

export function dayCash(cash, dateIso) {
  const d = String(dateIso).slice(0, 10);
  const pays = (cash?.payments || []).filter((p) => p.date === d);
  const fees = (cash?.registration_fees || []).filter((p) => p.date === d);
  const charges = (cash?.charges || []).filter((p) => p.date === d);
  const payouts = (cash?.teacher_payouts || []).filter((p) => p.date === d);
  const entered = r2(sum(pays) + sum(fees));
  const out = r2(sum(charges) + sum(payouts));
  return {
    date: d,
    entered,
    out,
    rest: r2(entered - out),
    inList: [
      ...pays.map((p) => ({ label: p.student_name || 'Élève', sub: p.level_name || 'Mensualité', amount: Number(p.amount) })),
      ...fees.map((p) => ({ label: p.student_name || 'Élève', sub: 'Frais d’inscription', amount: Number(p.amount) })),
    ],
    outList: [
      ...charges.map((c) => ({ label: c.name || 'Dépense', sub: 'Charge', amount: Number(c.amount) })),
      ...payouts.map((c) => ({ label: c.teacher_name || 'Professeur', sub: 'Salaire versé', amount: Number(c.amount) })),
    ],
  };
}

export function monthSummary(cash, monthStr, board) {
  const m = String(monthStr).slice(0, 7);
  const inMonth = (x) => String(x.date || '').slice(0, 7) === m;
  const entered = r2(sum((cash?.payments || []).filter(inMonth)) + sum((cash?.registration_fees || []).filter(inMonth)));
  const out = sum((cash?.charges || []).filter(inMonth));
  const salaries = r2(board?.total || 0);
  const gain = r2(entered - out - salaries);
  const keepPer100 = entered > 0 ? Math.round((gain / entered) * 100) : null;
  return {
    entered,
    out,
    salaries,
    gain,
    keepPer100,
    showDonut: entered > 0 && gain >= 0,
    parts:
      entered > 0
        ? [
            { key: 'gain', value: Math.max(0, gain) },
            { key: 'salaries', value: salaries },
            { key: 'out', value: out },
          ]
        : [],
  };
}

/** Une carte par professeur : rapporté, son salaire, reste pour le centre, % de ses élèves qui ont payé. */
export function teamCards(board, fin) {
  const active = new Set((fin?.students || []).filter((s) => s.status === 'active').map((s) => Number(s.id)));
  const subs = new Map((fin?.subscriptions || []).filter((s) => s.status === 'active').map((s) => [Number(s.id), s]));
  const enrolledByTeacher = new Map();
  for (const ss of fin?.subscription_subjects || []) {
    const sub = subs.get(Number(ss.subscription_id));
    if (!sub || !active.has(Number(sub.student_id)) || ss.teacher_id == null) continue;
    const k = Number(ss.teacher_id);
    if (!enrolledByTeacher.has(k)) enrolledByTeacher.set(k, new Set());
    enrolledByTeacher.get(k).add(Number(sub.student_id));
  }
  return (board?.cards || [])
    .map((c) => {
      const brought = sum(c.lines || [], 'subject_pool');
      const salary = r2(c.amount);
      const enrolled = enrolledByTeacher.get(Number(c.teacher_id))?.size || c.student_count || 0;
      const paid = c.student_count || 0;
      return {
        id: c.teacher_id,
        name: c.teacher_name,
        brought,
        salary,
        keep: r2(brought - salary),
        paid,
        enrolled: Math.max(enrolled, paid),
        pct: Math.max(0, Math.min(100, Math.round((paid / Math.max(enrolled, paid, 1)) * 100))),
      };
    })
    .sort((a, b) => b.brought - a.brought);
}

export function initials(name) {
  const parts = String(name || '')
    .replace(/^(prof|maître|maitre|mme|mr|m\.)\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase() || '?';
}

/**
 * Sections « classe — matière » d'un prof, avec tous ses élèves actifs,
 * à partir des données financières (le propriétaire n'a pas accès direct aux tables).
 * Format compatible avec buildTeacherGroups (payment_lists.paid).
 */
export function ownerTeacherSections(fin, teacherId) {
  const tid = Number(teacherId);
  const students = new Map((fin?.students || []).filter((s) => s.status === 'active').map((s) => [Number(s.id), s]));
  const subs = new Map((fin?.subscriptions || []).filter((s) => s.status === 'active').map((s) => [Number(s.id), s]));
  const levels = new Map((fin?.levels || []).map((l) => [Number(l.id), l.name]));
  const subjects = new Map((fin?.subjects || []).map((s) => [Number(s.id), s.name]));
  const secs = new Map();
  for (const ss of fin?.subscription_subjects || []) {
    if (Number(ss.teacher_id) !== tid) continue;
    const sub = subs.get(Number(ss.subscription_id));
    const st = sub && students.get(Number(sub.student_id));
    if (!st) continue;
    const level_name = levels.get(Number(sub.level_id)) || '—';
    const subject_name = subjects.get(Number(ss.subject_id)) || '—';
    const k = `${level_name}|${subject_name}`;
    if (!secs.has(k)) secs.set(k, { level_name, subject_name, payment_lists: { paid: [] } });
    secs.get(k).payment_lists.paid.push({ student_id: st.id, full_name: st.full_name });
  }
  return [...secs.values()];
}
