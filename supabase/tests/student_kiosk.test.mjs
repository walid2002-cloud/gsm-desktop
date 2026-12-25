// Lancer : node supabase/tests/student_kiosk.test.mjs
import { makeDb, loginAs } from './pglite_db.mjs';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const db = await makeDb({ exclude: ['20261221000001_pack_cross_level_splits.sql'] });
const err = async (sql, params = []) => { try { await db.query(sql, params); return null; } catch (x) { return x.message; } };
await db.exec(`CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE OR REPLACE FUNCTION extensions.crypt(a text, b text) RETURNS text LANGUAGE sql AS $$ SELECT public.crypt(a, b) $$;
  CREATE OR REPLACE FUNCTION extensions.gen_salt(a text) RETURNS text LANGUAGE sql AS $$ SELECT public.gen_salt(a) $$;`);
const adminId = await loginAs(db, 'ADMIN', 'Admin');
await db.exec(`
  INSERT INTO settings (key, value) VALUES ('pricing.pack1','400'),('pricing.pack2','600'),('pricing.pack3','800') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value;
  INSERT INTO levels (id, cycle, name) VALUES (1,'lycee','1ère Bac');
  INSERT INTO subjects (id, name) VALUES (1,'Mathématiques');
  INSERT INTO level_subjects (level_id, subject_id) VALUES (1,1);
  INSERT INTO teachers (id, full_name, default_percentage) VALUES (1,'Prof Manoub',50);
  INSERT INTO teacher_subjects (teacher_id, level_id, subject_id) VALUES (1,1,1);
`);
const enroll = async (n, phone) => (await db.query(`select gsm_enroll_student($1::jsonb) r`, [JSON.stringify({ full_name: n, level_id: 1, total_price: 400, enrollment_date: '2026-12-03', subject_ids: [1], student_phone: phone })])).rows[0].r;
const saja = await enroll('Saja Omari', null);
const adam = await enroll('Adam Drider', '0611111111');
const kid = (await db.query(`select gsm_create_student_kiosk_account('eleves.gsm@gmail.com', 'Commun2026') r`)).rows[0].r;
const p = (await db.query(`select role, student_id, name from profiles where id=$1`, [kid])).rows[0];
t('Admin crée le compte commun (rôle Élève, aucun élève lié)', p.role === 'ELEVE' && p.student_id === null, JSON.stringify(p));
await loginAs(db, 'SECRETAIRE', 'Wafae');
t('Secrétaire : ne peut pas créer le compte commun', !!(await err(`select gsm_create_student_kiosk_account('x@gmail.com','abcdef12')`)));

