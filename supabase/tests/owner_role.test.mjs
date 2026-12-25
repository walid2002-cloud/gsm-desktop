// Lancer : node supabase/tests/owner_role.test.mjs
import { makeDb, loginAs } from './pglite_db.mjs';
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
const en = (await db.query(`select gsm_enroll_student($1::jsonb) r`, [JSON.stringify({ full_name: 'Saja', level_id: 1, total_price: 400, enrollment_date: '2026-12-03', subject_ids: [1] })])).rows[0].r;
await db.query(`insert into charges (name, amount, charge_date) values ('Loyer', 1500, '2026-12-03'), ('Eau', 80, '2026-12-24')`);
await db.query(`insert into teacher_payments (teacher_id, amount, period_start, period_end, status, paid_at) values (1, 150, '2026-12-01', '2026-12-31', 'paye', '2026-12-03 10:00:00')`);
await db.query(`select gsm_toggle_registration_fee($1, '2026-12', true, null)`, [en.student_id]);

await loginAs(db, 'PROPRIETAIRE', 'Chof');
const me = (await db.query(`select gsm_me() r`)).rows[0].r;
t('Propriétaire : connexion reconnue (gsm_me)', me.user.role === 'PROPRIETAIRE', JSON.stringify(me));
const fin = (await db.query(`select gsm_admin_finance_context('2026-12') r`)).rows[0].r;
t('Propriétaire : lit les chiffres du mois', fin.payments.length === 1 && fin.charges.length === 2, JSON.stringify({ p: fin.payments.length, c: fin.charges.length }));
const cash = (await db.query(`select gsm_owner_cash('2026-12-03','2026-12-03') r`)).rows[0].r;
t('Caisse du 3 : 1 paiement 400 DH avec nom', cash.payments.length === 1 && cash.payments[0].student_name === 'Saja' && Number(cash.payments[0].amount) === 400, JSON.stringify(cash.payments));
t('Caisse du 3 : charge Loyer 1500 + salaire versé 150', cash.charges.length === 1 && cash.teacher_payouts.length === 1 && Number(cash.teacher_payouts[0].amount) === 150, JSON.stringify(cash));
let e = null; try { await db.query(`select gsm_owner_cash('2026-01-01','2026-12-31')`); } catch (x) { e = x.message; }
t('Période trop longue refusée', /invalide/.test(e || ''), e);
for (const [n, sql] of [
  ['encaisser', `select gsm_record_payment('{"subscription_id":${en.subscription_id},"amount":10,"payment_date":"2026-12-25"}'::jsonb)`],
  ['inscrire', `select gsm_enroll_student('{"full_name":"X","level_id":1,"total_price":400,"enrollment_date":"2026-12-25","subject_ids":[1]}'::jsonb)`],
  ['ajouter une charge', `insert into charges (name, amount, charge_date) values ('X', 1, '2026-12-25')`],
  ['changer un pourcentage', `select gsm_set_teacher_rate(1,1,1,60,null)`],
]) {
  let err = null; try { await db.query(sql); } catch (x) { err = x.message; }
  t(`Propriétaire : ${n} refusé`, !!err, 'autorisé !');
}
await loginAs(db, 'SECRETAIRE', 'Sec');
e = null; try { await db.query(`select gsm_owner_cash('2026-12-03','2026-12-03')`); } catch (x) { e = x.message; }
t('Secrétaire : n’a pas accès à la caisse du propriétaire', /direction/.test(e || ''), e);
e = null; try { await db.query(`select gsm_admin_finance_context('2026-12')`); } catch (x) { e = x.message; }
t('Secrétaire : chiffres financiers toujours refusés', !!e, 'autorisé !');
await loginAs(db, 'ADMIN', 'Admin');
const ok2 = (await db.query(`select gsm_owner_cash('2026-12-01','2026-12-25') r`)).rows[0].r;
t('Admin : peut aussi voir la caisse', ok2.payments.length === 1);
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
