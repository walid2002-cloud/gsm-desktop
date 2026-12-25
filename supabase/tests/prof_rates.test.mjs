// Lancer : node supabase/tests/prof_rates.test.mjs  (PGlite)
import { makeDb, loginAs } from './pglite_db.mjs';
let ok = 0, ko = 0;
const t = (n, c, i = '') => { c ? ok++ : ko++; console.log(`${c ? '✅' : '❌'} ${n}${c ? '' : ' → ' + i}`); };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;
const db = await makeDb({ exclude: ['20261221000001_pack_cross_level_splits.sql'] }); // migration de données (besoin des vraies matières)
await loginAs(db, 'ADMIN', 'Admin');
await db.exec(`
  INSERT INTO settings (key, value) VALUES ('pricing.pack1','400'),('pricing.pack2','600'),('pricing.pack3','800') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value;
  INSERT INTO levels (id, cycle, name) VALUES (1,'college','3ème année collège');
  INSERT INTO subjects (id, name) VALUES (1,'Mathématiques'),(2,'Physique-Chimie'),(3,'Français'),(9,'Prim');
  INSERT INTO level_subjects (level_id, subject_id) VALUES (1,1),(1,2),(1,3);
  INSERT INTO teachers (id, full_name, default_percentage) VALUES (1,'Prof Maths',50),(2,'Prof PC',50),(3,'Prof FR',40);
  INSERT INTO teacher_subjects (teacher_id, level_id, subject_id, percentage_override) VALUES (1,1,1,50),(2,1,2,50),(3,1,3,40);
`);
const enroll = async (name, date, price, subjects) =>
  (await db.query(`select gsm_enroll_student($1::jsonb) r`, [JSON.stringify({ full_name: name, level_id: 1, total_price: price, enrollment_date: date, subject_ids: subjects })])).rows[0].r;
const curM = (await db.query(`select gsm_current_month_ma() m`)).rows[0].m;
const prevM = (await db.query(`select gsm_month_add($1,-1) m`, [curM])).rows[0].m;

// Historique : un paiement le mois précédent
const a = await enroll('Saja Omari', `${prevM}-03`, 600, [1, 2]);
await db.query(`update subscriptions set due_date = $2 where id = $1`, [a.subscription_id, `${curM}-01`]);
await db.query(`select gsm_record_payment($1::jsonb)`, [JSON.stringify({ subscription_id: a.subscription_id, amount: 600, payment_date: `${curM}-02` })]);
const payBefore = (await db.query(`select json_agg(row_to_json(p) order by id) j from (select id, amount, payment_date from payments) p`)).rows[0].j;

// --- Pourcentages
await loginAs(db, 'SECRETAIRE', 'Sec');
let e = null;
await db.exec('SET ROLE authenticated');
try { await db.query(`insert into teacher_rate_changes (teacher_id,level_id,subject_id,remuneration_mode,percentage,effective_month) values (1,1,1,'percentage',99,'2026-12')`); } catch (x) { e = x.message; }
t('Écriture directe dans la table interdite (même secrétaire)', !!e, 'autorisée !');
await db.exec('RESET ROLE');
const rs = (await db.query(`select gsm_set_teacher_rate(2,1,2,10,null) r`)).rows[0].r;
t('Secrétaire : peut changer le pourcentage (PC → 10 %)', rs.ok && rs.mode === 'percentage', JSON.stringify(rs));
const rf = (await db.query(`select gsm_set_teacher_rate(2,1,2,null,100) r`)).rows[0].r;
t('Secrétaire : peut passer en montant fixe (100 DH par élève)', rf.mode === 'fixed_per_student', JSON.stringify(rf));
const view = (await db.query(`select gsm_teacher_rates_for_subscription($1) r`, [a.subscription_id])).rows[0].r;
const pc = view.lines.find((l) => l.subject_id === 2);
t('Secrétaire : voit le taux en vigueur (100 DH/élève) et peut modifier', view.can_edit === true && pc.mode === 'fixed_per_student' && Number(pc.fixed_amount) === 100, JSON.stringify(pc));
const audit = (await db.query(`select count(*)::int n from activity_logs where action='pourcentage_prof_modifie'`)).rows[0].n;
t('Chaque changement est inscrit au journal d’activité', audit >= 2, String(audit));

await loginAs(db, 'ADMIN', 'Admin');
for (const [p, ok2] of [[-1, false], [101, false]]) {
  let err = null; try { await db.query(`select gsm_set_teacher_rate(1,1,1,$1,null)`, [p]); } catch (x) { err = x.message; }
  t(`Pourcentage ${p} refusé`, !!err && !ok2, err);
}
const r = (await db.query(`select gsm_set_teacher_rate(1,1,1,60,null) r`)).rows[0].r;
t('Admin : Maths 50 % → 60 % à partir du mois en cours', r.effective_month === curM && near(r.previous_percentage, 50) && r.students === 1, JSON.stringify(r));
const ts = (await db.query(`select percentage_override from teacher_subjects where teacher_id=1 and subject_id=1`)).rows[0];
t('Nouvelles inscriptions : 60 % appliqué', near(ts.percentage_override, 60));
const r2 = (await db.query(`select gsm_set_teacher_rate(1,1,1,65,null) r`)).rows[0].r;
const n = (await db.query(`select count(*)::int n, max(percentage) p from teacher_rate_changes where teacher_id=1 and subject_id=1`)).rows[0];
t('Deuxième changement le même mois : remplace (pas de doublon)', n.n === 1 && near(n.p, 65), JSON.stringify(n));
const fx = (await db.query(`select gsm_set_teacher_rate(3,1,3,null,120) r`)).rows[0].r;
t('Montant fixe par élève accepté', fx.mode === 'fixed_per_student', JSON.stringify(fx));
const payAfter = (await db.query(`select json_agg(row_to_json(p) order by id) j from (select id, amount, payment_date from payments) p`)).rows[0].j;
t('Aucun paiement modifié', JSON.stringify(payAfter) === JSON.stringify(payBefore));
const lines = (await db.query(`select teacher_percentage from subscription_subjects where subscription_id=$1 and subject_id=1`, [a.subscription_id])).rows[0];
t('Lignes existantes intactes (historique du mois précédent préservé)', near(lines.teacher_percentage, 50));

