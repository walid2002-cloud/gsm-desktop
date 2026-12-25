// Lancer : node supabase/tests/teacher_advances.test.mjs
import { makeDb, loginAs } from './pglite_db.mjs';
import { buildSalaryBoard } from '../../client/src/logic/teacherPayroll.js';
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
for (const n of ['Saja', 'Adam']) await db.query(`select gsm_enroll_student($1::jsonb)`, [JSON.stringify({ full_name: n, level_id: 1, total_price: 400, enrollment_date: '2026-12-03', subject_ids: [1] })]);
const ctx = (fin) => {
  const by = (arr, k) => Object.fromEntries((arr || []).map((x) => [x[k], x]));
  const ssBy = {}; for (const ss of fin.subscription_subjects || []) (ssBy[ss.subscription_id] ||= []).push(ss);
  return { payments: fin.payments, subscriptionSubjectsBySubId: ssBy, subscriptionsById: by(fin.subscriptions, 'id'), studentsById: by(fin.students, 'id'), teachers: fin.teachers, levels: fin.levels, subjects: fin.subjects, teacherPayments: fin.teacher_payments };
};
const card = async () => buildSalaryBoard('2026-12', ctx((await db.query(`select gsm_payroll_context('2026-12') r`)).rows[0].r)).cards.find((c) => c.teacher_id === 1);
const before = await card();
t('Avant : rien versé', Number(before.paid) === 0, JSON.stringify(before.paid));

await loginAs(db, 'SECRETAIRE', 'Wafae');
const a = (await db.query(`select gsm_record_teacher_advance(1, 150, '2026-12-25', 'pour le transport') r`)).rows[0].r;
t('Secrétaire : avance enregistrée', a.ok && a.id > 0, JSON.stringify(a));
const after = await card();
t('Salaire : déjà versé = 150, reste = salaire − 150', Math.abs(after.paid - 150) < 0.01 && Math.abs(after.amount - before.amount) < 0.01, JSON.stringify({ paid: after.paid, amount: after.amount }));
const list = (await db.query(`select gsm_teacher_advances('2026-12') r`)).rows[0].r;
t('Liste du mois : 1 avance, nom du prof, note sans « Avance »', list.length === 1 && list[0].teacher_name === 'Prof Manoub' && list[0].note === 'pour le transport' && list[0].mine === true, JSON.stringify(list));
t('Avance d’un autre mois absente', (await db.query(`select gsm_teacher_advances('2026-11') r`)).rows[0].r.length === 0);
let e = null; try { await db.query(`select gsm_record_teacher_advance(1, 0, '2026-12-25', null)`); } catch (x) { e = x.message; }
t('Montant 0 refusé', /supérieur/.test(e || ''), e);
e = null; try { await db.query(`select gsm_record_teacher_advance(999, 100, '2026-12-25', null)`); } catch (x) { e = x.message; }
t('Prof inconnu refusé', /introuvable/.test(e || ''), e);
e = null; try { await db.query(`select gsm_delete_teacher_advance($1)`, [a.id]); } catch (x) { e = x.message; }
const sameDay = !e;
t('Secrétaire : peut annuler sa propre avance (saisie aujourd’hui)', sameDay, e);

await loginAs(db, 'ADMIN', 'Admin');
const b = (await db.query(`select gsm_record_teacher_advance(1, 200, '2026-12-20', null) r`)).rows[0].r;
await loginAs(db, 'SECRETAIRE', 'Wafae');
e = null; try { await db.query(`select gsm_delete_teacher_advance($1)`, [b.id]); } catch (x) { e = x.message; }
t('Secrétaire : ne peut pas annuler l’avance de l’admin', /administration/.test(e || ''), e);
await loginAs(db, 'ADMIN', 'Admin');
e = null; try { await db.query(`select gsm_delete_teacher_advance($1)`, [b.id]); } catch (x) { e = x.message; }
t('Admin : peut annuler une avance', !e, e);
const pid = (await db.query(`select id from teacher_payments where notes is null or notes not like 'Avance%' limit 1`)).rows[0]?.id;
if (pid) { e = null; try { await db.query(`select gsm_delete_teacher_advance($1)`, [pid]); } catch (x) { e = x.message; } t('Un vrai paiement de salaire ne peut pas être effacé ici', /introuvable/.test(e || ''), e); }
for (const role of ['ASSOCIE', 'PROPRIETAIRE']) {
  await loginAs(db, role, role);
  e = null; try { await db.query(`select gsm_record_teacher_advance(1, 50, '2026-12-25', null)`); } catch (x) { e = x.message; }
  t(`${role} : ne peut pas donner d’avance`, !!e);
  e = null; try { await db.query(`select gsm_teacher_advances('2026-12')`); } catch (x) { e = x.message; }
  t(`${role} : peut voir les avances`, !e, e);
}
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
