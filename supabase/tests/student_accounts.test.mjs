// Lancer : node supabase/tests/student_accounts.test.mjs
import { makeDb, loginAs } from './pglite_db.mjs';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const err = async (sql, params = []) => { try { await db.query(sql, params); return null; } catch (x) { return x.message; } };
const db = await makeDb({ exclude: ['20261221000001_pack_cross_level_splits.sql'] });
// extensions.crypt comme sur Supabase
await db.exec(`CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE OR REPLACE FUNCTION extensions.crypt(a text, b text) RETURNS text LANGUAGE sql AS $$ SELECT public.crypt(a, b) $$;
  CREATE OR REPLACE FUNCTION extensions.gen_salt(a text) RETURNS text LANGUAGE sql AS $$ SELECT public.gen_salt(a) $$;`);
const adminId = await loginAs(db, 'ADMIN', 'Admin');
await db.exec(`
  INSERT INTO settings (key, value) VALUES ('pricing.pack1','400'),('pricing.pack2','600'),('pricing.pack3','800') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value;
  INSERT INTO levels (id, cycle, name) VALUES (1,'lycee','1ère Bac');
  INSERT INTO subjects (id, name) VALUES (1,'Mathématiques'),(2,'Physique');
  INSERT INTO level_subjects (level_id, subject_id) VALUES (1,1),(1,2);
  INSERT INTO teachers (id, full_name, default_percentage) VALUES (1,'Prof Manoub',50);
  INSERT INTO teacher_subjects (teacher_id, level_id, subject_id) VALUES (1,1,1),(1,1,2);
`);
const e1 = (await db.query(`select gsm_enroll_student($1::jsonb) r`, [JSON.stringify({ full_name: 'Saja Omari', level_id: 1, total_price: 600, enrollment_date: '2026-12-03', subject_ids: [1, 2] })])).rows[0].r;
const e2 = (await db.query(`select gsm_enroll_student($1::jsonb) r`, [JSON.stringify({ full_name: 'Adam Drider', level_id: 1, total_price: 400, enrollment_date: '2026-12-03', subject_ids: [1] })])).rows[0].r;

// Création du compte par l'admin
const uid = (await db.query(`select gsm_create_student_account($1, 'saja@eleve.ma', 'Saja2026!') r`, [e1.student_id])).rows[0].r;
const prof = (await db.query(`select role, student_id, name from profiles where id = $1`, [uid])).rows[0];
t('Admin crée le compte : rôle Élève lié à Saja', prof.role === 'ELEVE' && prof.student_id === e1.student_id && prof.name === 'Saja Omari', JSON.stringify(prof));
t('Mot de passe chiffré (pas en clair)', !(await db.query(`select encrypted_password from auth.users where id=$1`, [uid])).rows[0].encrypted_password.includes('Saja2026'));
t('Deuxième compte pour le même élève refusé', /déjà un compte/.test(await err(`select gsm_create_student_account($1, 'autre@eleve.ma', 'abcdef12')`, [e1.student_id]) || ''));
t('Mot de passe trop court refusé', /trop court/.test(await err(`select gsm_create_student_account($1, 'adam@eleve.ma', '123')`, [e2.student_id]) || ''));
await loginAs(db, 'SECRETAIRE', 'Wafae');
t('Secrétaire : ne peut pas créer de compte élève', !!(await err(`select gsm_create_student_account($1, 'adam@eleve.ma', 'abcdef12')`, [e2.student_id])));

// Connexion comme l'élève
await db.query(`UPDATE public._test_session SET uid = $1`, [uid]);
const me = (await db.query(`select gsm_me() r`)).rows[0].r.user;
t('Élève connecté : gsm_me donne rôle ELEVE et son numéro d’élève', me.role === 'ELEVE' && me.student_id === e1.student_id, JSON.stringify(me));
const fiche = (await db.query(`select gsm_student_me() r`)).rows[0].r;
t('Sa fiche : nom, classe, matières', fiche.full_name === 'Saja Omari' && fiche.level_name === '1ère Bac' && fiche.subjects.length === 2, JSON.stringify(fiche));
t('Sa fiche ne contient aucun montant', !/price|amount|paid|remaining|total/i.test(JSON.stringify(fiche)));
const up = (await db.query(`select gsm_student_update_contact('06 12 34 56 78', $1) r`, [`${e1.student_id}/photo-1.jpg`])).rows[0].r;
t('Il ajoute son numéro et sa photo → enregistrés', up.student_phone === '0612345678' && up.photo_path === `${e1.student_id}/photo-1.jpg`, JSON.stringify(up));
const row = (await db.query(`select student_phone, photo_path from students where id=$1`, [e1.student_id])).rows[0];
t('Dans la table élèves aussi', row.student_phone === '0612345678' && row.photo_path === `${e1.student_id}/photo-1.jpg`);
t('Numéro invalide refusé', /invalide/.test(await err(`select gsm_student_update_contact('12345', null)`) || ''));
t('Photo dans le dossier d’un autre élève refusée', /Photo invalide/.test(await err(`select gsm_student_update_contact('0612345678', $1)`, [`${e2.student_id}/x.jpg`]) || ''));

