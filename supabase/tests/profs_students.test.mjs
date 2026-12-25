// Lancer : node supabase/tests/profs_students.test.mjs
import { buildProfsOverview } from '../../client/src/logic/profsOverview.js';
import fs from 'fs';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const names = ['Adam Drider', 'Alae Ahfir', 'Fatima Z Rifi', 'Saja Omari', 'Aya Boudah', 'Hamza Maitit'];
const students = names.map((n, i) => ({ id: i + 1, full_name: n, level_id: i < 4 ? 1 : 2, status: 'active', enrollment_date: '2026-11-02' }));
const subscriptions = students.map((s) => ({ id: s.id, student_id: s.id, level_id: s.level_id, status: 'active', start_date: '2026-11-02', due_date: '2026-12-02' }));
const subscriptionSubjects = students.map((s) => ({ subscription_id: s.id, subject_id: 1, teacher_id: 7 }));
const payments = [1, 2, 4, 5].map((sid, i) => ({ id: i + 1, student_id: sid, subscription_id: sid, payment_date: '2026-12-0' + (i + 2), amount: 300 }));
payments.push({ id: 9, student_id: 3, subscription_id: 3, payment_date: '2026-11-01', amount: 250 });
const data = buildProfsOverview({
  month: '2026-12', teachers: [{ id: 7, full_name: 'Prof Manoub', status: 'active' }],
  teacherSubjects: [{ teacher_id: 7, level_id: 1, subject_id: 1 }, { teacher_id: 7, level_id: 2, subject_id: 1 }],
  levels: [{ id: 1, name: '1ère Bac' }, { id: 2, name: '2ème Bac SE' }], subjects: [{ id: 1, name: 'Mathématiques' }],
  students, subscriptions, subscriptionSubjects, payments, role: 'ADMIN',
});
const card = data.cards[0];
t('La carte contient tous ses élèves (6)', card.students.length === 6 && card.enrolled === 6, JSON.stringify(card.students.length));
t('Statut payé juste : 4 payés, 2 non', card.students.filter((s) => s.paid).length === 4 && card.paid === 4);
t('Fatima Z Rifi (payé en novembre seulement) = pas payé en décembre', card.students.find((s) => s.full_name === 'Fatima Z Rifi').paid === false);
t('Chaque élève a son niveau et ses matières', card.students.every((s) => s.level_name && s.subjects[0] === 'Mathématiques'));
t('Triés par niveau puis nom', card.students[0].level_name === '1ère Bac' && card.students[0].full_name === 'Adam Drider');
const sec = buildProfsOverview({ month: '2026-12', teachers: [{ id: 7, full_name: 'Prof Manoub', status: 'active' }], teacherSubjects: [], levels: [{ id: 1, name: '1ère Bac' }, { id: 2, name: '2ème Bac SE' }], subjects: [{ id: 1, name: 'Mathématiques' }], students, subscriptions, subscriptionSubjects, payments, role: 'SECRETAIRE' });
t('Secrétaire : liste sans aucun montant', !JSON.stringify(sec.cards[0].students).match(/amount|price/));
fs.writeFileSync('/tmp/profs_mock.json', JSON.stringify(data));
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
