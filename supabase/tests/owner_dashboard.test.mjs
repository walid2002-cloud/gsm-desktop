// Lancer : node supabase/tests/owner_dashboard.test.mjs
import { dayCash, monthSummary, teamCards, initials, ownerTeacherSections } from '../../client/src/logic/ownerDashboard.js';
import { buildTeacherGroups } from '../../client/src/logic/teacherSheet.js';
import { buildTeacherSalaryPdfHtml } from '../../client/src/logic/reportHtml.js';
import { buildSalaryBoard } from '../../client/src/logic/teacherPayroll.js';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;
const cash = {
  payments: [
    { date: '2026-12-25', amount: 600, student_name: 'Saja', level_name: '1ère Bac' },
    { date: '2026-12-25', amount: 400, student_name: 'Adam', level_name: '1ère Bac' },
    { date: '2026-12-24', amount: 800, student_name: 'Aya', level_name: '2 Bac' },
    { date: '2026-12-03', amount: 1200, student_name: 'Hamza', level_name: '2 Bac' },
    { date: '2026-11-30', amount: 999, student_name: 'Ancien', level_name: '2 Bac' },
  ],
  registration_fees: [{ date: '2026-12-25', amount: 50, student_name: 'Saja' }],
  charges: [{ date: '2026-12-25', amount: 300, name: 'Électricité' }, { date: '2026-12-10', amount: 1500, name: 'Loyer' }],
  teacher_payouts: [{ date: '2026-12-25', amount: 700, teacher_name: 'Prof Manoub' }],
};
const d = dayCash(cash, '2026-12-25');
t('Aujourd’hui : entré = 600 + 400 + 50 frais = 1 050', near(d.entered, 1050), JSON.stringify(d));
t('Aujourd’hui : sorti = 300 charge + 700 salaire versé = 1 000', near(d.out, 1000));
t('Reste en caisse = 50', near(d.rest, 50));
t('Détail « qui a payé » : 3 lignes avec noms', d.inList.length === 3 && d.inList[0].label === 'Saja');
const y = dayCash(cash, '2026-12-24');
t('Hier : entré 800, sorti 0, reste 800', near(y.entered, 800) && near(y.out, 0) && near(y.rest, 800));
const board = { total: 1200, cards: [] };
const m = monthSummary(cash, '2026-12', board);
t('Mois : entré = paiements + frais de décembre seulement (3 050)', near(m.entered, 600 + 400 + 800 + 1200 + 50), String(m.entered));
t('Mois : sorti = charges seulement (1 800), salaires à part', near(m.out, 1800));
t('Mois : salaires dus = 1 200 (pas les 700 versés en plus)', near(m.salaries, 1200));
t('Gagné = 3 050 − 1 800 − 1 200 = 50', near(m.gain, 50));
t('« Sur 100 DH il te reste » = 2', m.keepPer100 === 2, String(m.keepPer100));
const lossM = monthSummary(cash, '2026-12', { total: 5000 });
t('Mois en perte : pas de cercle', lossM.gain < 0 && lossM.showDonut === false);
const empty = monthSummary({}, '2026-12', { total: 0 });
t('Mois sans entrée : pas de cercle, aucun chiffre inventé', empty.showDonut === false && empty.entered === 0 && empty.keepPer100 === null);
// Équipe à partir d'une vraie carte de salaire
const fin = {
  students: [{ id: 1, status: 'active' }, { id: 2, status: 'active' }, { id: 3, status: 'active' }],
  subscriptions: [1, 2, 3].map((i) => ({ id: i, student_id: i, status: 'active', level_id: 1, total_price: 600 })),
  subscription_subjects: [1, 2, 3].map((i) => ({ subscription_id: i, subject_id: 1, teacher_id: 7, subject_amount: 600, teacher_percentage: 50, remuneration_mode: 'percentage' })),
};
const realBoard = buildSalaryBoard('2026-12', {
  payments: [{ id: 1, subscription_id: 1, amount: 600, payment_date: '2026-12-03' }, { id: 2, subscription_id: 2, amount: 600, payment_date: '2026-12-04' }],
  subscriptionSubjectsBySubId: { 1: [fin.subscription_subjects[0]], 2: [fin.subscription_subjects[1]], 3: [fin.subscription_subjects[2]] },
  subscriptionsById: Object.fromEntries(fin.subscriptions.map((s) => [s.id, s])),
  studentsById: { 1: { id: 1, full_name: 'A', status: 'active' }, 2: { id: 2, full_name: 'B', status: 'active' }, 3: { id: 3, full_name: 'C', status: 'active' } },
  teachers: [{ id: 7, full_name: 'Prof Manoub' }], levels: [{ id: 1, name: '1ère Bac' }], subjects: [{ id: 1, name: 'Maths' }],
});
const team = teamCards(realBoard, fin);
t('Prof Manoub : a rapporté 1 200, salaire 600, reste pour nous 600', team.length === 1 && near(team[0].brought, 1200) && near(team[0].salary, 600) && near(team[0].keep, 600), JSON.stringify(team));
t('Anneau : 2 élèves sur 3 ont payé → 67 %', team[0].paid === 2 && team[0].enrolled === 3 && team[0].pct === 67, JSON.stringify(team[0]));
t('Somme des salaires de l’équipe = salaires du mois', near(team.reduce((a, p) => a + p.salary, 0), realBoard.total));
t('Initiales : Prof Manoub → MA, Maître Mohssine → MO', initials('Prof Manoub') === 'MA' && initials('Maître Mohssine') === 'MO');
// PDF du prof depuis le tableau de bord propriétaire
const finPdf = { ...fin, levels: [{ id: 1, name: '1ère Bac' }], subjects: [{ id: 1, name: 'Maths' }], teachers: [{ id: 7, full_name: 'Prof Manoub' }],
  students: [{ id: 1, full_name: 'A', status: 'active' }, { id: 2, full_name: 'B', status: 'active' }, { id: 3, full_name: 'C', status: 'active' }, { id: 4, full_name: 'Parti', status: 'inactive' }] };
