#!/usr/bin/env node
/**
 * Tests rémunération fixe / pourcentage / prorata.
 * Usage: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/test-remuneration.cjs
 */
const { db } = require('../server/src/db/database');
const { breakdownPaidAmountForSubscription } = require('../server/src/services/revenue');
const { findMatchingPack, validatePackTotals, getPackSubjectRates, seedDefaultPacks } = require('../server/src/services/packPricing');
const { computeSubscriptionSplits } = require('../server/src/services/subscriptionInsert');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log('  ✓', msg);
  } else {
    failed++;
    console.error('  ✗', msg);
  }
}

console.log('=== Tests rémunération GSM ===\n');

seedDefaultPacks();

const ecoLevel = db.prepare(`SELECT id FROM levels WHERE name LIKE '%Économiques%' AND name LIKE '2%'`).get();
assert(!!ecoLevel, 'Niveau 2 Bac ECO trouvé');

const ecoSubjects = db
  .prepare(
    `SELECT s.id, s.name FROM subjects s
     JOIN level_subjects ls ON ls.subject_id = s.id
     WHERE ls.level_id = ? AND s.name IN ('Comptabilité','Économie générale et statistiques','Organisation des Entreprises','Mathématiques')`
  )
  .all(ecoLevel.id);
assert(ecoSubjects.length === 4, '4 matières 2BAC ECO liées');

const subjectIds = ecoSubjects.map((s) => s.id);
const pack = findMatchingPack(ecoLevel.id, subjectIds);
assert(pack?.name === '2BAC ECO', 'Pack 2BAC ECO détecté');

const rates = getPackSubjectRates(pack.id);
const validation = validatePackTotals(pack.pack_price, rates);
assert(validation.valid, 'Pack 2BAC ECO valide (390 profs / 600 prix)');
assert(validation.school_share === 210, 'Part école 2BAC ECO = 210 DH');

const { splits } = computeSubscriptionSplits(ecoLevel.id, subjectIds, 600, 600);
assert(splits.every((s) => s.remuneration_mode === 'fixed_per_student'), 'Splits en mode fixe');
const sumTeacher = splits.reduce((a, s) => a + s.teacher_amount, 0);
assert(Math.abs(sumTeacher - 390) < 0.1, 'Total prof snapshot = 390 DH');

const { splits: discounted } = computeSubscriptionSplits(ecoLevel.id, subjectIds, 550, 600);
const sumDisc = discounted.reduce((a, s) => a + s.fixed_amount_per_student, 0);
assert(Math.abs(sumDisc - 357.5) < 0.2, 'Remise 550/600 proratise les montants prof');

const subIns = db.prepare(
  `INSERT INTO subscriptions (student_id, level_id, total_price, normal_reference_price, discount_amount,
   paid_amount, remaining_amount, start_date, due_date, status, payment_status)
   VALUES (1, ?, 600, 600, 0, 0, 600, date('now'), date('now','+1 month'), 'active', 'non_paye')`
);
const stu = db.prepare(`SELECT id FROM students WHERE status='active' LIMIT 1`).get();
if (stu) {
  const sub = subIns.run(ecoLevel.id);
  const subId = sub.lastInsertRowid;
  const insLine = db.prepare(
    `INSERT INTO subscription_subjects (subscription_id, subject_id, teacher_id, subject_amount, teacher_percentage, teacher_amount, school_amount, remuneration_mode, fixed_amount_per_student)
     VALUES (?,?,?,?,?,?,?,?,?)`
  );
  for (const sp of splits) {
    insLine.run(subId, sp.subject_id, sp.teacher_id, sp.subject_amount, 0, sp.teacher_amount, sp.school_amount, 'fixed_per_student', sp.fixed_amount_per_student);
  }

  const half = breakdownPaidAmountForSubscription(subId, 300);
  const halfTeacher = half.reduce((a, p) => a + p.teacher_share, 0);
  assert(Math.abs(halfTeacher - 195) < 0.5, 'Paiement partiel 300/600 → prof ~195 DH (50%)');

  const full = breakdownPaidAmountForSubscription(subId, 600);
  const fullTeacher = full.reduce((a, p) => a + p.teacher_share, 0);
  assert(Math.abs(fullTeacher - 390) < 0.5, 'Paiement complet → prof 390 DH');

  db.prepare(`DELETE FROM subscription_subjects WHERE subscription_id = ?`).run(subId);
  db.prepare(`DELETE FROM subscriptions WHERE id = ?`).run(subId);
} else {
  console.log('  (skip test paiement — aucun élève en base)');
}

const tronc = db.prepare(`SELECT id FROM levels WHERE name = 'Tronc commun'`).get();
if (tronc) {
  const troncSubs = db
    .prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id WHERE ls.level_id=? AND s.name IN ('Mathématiques','Physique-Chimie','SVT','Français')`)
    .all(tronc.id)
    .map((r) => r.id);
  const tp = findMatchingPack(tronc.id, troncSubs);
  const tv = validatePackTotals(tp.pack_price, getPackSubjectRates(tp.id));
  assert(tv.total_teachers === 255 && tv.school_share === 95, 'Tronc commun : 255 profs, 95 école');
}

console.log(`\n=== Résultat: ${passed} OK, ${failed} échecs ===`);
process.exit(failed ? 1 : 0);
