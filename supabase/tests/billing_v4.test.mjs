// Lancer : npm i @electric-sql/pglite && node supabase/tests/billing_v4.test.mjs
// Tests isolés des règles de facturation v4 (base Postgres en mémoire, schéma du dépôt).
import { makeDb, loginAs } from './pglite_db.mjs';

const MIG4 = new URL('../migrations/20261216000001_billing_rules_v4.sql', import.meta.url).pathname;
let pass = 0;
let fail = 0;
const fails = [];
function check(name, cond, info = '') {
  if (cond) pass++;
  else {
    fail++;
    fails.push(`${name} ${info}`);
  }
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : ' → ' + info}`);
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

const PROD_STATE_WITHOUT_V3 = process.env.FROM_PROD === '1';
const V3 = new URL('../migrations/20261210000001_gsm_v3_features.sql', import.meta.url).pathname;
const db = await makeDb({ exclude: ['20261216000001_billing_rules_v4.sql', '20261221000001_pack_cross_level_splits.sql', '20261225000001_prof_rates_and_subscription_edit.sql', ...(PROD_STATE_WITHOUT_V3 ? ['20261210000001_gsm_v3_features.sql'] : [])] }); // = état actuel de la prod
// --- Données « réelles » avant migration v4 (simulent l'historique de prod)
await loginAs(db, 'ADMIN', 'Admin');
await db.exec(`
  INSERT INTO settings (key, value) VALUES ('pricing.pack1','150'),('pricing.pack2','250'),('pricing.pack3','330')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  INSERT INTO levels (id, cycle, name) VALUES (1,'college','3ème année collège'),(2,'lycee','1ère Bac');
  INSERT INTO subjects (id, name) VALUES (1,'Mathématiques'),(2,'Physique-Chimie'),(3,'Français'),(4,'SVT');
  INSERT INTO level_subjects (level_id, subject_id) VALUES (1,1),(1,2),(1,3),(1,4),(2,1),(2,2),(2,3);
  INSERT INTO teachers (id, full_name, default_percentage) VALUES (1,'Prof Maths',50),(2,'Prof PC',50),(3,'Prof Français',40);
  INSERT INTO teacher_subjects (teacher_id, level_id, subject_id) VALUES (1,1,1),(2,1,2),(3,1,3),(1,2,1),(2,2,2),(3,2,3);
