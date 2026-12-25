// Lancer : node supabase/tests/secretary_payroll.test.mjs
import { makeDb, loginAs } from './pglite_db.mjs';
import { buildSalaryBoard } from '../../client/src/logic/teacherPayroll.js';
import { buildTeacherGroups } from '../../client/src/logic/teacherSheet.js';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const db = await makeDb({ exclude: ['20261221000001_pack_cross_level_splits.sql'] });
await loginAs(db, 'ADMIN', 'Admin');
await db.exec(`
  INSERT INTO settings (key, value) VALUES ('pricing.pack1','400'),('pricing.pack2','600'),('pricing.pack3','800') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value;
  INSERT INTO levels (id, cycle, name) VALUES (1,'lycee','1ère Bac');
  INSERT INTO subjects (id, name) VALUES (1,'Maths');
  INSERT INTO level_subjects (level_id, subject_id) VALUES (1,1);
  INSERT INTO teachers (id, full_name, default_percentage) VALUES (1,'Prof Manoub',50);
  INSERT INTO teacher_subjects (teacher_id, level_id, subject_id) VALUES (1,1,1);
`);
const ids = [];
for (const n of ['Saja', 'Adam', 'Aya']) {
  ids.push((await db.query(`select gsm_enroll_student($1::jsonb) r`, [JSON.stringify({ full_name: n, level_id: 1, total_price: 400, enrollment_date: '2026-12-03', subject_ids: [1] })])).rows[0].r);
}
await db.query(`select gsm_record_payment($1::jsonb)`, [JSON.stringify({ subscription_id: ids[0].subscription_id, amount: 400, payment_date: '2026-12-04' })]);
await db.query(`select gsm_record_payment($1::jsonb)`, [JSON.stringify({ subscription_id: ids[1].subscription_id, amount: 400, payment_date: '2026-12-05' })]);
await db.query(`insert into charges (name, amount, charge_date) values ('Loyer', 1500, '2026-12-03')`);

const ctx = (fin) => {
  const by = (arr, k) => Object.fromEntries((arr || []).map((x) => [x[k], x]));
  const ssBy = {};
  for (const ss of fin.subscription_subjects || []) (ssBy[ss.subscription_id] ||= []).push(ss);
  return { payments: fin.payments, subscriptionSubjectsBySubId: ssBy, subscriptionsById: by(fin.subscriptions, 'id'), studentsById: by(fin.students, 'id'), teachers: fin.teachers, levels: fin.levels, subjects: fin.subjects, teacherPayments: fin.teacher_payments };
};
const adminFin = (await db.query(`select gsm_admin_finance_context('2026-12') r`)).rows[0].r;
const adminBoard = buildSalaryBoard('2026-12', ctx(adminFin));

await loginAs(db, 'SECRETAIRE', 'Wafae');
const fin = (await db.query(`select gsm_payroll_context('2026-12') r`)).rows[0].r;
const totalPaid = fin.payments.reduce((a, p) => a + Number(p.amount), 0);
t('Secrétaire : reçoit les mêmes paiements que l’admin', fin.payments.length === adminFin.payments.length && fin.subscription_subjects.length === 3, JSON.stringify({ p: fin.payments.length }));
t('Secrétaire : ne reçoit pas les charges du centre', !('charges' in fin));
const board = buildSalaryBoard('2026-12', ctx(fin));
const card = board.cards.find((c) => c.teacher_id === 1);
t(`Salaire Prof Manoub = 50 % de ${totalPaid} DH encaissés`, card && Math.abs(card.amount - totalPaid / 2) < 0.01, JSON.stringify(card && card.amount));
t('Même salaire que celui calculé pour l’admin', Math.abs(board.total - adminBoard.total) < 0.01, `${board.total} vs ${adminBoard.total}`);
const sections = [{ level_name: '1ère Bac', subject_name: 'Maths', payment_lists: { paid: [{ student_id: ids[0].student_id, full_name: 'Saja' }, { student_id: ids[1].student_id, full_name: 'Adam' }], unpaid: [{ student_id: ids[2].student_id, full_name: 'Aya' }] } }];
const { groups, amount } = buildTeacherGroups(sections, card.lines, { paidOnly: true });
t('PDF secrétaire : seuls les élèves qui ont payé, salaire = salaire de la carte', groups[0].students.every((x) => x.paid > 0) && Math.abs(amount - card.amount) < 0.01, JSON.stringify({ amount, n: groups[0].students.length }));
let e = null; try { await db.query(`select gsm_admin_finance_context('2026-12')`); } catch (x) { e = x.message; }
t('Secrétaire : chiffres complets du centre toujours refusés', !!e);
e = null; try { await db.query(`select gsm_set_teacher_rate(1,1,1,60,null)`); } catch (x) { e = x.message; }
t('Secrétaire : peut toujours changer un pourcentage (inchangé)', !e, e);
for (const role of ['ASSOCIE', 'PROPRIETAIRE', 'ADMIN']) {
  await loginAs(db, role, role);
  e = null; try { await db.query(`select gsm_payroll_context('2026-12')`); } catch (x) { e = x.message; }
  t(`${role} : accès à la paie`, !e, e);
}
await db.exec(`set role anon`).catch(() => {});
e = null; try { await db.query(`select gsm_payroll_context('2026-12')`); } catch (x) { e = x.message; }
t('Visiteur non connecté : refusé', !!e);
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