// Ce que l'élève ne peut PAS faire
const blocked = [
  ['changer son nom dans la table élèves', `update students set full_name='X' where id=${e1.student_id}`],
  ['changer le numéro d’un autre élève', `update students set student_phone='0600000000' where id=${e2.student_id}`],
  ['se donner le rôle admin', `update profiles set role='ADMIN' where id='${uid}'`],
  ['encaisser un paiement', `select gsm_record_payment('{"subscription_id":${e1.subscription_id},"amount":10,"payment_date":"2026-12-25"}'::jsonb)`],
  ['inscrire un élève', `select gsm_enroll_student('{"full_name":"X","level_id":1,"total_price":400,"enrollment_date":"2026-12-25","subject_ids":[1]}'::jsonb)`],
  ['voir le tableau de bord', `select gsm_dashboard()`],
  ['voir les chiffres du centre', `select gsm_admin_finance_context('2026-12')`],
  ['voir la paie des profs', `select gsm_payroll_context('2026-12')`],
  ['voir la liste à appeler', `select gsm_call_list()`],
  ['voir le suivi des profs', `select gsm_profs_overview('2026-12')`],
  ['donner une avance', `select gsm_record_teacher_advance(1, 100, '2026-12-25', null)`],
  ['créer un compte', `select gsm_create_student_account(${e2.student_id}, 'x@x.ma', 'abcdef12')`],
];
for (const [n, sql] of blocked) t(`Élève : ${n} → refusé`, !!(await err(sql)), 'AUTORISÉ !');
await db.exec('GRANT SELECT ON public._test_session TO authenticated; SET ROLE authenticated');
const readOthers = (await db.query(`select count(*)::int n from students`)).rows[0].n;
t('Élève : ne voit pas la liste des élèves (0 ligne)', readOthers === 0, String(readOthers));
const readPay = (await db.query(`select count(*)::int n from payments`)).rows[0].n;
t('Élève : ne voit aucun paiement (0 ligne)', readPay === 0, String(readPay));
const readProfiles = (await db.query(`select count(*)::int n from profiles`)).rows[0].n;
t('Élève : ne voit que son propre compte', readProfiles === 1, String(readProfiles));
const readTeachers = (await db.query(`select count(*)::int n from teachers`)).rows[0].n;
t('Élève : ne voit pas les profs (0 ligne)', readTeachers === 0, String(readTeachers));
await db.exec('RESET ROLE');

// Correctif sécurité : une secrétaire ne peut plus se faire admin
const secId = await loginAs(db, 'SECRETAIRE', 'Wafae');
t('Secrétaire : se donner le rôle admin → refusé (faille corrigée)', /administrateur/.test(await err(`update profiles set role='ADMIN' where id='${secId}'`) || ''));
t('Secrétaire : peut toujours changer son nom', !(await err(`update profiles set name='Wafae B' where id='${secId}'`)));
t('Secrétaire : encaisse toujours normalement', !(await err(`select gsm_record_payment('{"subscription_id":${e2.subscription_id},"amount":10,"payment_date":"2026-12-25"}'::jsonb)`)));
t('Secrétaire : voit le numéro ajouté par l’élève', (await db.query(`select student_phone from students where id=$1`, [e1.student_id])).rows[0].student_phone === '0612345678');
await db.query(`UPDATE public._test_session SET uid = $1`, [adminId]);
t('Admin : peut désactiver un compte élève', !(await err(`update profiles set status='disabled' where id='${uid}'`)));
await db.query(`UPDATE public._test_session SET uid = $1`, [uid]);
t('Compte élève désactivé : plus d’accès', !!(await err(`select gsm_student_me()`)));
for (const role of ['ASSOCIE', 'PROPRIETAIRE']) {
  await loginAs(db, role, role);
  t(`${role} : accès au personnel inchangé (gsm_me)`, !(await err(`select gsm_me()`)));
  t(`${role} : ne peut pas se donner le rôle admin`, !!(await err(`update profiles set role='ADMIN' where id=auth.uid()`)));
}
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
