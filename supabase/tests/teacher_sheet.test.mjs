// Lancer : node supabase/tests/teacher_sheet.test.mjs
import { buildTeacherGroups } from '../../client/src/logic/teacherSheet.js';
import { buildTeacherSalaryPdfHtml } from '../../client/src/logic/reportHtml.js';
import { writeFileSync } from 'fs';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;
let id = 0;
const mk = (level, total, paid) => {
  const all = Array.from({ length: total }, (_, i) => ({ student_id: ++id, full_name: `${level.split(' ').pop()} Élève ${String(i + 1).padStart(2, '0')}` }));
  return { level, all, paid: all.slice(0, paid), unpaid: all.slice(paid) };
};
const G = [mk('1ère Bac', 40, 32), mk('2ème Bac Sciences Économiques', 30, 23), mk('2ème Bac Sciences Expérimentales', 27, 21)];
const sections = G.map((g) => ({ level_name: g.level, subject_name: 'Mathématiques', payment_lists: { paid: g.paid, unpaid: g.unpaid.slice(0, 2), overdue_over_month: g.unpaid.slice(2) } }));
const lines = G.flatMap((g) => g.paid.map((st) => ({ student_id: st.student_id, student_name: st.full_name, level_name: g.level, subject_name: 'Mathématiques', subject_pool: 600, teacher_share: 300 })));
// un élève payé puis arrêté (plus dans les listes)
lines.push({ student_id: 999, student_name: 'Élève arrêté', level_name: '1ère Bac', subject_name: 'Mathématiques', subject_pool: 600, teacher_share: 300 });
const { groups, amount } = buildTeacherGroups(sections, lines);
t('3 groupes : 1ère Bac, 2 Bac Éco, 2 Bac Exp', groups.length === 3, groups.map((g) => g.title).join(' | '));
const g1 = groups.find((g) => g.title.startsWith('1ère'));
t('1ère Bac : tous les élèves (40 + 1 arrêté payé)', g1.students.length === 41, String(g1.students.length));
t('2 Bac Éco : 30 élèves', groups.find((g) => g.title.includes('Économiques')).students.length === 30);
t('2 Bac Exp : 27 élèves', groups.find((g) => g.title.includes('Expérimentales')).students.length === 27);
t('Salaire = somme des parts (77 payés × 300)', near(amount, 77 * 300), String(amount));
t('Sous-totaux justes', near(g1.subtotal, 33 * 300) && near(groups.reduce((a, g) => a + g.subtotal, 0), amount));
t('Non payés : 0 DH (affichés « — »)', g1.students.filter((s) => s.paid === 0).length === 8);
const sec = buildTeacherGroups(sections, null);
t('Secrétaire : noms seulement, aucun montant', sec.groups.every((g) => g.students.every((s) => s.paid === undefined && s.share === undefined)) && sec.groups[0].students.length === 40);
const html = buildTeacherSalaryPdfHtml({ teacherName: 'Prof Manoub', periodLabel: 'Décembre 2026', groups, salary: { amount, paid: 0, remaining: amount } });
t('PDF : salaire affiché', html.includes('Salaire du mois') && html.includes('23 100 DH'));
t('PDF : pas de listes de retard', !/retard|Pas encore payé \(/i.test(html.replace('pas encore payé ce mois', '')));
writeFileSync('/tmp/sheet_admin.html', html);
writeFileSync('/tmp/sheet_sec.html', buildTeacherSalaryPdfHtml({ teacherName: 'Prof Manoub', periodLabel: 'Décembre 2026', groups: sec.groups, salary: null }));
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