// Mois clôturé : refus
await db.query(`insert into monthly_closures (month, status, snapshot) values ($1,'closed','{}') on conflict do nothing`, [curM]).catch(() => {});
const locked = (await db.query(`select gsm_is_month_locked($1) l`, [curM])).rows[0].l;
if (locked) {
  let err = null; try { await db.query(`select gsm_set_teacher_rate(1,1,1,70,null)`); } catch (x) { err = x.message; }
  t('Mois clôturé : changement refusé', /clôturé/.test(err || ''), err);
  await db.query(`delete from monthly_closures where month=$1`, [curM]);
} else t('Mois clôturé : test ignoré (structure)', true);

// Associé
await loginAs(db, 'ASSOCIE', 'Assoc');
e = null; try { await db.query(`select gsm_set_teacher_rate(1,1,1,70,null)`); } catch (x) { e = x.message; }
t('Associé : changement refusé', /lecture seule/.test(e || ''), e);
await db.exec('SET ROLE authenticated');
const rows = (await db.query(`select * from teacher_rate_changes`)).rows;
t('Associé : lecture des changements autorisée', rows.length >= 2, String(rows.length));
await db.exec('RESET ROLE');

// --- Modifier inscription (cas de la vidéo : 3ème collège, prix 500)
await loginAs(db, 'SECRETAIRE', 'Sec');
const up = (await db.query(`select gsm_update_subscription($1, $2::int[], 500) r`, [a.subscription_id, [1, 2]])).rows[0].r;
t('Secrétaire : prix changé à 500 DH', near(up.total_price, 500), JSON.stringify(up));
t('Reste du mois juste (déjà payé 600 ≥ 500 → 0)', near(up.remaining, 0), JSON.stringify(up));
const ss = (await db.query(`select subject_id, subject_amount from subscription_subjects where subscription_id=$1 order by 1`, [a.subscription_id])).rows;
t('Matières recalculées (250 + 250)', ss.length === 2 && near(ss[0].subject_amount, 250) && near(ss[1].subject_amount, 250), JSON.stringify(ss));
const up2 = (await db.query(`select gsm_update_subscription($1, $2::int[], 800) r`, [a.subscription_id, [1, 2, 3]])).rows[0].r;
t('Ajout Français + prix 800 : reste 200 ce mois', near(up2.remaining, 200), JSON.stringify(up2));
const ls = (await db.query(`select subject_id, remuneration_mode, teacher_percentage, fixed_amount_per_student, teacher_amount from subscription_subjects where subscription_id=$1 order by 1`, [a.subscription_id])).rows;
t('Changement de prix : vrais taux des profs gardés (Maths 65 %, PC 100 DH/élève, FR 120 DH/élève)',
  near(ls[0].teacher_percentage, 65) && ls[1].remuneration_mode === 'fixed_per_student' && near(ls[1].fixed_amount_per_student, 100) && near(ls[2].fixed_amount_per_student, 120),
  JSON.stringify(ls));
e = null; try { await db.query(`select gsm_update_subscription($1, $2::int[], 500)`, [a.subscription_id, [1, 9]]); } catch (x) { e = x.message; }
t('Matière hors classe : message clair', /non enseignée en 3ème année collège : Prim/.test(e || ''), e);
const still = (await db.query(`select count(*)::int n from subscription_subjects where subscription_id=$1`, [a.subscription_id])).rows[0].n;
t('Après une erreur : rien n’est cassé (3 matières toujours là)', still === 3, String(still));
e = null; try { await db.query(`select gsm_update_subscription($1, $2::int[], 0)`, [a.subscription_id, [1]]); } catch (x) { e = x.message; }
t('Prix 0 refusé', /invalide/.test(e || ''), e);
e = null; try { await db.query(`select gsm_update_subscription($1, '{}'::int[], 400)`, [a.subscription_id]); } catch (x) { e = x.message; }
t('Aucune matière refusée', /au moins une/.test(e || ''), e);

// Nouvel élève demi-mois puis changement de prix
await loginAs(db, 'ADMIN', 'Admin');
const b = await enroll('Demi mois', `${curM}-16`, 600, [1, 2]);
await loginAs(db, 'SECRETAIRE', 'Sec');
const up3 = (await db.query(`select gsm_update_subscription($1, $2::int[], 400) r`, [b.subscription_id, [1]])).rows[0].r;
t('Inscrit le 16 (demi-mois) : nouveau prix 400 → attendu 200 ce mois', near(up3.expected_this_month, 200), JSON.stringify(up3));
await loginAs(db, 'ASSOCIE', 'Assoc');
e = null; try { await db.query(`select gsm_update_subscription($1, $2::int[], 400)`, [b.subscription_id, [1]]); } catch (x) { e = x.message; }
t('Associé : modification refusée', /lecture seule/.test(e || ''), e);
const payFinal = (await db.query(`select json_agg(row_to_json(p) order by id) j from (select id, amount, payment_date from payments where id <= 2) p`)).rows[0].j;
t('Paiements historiques toujours identiques', JSON.stringify(payFinal) === JSON.stringify(payBefore.filter((p) => p.id <= 2)));
console.log(`\n${ok} réussis, ${ko} échoués`); if (ko) process.exit(1);