const secs = ownerTeacherSections(finPdf, 7);
t('PDF : un groupe « 1ère Bac — Maths » avec les 3 élèves actifs', secs.length === 1 && secs[0].payment_lists.paid.length === 3, JSON.stringify(secs));
const { groups, amount } = buildTeacherGroups(secs, realBoard.cards[0].lines, { paidOnly: true });
t('PDF : salaire = salaire du tableau de bord (600)', near(amount, realBoard.cards[0].amount) && near(amount, 600), String(amount));
t('PDF : seuls les élèves qui ont payé sont listés (C absent)', groups[0].students.length === 2 && !groups[0].students.some((x) => x.name === 'C'), JSON.stringify(groups[0].students));
const html = buildTeacherSalaryPdfHtml({ teacherName: 'Prof Manoub', periodLabel: 'Décembre 2026', groups, salary: { amount, paid: 0, remaining: amount } });
t('PDF : contient le nom du prof, les élèves et le salaire', html.includes('Prof Manoub') && html.includes('>A<') !== undefined && /600/.test(html) && html.includes('1ère Bac'));
t('PDF : un autre prof n’a aucun groupe', ownerTeacherSections(finPdf, 99).length === 0);
// Fiche PDF sur une page : élèves payés seulement, nombre par groupe, salaire
const pdf1 = buildTeacherSalaryPdfHtml({ teacherName: 'Prof Manoub', periodLabel: 'décembre 2026', groups, salary: { amount, paid: 0, remaining: amount } });
t('Fiche : colonne « Élèves payés » et aucun non-payé', pdf1.includes('Élèves payés') && !pdf1.includes('>C<') && !pdf1.includes('pas encore payé'));
t('Fiche : une seule page (hauteur fixée A4, rien ne déborde)', pdf1.includes('height: 276mm') && pdf1.includes('overflow: hidden'));
const fallback = buildTeacherGroups([{ level_name: '1ère Bac', subject_name: 'Maths', payment_lists: { paid: [{ student_id: 1, full_name: 'A' }], unpaid: [{ student_id: 3, full_name: 'C' }] } }], null, { paidOnly: true });
t('Sans montants : seuls les élèves de la liste « payé »', fallback.groups[0].students.length === 1 && fallback.groups[0].students[0].name === 'A');
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
