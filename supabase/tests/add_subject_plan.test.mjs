// Lancer : node supabase/tests/add_subject_plan.test.mjs
import { planSubjectSetChange } from '../../client/src/logic/subjectChangePlan.js';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;
// Élève déjà inscrit à 600 DH (2 matières), ajoute une matière → 800 DH (supplément 200)
const plan = (day, extra = {}) => planSubjectSetChange({ currentPrice: 600, nextPrice: 800, today: `2026-12-${String(day).padStart(2, '0')}`, currentMonth: '2026-12', startDate: '2026-10-05', ...extra });
for (const d of [1, 3, 14]) {
  const p = plan(d);
  t(`Ajout le ${d} : matière payée en entier (200 DH), dû ce mois 800`, near(p.collectNowAmount, 200) && near(p.monthExpected, 800) && !p.deferredByRule, JSON.stringify(p));
}
for (const d of [15, 20, 25]) {
  const p = plan(d);
  t(`Ajout le ${d} : moitié de la matière (100 DH), dû ce mois 700`, near(p.collectNowAmount, 100) && near(p.monthExpected, 700), JSON.stringify(p));
}
for (const d of [26, 28, 31]) {
  const p = plan(d);
  const dec = p.freeze.find((f) => f.month === '2026-12');
  t(`Ajout le ${d} : rien ce mois-ci, matière payée à partir de janvier`, near(p.collectNowAmount, 0) && near(p.monthExpected, 600) && p.deferredByRule && !p.schedule && near(dec?.price, 600) && !p.freeze.some((f) => f.month === '2027-01'), JSON.stringify(p));
}
const feb = planSubjectSetChange({ currentPrice: 600, nextPrice: 800, today: '2027-02-28', currentMonth: '2027-02', startDate: '2026-10-05' });
t('28 février : rien en février, paie à partir de mars', near(feb.collectNowAmount, 0) && feb.deferredByRule);
const half = planSubjectSetChange({ currentPrice: 600, nextPrice: 800, today: '2026-12-20', currentMonth: '2026-12', startDate: '2026-12-16', currentMonthExpected: 300 });
t('Inscrit au demi-mois (300) + ajout le 20 : 300 + 100 = 400 ce mois', near(half.monthExpected, 400) && near(half.collectNowAmount, 100), JSON.stringify(half));
const nm = plan(10, { mode: 'next_month' });
t('« Le mois prochain » : rien ce mois, effet janvier', nm.schedule && near(nm.collectNowAmount, 0) && nm.effectiveMonth === '2027-01');
const down = planSubjectSetChange({ currentPrice: 800, nextPrice: 600, today: '2026-12-27', currentMonth: '2026-12', startDate: '2026-10-05' });
t('Retrait d’une matière le 27 : rien à encaisser', near(down.collectNowAmount, 0));
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