await db.query(`UPDATE public._test_session SET uid = $1`, [kid]);
t('Compte commun : connexion reconnue (gsm_me)', (await db.query(`select gsm_me() r`)).rows[0].r.user.role === 'ELEVE');
const found = (await db.query(`select gsm_kiosk_find_students('saj') r`)).rows[0].r;
t('Chercher « saj » → Saja, avec ce qui manque', found.length === 1 && found[0].full_name === 'Saja Omari' && found[0].needs_phone === true && found[0].needs_photo === true, JSON.stringify(found));
t('La recherche ne montre aucun numéro', !JSON.stringify((await db.query(`select gsm_kiosk_find_students('a') r`)).rows[0].r).includes('061'));
t('Recherche d’une seule lettre → rien', (await db.query(`select gsm_kiosk_find_students('a') r`)).rows[0].r.length === 0);
const adamF = (await db.query(`select gsm_kiosk_find_students('adam') r`)).rows[0].r[0];
t('Adam : numéro déjà là (needs_phone = false)', adamF.needs_phone === false);
const r = (await db.query(`select gsm_kiosk_fill($1, '06 22 33 44 55', $2) r`, [saja.student_id, `${saja.student_id}/photo-1.jpg`])).rows[0].r;
t('Saja complète numéro + photo', r.ok && r.phone_saved && r.photo_saved, JSON.stringify(r));
const row = (await db.query(`select student_phone, photo_path from students where id=$1`, [saja.student_id])).rows[0];
t('Enregistrés dans la base', row.student_phone === '0622334455' && row.photo_path === `${saja.student_id}/photo-1.jpg`, JSON.stringify(row));
t('Remplacer le numéro de Saja → refusé', /déjà enregistré/.test(await err(`select gsm_kiosk_fill($1, '0699999999', null)`, [saja.student_id]) || ''));
t('Remplacer la photo de Saja → refusé', /déjà enregistrée/.test(await err(`select gsm_kiosk_fill($1, null, $2)`, [saja.student_id, `${saja.student_id}/photo-2.jpg`]) || ''));
t('Remplacer le numéro d’Adam → refusé', /déjà enregistré/.test(await err(`select gsm_kiosk_fill($1, '0699999999', null)`, [adam.student_id]) || ''));
const ra = (await db.query(`select gsm_kiosk_fill($1, null, $2) r`, [adam.student_id, `${adam.student_id}/p.jpg`])).rows[0].r;
t('Adam peut quand même ajouter sa photo (elle manquait)', ra.photo_saved && !ra.phone_saved);
t('Photo rangée dans le dossier d’un autre → refusée', /Photo invalide/.test(await err(`select gsm_kiosk_fill($1, null, $2)`, [saja.student_id, `${adam.student_id}/x.jpg`]) || ''));
t('Numéro invalide refusé', /invalide/.test(await err(`select gsm_kiosk_fill($1, '123', null)`, [saja.student_id]) || ''));
t('Rien à ajouter → message clair', /Ajoute/.test(await err(`select gsm_kiosk_fill($1, '', null)`, [saja.student_id]) || ''));
const log = (await db.query(`select count(*)::int n from activity_logs where action='eleve_complete_fiche'`)).rows[0].n;
t('Chaque ajout est noté dans le journal d’activité', log === 2, String(log));
for (const [n, sql] of [
  ['voir sa fiche individuelle (pas de fiche liée)', `select gsm_student_me()`],
  ['encaisser', `select gsm_record_payment('{"subscription_id":${saja.subscription_id},"amount":10,"payment_date":"2026-12-25"}'::jsonb)`],
  ['tableau de bord', `select gsm_dashboard()`],
  ['écrire dans le journal directement', `insert into activity_logs (action) values ('x')`],
  ['changer un nom', `update students set full_name='X' where id=${saja.student_id}`],
  ['se faire admin', `update profiles set role='ADMIN' where id='${kid}'`],
]) t(`Compte commun : ${n} → refusé`, !!(await err(sql)), 'AUTORISÉ !');
await db.exec('GRANT SELECT ON public._test_session TO authenticated; SET ROLE authenticated');
t('Compte commun : ne lit pas la table élèves', (await db.query(`select count(*)::int n from students`)).rows[0].n === 0);
await db.exec('RESET ROLE');
// Un élève avec son propre compte n'a pas accès à la recherche commune
const uid = (await (async () => { await db.query(`UPDATE public._test_session SET uid = $1`, [adminId]); return (await db.query(`select gsm_create_student_account($1, 'adam@gmail.com', 'Adam2026!') r`, [adam.student_id])).rows[0].r; })());
await db.query(`UPDATE public._test_session SET uid = $1`, [uid]);
t('Compte individuel : pas accès à la recherche commune', !!(await err(`select gsm_kiosk_find_students('saj')`)));
await loginAs(db, 'SECRETAIRE', 'Wafae');
t('Secrétaire : voit le numéro ajouté', (await db.query(`select student_phone from students where id=$1`, [saja.student_id])).rows[0].student_phone === '0622334455');
t('Secrétaire : peut toujours changer le numéro (elle seule)', !(await err(`update students set student_phone='0677777777' where id=${saja.student_id}`)));
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