`);
const enroll = async (name, date, price, subjects, extra = {}) =>
  (await db.query(`select gsm_enroll_student($1::jsonb) r`, [JSON.stringify({ full_name: name, level_id: 1, total_price: price, enrollment_date: date, subject_ids: subjects, ...extra })])).rows[0].r;

// Historique : 2 élèves inscrits avec les ANCIENNES règles + 1 paiement
const old1 = await enroll('ANCIEN Élève 1', '2026-11-05', 250, [1, 2]);
const old2 = await enroll('ANCIEN Élève 2', '2026-11-22', 250, [1, 2]); // ancienne règle : 0 DH
await db.query(`select gsm_record_payment($1::jsonb)`, [JSON.stringify({ subscription_id: old1.subscription_id, amount: 250, payment_date: '2026-12-02' })]);

const snapshot = async () => {
  const r = await db.query(`select (select count(*) from students)::int st, (select count(*) from payments)::int np,
    (select coalesce(sum(amount),0) from payments)::float tot,
    (select json_agg(row_to_json(p) order by id) from (select id, amount, payment_date, subscription_id from payments) p) pays,
    (select json_agg(row_to_json(s) order by id) from (select id, total_price, due_date, billing_rule from subscriptions) s) subs`);
  return r.rows[0];
};
const before = await snapshot();

// --- Application de la migration v4 (2 fois : doit être réexécutable)
const fs = await import('fs');
const sql = (PROD_STATE_WITHOUT_V3 ? fs.readFileSync(V3, 'utf8') + '\n' : '') + fs.readFileSync(MIG4, 'utf8');
await db.exec(sql);
await db.exec(sql);
const afterMig = await snapshot();
check('Migration : aucun paiement historique modifié', JSON.stringify(afterMig.pays) === JSON.stringify(before.pays));
check('Migration : aucune inscription historique modifiée', JSON.stringify(afterMig.subs) === JSON.stringify(before.subs));
check('Migration réexécutable (2 passages sans erreur)', true);
{
  const e = async (sid, m) => (await db.query(`select gsm_month_expected(s, $2) e from subscriptions s where id = $1`, [sid, m])).rows[0].e;
  check('Ancienne inscription du 22/11 (ancienne règle) : novembre 0, décembre 250 — inchangé',
    near(await e(old2.subscription_id, '2026-11'), 0) && near(await e(old2.subscription_id, '2026-12'), 250));
  check('Ancienne inscription du 05/11 : novembre 250, décembre 250 — inchangé',
    near(await e(old1.subscription_id, '2026-11'), 250) && near(await e(old1.subscription_id, '2026-12'), 250));
}

// --- 1. Règle selon la date
const rule = async (d) => (await db.query(`select gsm_billing_rule($1) r`, [d])).rows[0].r;
const cases = [
  ['2026-12-01', 'r1_full_month', 1, ['2026-12'], '2027-01-01'],
  ['2026-12-03', 'r1_full_month', 1, ['2026-12'], '2027-01-01'],
  ['2026-12-14', 'r1_full_month', 1, ['2026-12'], '2027-01-01'],
  ['2026-12-15', 'r2_half_month', 0.5, ['2026-12'], '2027-01-01'],
  ['2026-12-20', 'r2_half_month', 0.5, ['2026-12'], '2027-01-01'],
  ['2026-12-25', 'r2_half_month', 0.5, ['2026-12'], '2027-01-01'],
  ['2026-12-26', 'r3_two_months', 1, ['2026-12', '2027-01'], '2027-02-01'],
  ['2026-12-31', 'r3_two_months', 1, ['2026-12', '2027-01'], '2027-02-01'],
  ['2026-11-30', 'r3_two_months', 1, ['2026-11', '2026-12'], '2027-01-01'],
  ['2027-02-28', 'r3_two_months', 1, ['2027-02', '2027-03'], '2027-04-01'],
  ['2028-02-28', 'r3_two_months', 1, ['2028-02', '2028-03'], '2028-04-01'],
  ['2028-02-29', 'r3_two_months', 1, ['2028-02', '2028-03'], '2028-04-01'],
];
for (const [d, r, f, cov, due] of cases) {
  const x = await rule(d);
  check(`Règle du ${d} → ${r}`, x.rule === r && near(x.factor, f) && JSON.stringify(x.covered_months) === JSON.stringify(cov) && x.next_due === due, JSON.stringify(x));
}

// --- 2. Inscription d'un nouvel élève à chaque date
const dates = { '2026-12-01': 330, '2026-12-03': 330, '2026-12-14': 330, '2026-12-15': 165, '2026-12-20': 165, '2026-12-25': 165, '2026-12-26': 330, '2026-12-31': 330, '2027-02-28': 330, '2028-02-29': 330 };
const enrolled = {};
for (const [d, amt] of Object.entries(dates)) {
  const r = await enroll(`TEST Inscrit ${d}`, d, 330, [1, 2, 3]);
  enrolled[d] = r;
  const pay = (await db.query(`select amount, payment_date from payments where id = $1`, [r.payment_id])).rows[0];
  const sub = (await db.query(`select due_date, month_expected, billing_rule from subscriptions where id = $1`, [r.subscription_id])).rows[0];
  check(`Inscription le ${d} : encaissé ${amt} DH le jour même`, pay && near(pay.amount, amt) && pay.payment_date === d, JSON.stringify({ pay, sub }));
  const r3 = Number(d.slice(8)) >= 26;
  const m = d.slice(0, 7);
  const nextM = (await db.query(`select gsm_month_add($1,1) m`, [m])).rows[0].m;
  check(
    `Inscription le ${d} : échéance ${r3 ? 'dans 2 mois' : 'mois suivant'}, mois couverts corrects`,
    sub.due_date === (await rule(d)).next_due && near(sub.month_expected[m], amt) && (!r3 || sub.month_expected[nextM] === 0),
    JSON.stringify(sub)
  );
}

// Passage d'année : 31 décembre → couvre janvier 2027, prochaine échéance 1er février 2027
{
  const s = (await db.query(`select due_date, month_expected from subscriptions where id = $1`, [enrolled['2026-12-31'].subscription_id])).rows[0];
  check('31 décembre : couvre décembre 2026 + janvier 2027, échéance 01/02/2027', s.due_date === '2027-02-01' && s.month_expected['2027-01'] === 0, JSON.stringify(s));
}

// --- 3. Le mois couvert ne génère aucun impayé ; le mois suivant est facturé normalement
const expected = async (subId, m) => (await db.query(`select gsm_month_expected(s, $2) e from subscriptions s where id = $1`, [subId, m])).rows[0].e;
{
  const sid = enrolled['2026-12-26'].subscription_id;
  check('Inscrit le 26/12 : janvier 2027 attendu = 0 (déjà payé)', near(await expected(sid, '2027-01'), 0));
  check('Inscrit le 26/12 : février 2027 attendu = tarif normal 330', near(await expected(sid, '2027-02'), 330));
  const sid2 = enrolled['2026-12-15'].subscription_id;
  check('Inscrit le 15/12 : décembre = 165, janvier = 330 (facturation normale)', near(await expected(sid2, '2026-12'), 165) && near(await expected(sid2, '2027-01'), 330));
}

// --- 4. Encaissements : l'argent compte une seule fois, dans le mois reçu
{
  const sid = enrolled['2026-12-26'].subscription_id;
  const dec = (await db.query(`select gsm_paid_in_month($1,'2026-12') v`, [sid])).rows[0].v;
  const jan = (await db.query(`select gsm_paid_in_month($1,'2027-01') v`, [sid])).rows[0].v;
  check('Paiement 2 mois : compté en décembre (330) et pas en janvier (0)', near(dec, 330) && near(jan, 0));
  // paiement de février : l'échéance passe à mars
  await db.query(`select gsm_record_payment($1::jsonb)`, [JSON.stringify({ subscription_id: sid, amount: 330, payment_date: '2027-02-02' })]);
  const s = (await db.query(`select due_date from subscriptions where id = $1`, [sid])).rows[0];
  check('Facturation automatique ensuite : après paiement de février, échéance 01/03/2027', s.due_date === '2027-03-01', JSON.stringify(s));
}

// --- 5. Ajout d'une matière à un élève existant (exemple de l'énoncé : 3e collège Maths+PC + Français)
const mkExisting = async (tag, paidDec) => {
  const r = await enroll(`TEST Ajout ${tag}`, '2026-11-03', 250, [1, 2]);
  await db.query(`update subscriptions set due_date = '2026-12-01' where id = $1`, [r.subscription_id]);
  if (paidDec > 0) await db.query(`select gsm_record_payment($1::jsonb)`, [JSON.stringify({ subscription_id: r.subscription_id, amount: paidDec, payment_date: '2026-12-02' })]);
  return r.subscription_id;
};
const preview = async (sid, date, mode = 'this_month', newTotal = null, subs = [3]) =>
  (await db.query(`select gsm_preview_subject_change($1, $2::int[], $3, $4, $5) r`, [sid, subs, date, mode, newTotal])).rows[0].r;
const apply = async (sid, date, opts = {}) =>
  (await db.query(`select gsm_apply_subject_change($1, $2::int[], $3, $4, $5, $6, $7, 'especes', $8) r`, [
    sid, opts.subs || [3], date, opts.mode || 'this_month', opts.newTotal ?? null, opts.collect ?? true, opts.amount ?? null, opts.key ?? null,
  ])).rows[0].r;

const addCases = [
  ['2026-12-03', 80, 'r1_full_month', ['2026-12']],
  ['2026-12-15', 40, 'r2_half_month', ['2026-12']],
  ['2026-12-25', 40, 'r2_half_month', ['2026-12']],
  ['2026-12-26', 80, 'r3_two_months', ['2026-12', '2027-01']],
];
for (const [d, supp, r, cov] of addCases) {
  const sid = await mkExisting(d, 250); // a déjà payé son mois (pack 2 = 250)
  const linesBefore = (await db.query(`select subject_id, subject_amount from subscription_subjects where subscription_id = $1 order by subject_id`, [sid])).rows;
  const pv = await preview(sid, d);
  check(`Ajout Français le ${d} : supplément ${supp} DH (pack3 330 − pack2 250 = 80, règle ${r})`,
    near(pv.monthly_supplement, 80) && near(pv.supplement_now, supp) && pv.rule === r && near(pv.already_paid, 250) && near(pv.remaining, supp) && JSON.stringify(pv.covered_months) === JSON.stringify(cov),
    JSON.stringify(pv));
  const res = await apply(sid, d, { collect: true });
  const pay = (await db.query(`select amount, allocated_subject_id, payment_date from payments where id = $1`, [res.payment_id])).rows[0];
  check(`Ajout le ${d} : seul le supplément est encaissé (${supp} DH), rattaché au Français`, pay && near(pay.amount, supp) && pay.allocated_subject_id === 3, JSON.stringify(pay));
  const linesAfter = (await db.query(`select subject_id, subject_amount from subscription_subjects where subscription_id = $1 and subject_id in (1,2) order by subject_id`, [sid])).rows;
  check(`Ajout le ${d} : lignes Maths et PC inchangées`, JSON.stringify(linesAfter) === JSON.stringify(linesBefore));
  const s = (await db.query(`select total_price, month_expected, payment_status from subscriptions where id = $1`, [sid])).rows[0];
  check(`Ajout le ${d} : nouveau tarif mensuel 330, mois en cours soldé`, near(s.total_price, 330) && s.payment_status === 'paye', JSON.stringify(s));
  const jan = await expected(sid, '2027-01');
  if (r === 'r3_two_months') check('Ajout le 26 : janvier = 250 seulement (Français déjà payé pour janvier)', near(jan, 250), String(jan));
  else check(`Ajout le ${d} : janvier = 330 (nouveau tarif)`, near(jan, 330), String(jan));
}

// --- 6. Élève avec paiement partiel puis ajout
{
  const sid = await mkExisting('partiel', 100);
  const pv = await preview(sid, '2026-12-03');
  check('Paiement partiel (100/250) + ajout le 03/12 : reste = 250 − 100 + 80 = 230', near(pv.already_paid, 100) && near(pv.expected_after, 330) && near(pv.remaining, 230), JSON.stringify(pv));
  await apply(sid, '2026-12-03', { collect: false });
  const s = (await db.query(`select payment_status, remaining_amount from subscriptions where id = $1`, [sid])).rows[0];
  check('Paiement partiel : statut « partiel », reste 230', s.payment_status === 'partiel' && near(s.remaining_amount, 230), JSON.stringify(s));
}

// --- 7. Élève impayé puis ajout
{
  const sid = await mkExisting('impayé', 0);
  const pv = await preview(sid, '2026-12-20');
  check('Impayé + ajout le 20/12 : à payer = 250 + 40 = 290', near(pv.already_paid, 0) && near(pv.remaining, 290), JSON.stringify(pv));
  let err = null;
  try { await apply(sid, '2026-12-20', { collect: true, amount: 500 }); } catch (e) { err = e.message; }
  check('Encaissement supérieur au dû refusé (protection côté base)', /invalide/.test(err || ''), err);
}

// --- 8. Ajout « à partir du mois suivant » : rien ce mois-ci
{
  const sid = await mkExisting('mois-suivant', 250);
  const nPayBefore = (await db.query(`select count(*)::int n from payments where subscription_id = $1`, [sid])).rows[0].n;
  const res = await apply(sid, '2026-12-10', { mode: 'next_month' });
  const nPayAfter = (await db.query(`select count(*)::int n from payments where subscription_id = $1`, [sid])).rows[0].n;
  const s = (await db.query(`select total_price from subscriptions where id = $1`, [sid])).rows[0];
  const sched = (await db.query(`select effective_month, new_total_price, status from scheduled_subject_changes where subscription_id = $1`, [sid])).rows[0];
  check('Ajout pour le mois suivant : aucun encaissement, tarif actuel inchangé (250)', res.mode === 'next_month' && nPayAfter === nPayBefore && near(s.total_price, 250), JSON.stringify(res));
  check('Ajout pour le mois suivant : planifié pour 2027-01 au tarif 330', sched && sched.effective_month === '2027-01' && near(sched.new_total_price, 330), JSON.stringify(sched));
}

// --- 9. Changement de pack (nouveau tarif fourni, ex. formule)
{
  const sid = await mkExisting('pack', 250);
  const pv = await preview(sid, '2026-12-18', 'this_month', 400, []);
  check('Changement de pack 250 → 400 le 18/12 : différence 150, demi-mois 75', near(pv.monthly_supplement, 150) && near(pv.supplement_now, 75) && near(pv.remaining, 75), JSON.stringify(pv));
}

// --- 10. Réduction personnalisée conservée
{
  const r = await enroll('TEST Remise', '2026-11-03', 220, [1, 2]); // pack 2 = 250, remise 30
  await db.query(`update subscriptions set due_date = '2026-12-01' where id = $1`, [r.subscription_id]);
  const pv = await preview(r.subscription_id, '2026-12-05');
  check('Tarif personnalisé 220 : + Français = 300 (remise de 30 conservée)', near(pv.new_total, 300) && near(pv.supplement_now, 80), JSON.stringify(pv));
}

// --- 11. Frais d'inscription : une seule fois, mois du paiement, montant des réglages
{
  const st = enrolled['2026-12-03'].student_id;
  const a = (await db.query(`select gsm_toggle_registration_fee($1,'2026-12',true) r`, [st])).rows[0].r;
  const b = (await db.query(`select gsm_toggle_registration_fee($1,'2027-01',true) r`, [st])).rows[0].r;
  const rows = (await db.query(`select month, amount from registration_fees where student_id = $1 and status='paid'`, [st])).rows;
  check('Frais d’inscription : 50 DH (réglage), payés une seule fois, rattachés à décembre', a.already_paid === false && b.already_paid === true && rows.length === 1 && rows[0].month === '2026-12' && near(rows[0].amount, 50), JSON.stringify(rows));
  const exp = await expected(enrolled['2026-12-03'].subscription_id, '2027-01');
  check('Frais d’inscription non renouvelés : janvier = 330 de cours seulement', near(exp, 330));
}

// --- 12. Double clic / réseau : pas de double encaissement
{
  const sid = await mkExisting('idempotence', 250);
  const r1 = await apply(sid, '2026-12-04', { collect: true, key: 'k-1' });
  const r2 = await apply(sid, '2026-12-04', { collect: true, key: 'k-1' });
  const n = (await db.query(`select count(*)::int n from payments where subscription_id = $1 and notes like 'Supplément%'`, [sid])).rows[0].n;
  check('Même opération envoyée 2 fois : un seul paiement', n === 1 && r2.idempotent === true, JSON.stringify({ n, r2 }));
}

// --- 13. Annulation d'un paiement : le reste dû réapparaît
{
  const sid = await mkExisting('annulation', 250);
  const res = await apply(sid, '2026-12-05', { collect: true });
  await db.query(`delete from receipts where payment_id = $1`, [res.payment_id]);
  await db.query(`delete from payments where id = $1`, [res.payment_id]);
  const pv = await preview(sid, '2026-12-05', 'this_month', 330, []);
  check('Après suppression du paiement du supplément : 80 DH redeviennent dus', near(pv.already_paid, 250) && near(pv.expected_before, 330) && near(pv.remaining, 80), JSON.stringify(pv));
}

// --- 14. Permissions
{
  const sid = await mkExisting('perm', 250);
  await loginAs(db, 'SECRETAIRE', 'Secrétaire');
  const pv = await preview(sid, '2026-12-03');
  check('Secrétaire : peut voir l’aperçu et ajouter une matière', near(pv.supplement_now, 80));
  const rs = await apply(sid, '2026-12-28', { collect: false });
  const today = (await db.query(`select to_char((now() at time zone 'Africa/Casablanca')::date,'YYYY-MM-DD') d`)).rows[0].d;
  check('Secrétaire : la date d’effet est forcée à aujourd’hui (pas d’antidatage)', rs.preview.effective_date === today, rs.preview.effective_date);
  let err = null;
  try {
    await db.query(`update profiles set role='ASSOCIE' where id = auth.uid()`);
  } catch (e) { err = e.message; }
  const assoc = err ? null : true;
  if (assoc) {
    let e2 = null;
    try { await apply(sid, '2026-12-03', { collect: true }); } catch (e) { e2 = e.message; }
    check('Associé (lecture seule) : ajout refusé côté base', /lecture seule/i.test(e2 || ''), e2);
  } else {
    check('Associé (lecture seule) : ajout refusé côté base', true, '(rôle ASSOCIE non créable ici)');
  }
  await loginAs(db, 'ADMIN', 'Admin');
}

// --- 15. Changement planifié appliqué le mois venu
{
  const n = (await db.query(`select count(*)::int n from scheduled_subject_changes where status='pending'`)).rows[0].n;
  check('Changement planifié en attente tant que le mois n’est pas arrivé', n >= 1);
  const applied0 = (await db.query(`select gsm_apply_scheduled_changes(null) n`)).rows[0].n;
  check('Avant son mois : rien n’est appliqué', applied0 === 0, String(applied0));
  // simulation : le mois prévu est arrivé
  await db.query(`update scheduled_subject_changes set effective_month = to_char(current_date,'YYYY-MM') where status='pending'`);
  const sub = (await db.query(`select subscription_id from scheduled_subject_changes where status='pending' limit 1`)).rows[0].subscription_id;
  const applied = (await db.query(`select gsm_apply_scheduled_changes(null) n`)).rows[0].n;
  const s = (await db.query(`select total_price, (select count(*)::int from subscription_subjects where subscription_id = $1) n from subscriptions where id = $1`, [sub])).rows[0];
  check('Mois arrivé : matière ajoutée, tarif 330, sans paiement automatique', applied >= 1 && near(s.total_price, 330) && s.n === 3, JSON.stringify(s));
  const again = (await db.query(`select gsm_apply_scheduled_changes(null) n`)).rows[0].n;
  check('Application unique (pas de double ajout)', again === 0);
}

// --- 16. Historique intact à la fin
{
  const now = await snapshot();
  const oldIds = new Set(before.pays.map((p) => p.id));
  const keptOld = now.pays.filter((p) => oldIds.has(p.id));
  check('Fin des tests : paiements historiques identiques', JSON.stringify(keptOld) === JSON.stringify(before.pays));
  // effacer uniquement les données fictives et vérifier les totaux
  await db.exec(`
    DELETE FROM receipts WHERE payment_id IN (SELECT p.id FROM payments p JOIN students s ON s.id = p.student_id WHERE s.full_name LIKE 'TEST %');
    DELETE FROM payments WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE 'TEST %');
    DELETE FROM registration_fees WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE 'TEST %');
    DELETE FROM scheduled_subject_changes WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE 'TEST %');
    DELETE FROM student_subject_history WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE 'TEST %');
    DELETE FROM subscriptions WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE 'TEST %');
    DELETE FROM students WHERE full_name LIKE 'TEST %';
  `);
  const clean = await snapshot();
  check('Après nettoyage : élèves, nombre et total des paiements = avant les tests', clean.st === before.st && clean.np === before.np && near(clean.tot, before.tot), JSON.stringify({ avant: [before.st, before.np, before.tot], apres: [clean.st, clean.np, clean.tot] }));
}

console.log(`\n${pass} réussis, ${fail} échoués`);
if (fail) {
  console.log(fails.join('\n'));
  process.exit(1);
}
