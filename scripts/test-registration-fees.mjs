import assert from 'node:assert/strict';
import {
  computeRegistrationFeeSummary,
  applyRegistrationFeeToggle,
  computeMonthTotalsWithFees,
  formatMonthFr,
} from '../client/src/logic/registrationFees.js';

const BASE_COURSES_DEC = 49048;
const BASE_TEACHER_SHARE = 32119;
const STUDENT_TEST = 999001;
const STUDENT_OTHER = 999002;
const STUDENT_EXEMPT = 999003;

let store = [];

// 1. Décembre 2026 : cocher « Frais · 50 DH »
const r1 = applyRegistrationFeeToggle(store, {
  studentId: STUDENT_TEST,
  month: '2026-12',
  paid: true,
  nowIso: '2026-12-10T10:00:00.000Z',
  actor: 'admin@gmail.com',
});
store = r1.records;
assert.equal(r1.action, 'paid');

let decSummary = computeRegistrationFeeSummary(store, '2026-12');
let decTotals = computeMonthTotalsWithFees({
  courseCollected: BASE_COURSES_DEC,
  teacherShare: BASE_TEACHER_SHARE,
  registrationFeesTotal: decSummary.total,
});
assert.equal(decSummary.total, 50);
assert.equal(decSummary.count, 1);
assert.equal(decTotals.monthCollected, 49098);
assert.equal(decTotals.teacherShare, BASE_TEACHER_SHARE);
assert.equal(decTotals.schoolShare, BASE_COURSES_DEC - BASE_TEACHER_SHARE + 50);
console.log('✓ Décembre : cocher 50 DH -> total 49 048 DH -> 49 098 DH, carte frais = 50 DH (1 élève), part prof inchangée');

// 2. Rechargement + double clic / nouvelle tentative / 2e utilisateur : 1 seul encaissement actif
const reloadedStore = JSON.parse(JSON.stringify(store));
const rRetry = applyRegistrationFeeToggle(reloadedStore, {
  studentId: STUDENT_TEST,
  month: '2026-12',
  paid: true,
  nowIso: '2026-12-10T10:00:01.000Z',
  actor: 'wafae@gmail.com',
});
store = rRetry.records;
assert.equal(rRetry.action, 'already_paid');
assert.equal(store.filter((r) => r.student_id === STUDENT_TEST && r.status === 'paid').length, 1);
decSummary = computeRegistrationFeeSummary(store, '2026-12');
assert.equal(decSummary.total, 50);
assert.equal(decSummary.count, 1);
console.log('✓ Rechargement + double-clic / 2e utilisateur : exactement 1 encaissement actif (50 DH)');

// 3. Janvier 2027 : affiche « Déjà payé en décembre 2026 », 2e paiement impossible, frais janvier = 0 DH
const janSummary = computeRegistrationFeeSummary(store, '2027-01');
assert.equal(janSummary.total, 0);
assert.equal(janSummary.count, 0);
assert.equal(janSummary.paidEverByStudent[STUDENT_TEST]?.month, '2026-12');
assert.equal(formatMonthFr(janSummary.paidEverByStudent[STUDENT_TEST].month), 'décembre 2026');
assert.throws(
  () =>
    applyRegistrationFeeToggle(store, {
      studentId: STUDENT_TEST,
      month: '2027-01',
      paid: true,
      nowIso: '2027-01-05T09:00:00.000Z',
    }),
  /Déjà payé en décembre 2026/
);
console.log('✓ Janvier : « Déjà payé en décembre 2026 », second paiement bloqué, frais janvier = 0 DH');

// 4. Ajout d'un autre élève payant en décembre puis décochage de STUDENT_TEST :
//    l'autre élève est préservé, STUDENT_TEST est annulé avec trace, total revient à 49 048 DH (+50 autre élève)
store = applyRegistrationFeeToggle(store, {
  studentId: STUDENT_OTHER,
  month: '2026-12',
  paid: true,
  nowIso: '2026-12-10T10:05:00.000Z',
}).records;

const rCancel = applyRegistrationFeeToggle(store, {
  studentId: STUDENT_TEST,
  month: '2026-12',
  paid: false,
  nowIso: '2026-12-10T10:10:00.000Z',
  actor: 'admin@gmail.com',
});
store = rCancel.records;
assert.equal(rCancel.action, 'cancelled');
assert.equal(rCancel.record.status, 'cancelled');
assert.ok(rCancel.record.cancelled_at);
// Retirons STUDENT_OTHER aussi pour vérifier le retour exact à 49 048 DH
assert.equal(computeRegistrationFeeSummary(store, '2026-12').count, 1); // STUDENT_OTHER préservé
assert.equal(Boolean(computeRegistrationFeeSummary(store, '2026-12').byStudent[STUDENT_OTHER]), true);

store = applyRegistrationFeeToggle(store, {
  studentId: STUDENT_OTHER,
  month: '2026-12',
  paid: false,
  nowIso: '2026-12-10T10:11:00.000Z',
}).records;

decSummary = computeRegistrationFeeSummary(store, '2026-12');
decTotals = computeMonthTotalsWithFees({
  courseCollected: BASE_COURSES_DEC,
  teacherShare: BASE_TEACHER_SHARE,
  registrationFeesTotal: decSummary.total,
});
assert.equal(decSummary.total, 0);
assert.equal(decSummary.count, 0);
assert.equal(decSummary.cancelledCount, 2); // trace d'annulation conservée
assert.equal(decTotals.monthCollected, 49048);
console.log('✓ Décocher en décembre : retour à 49 048 DH, carte frais = 0 DH, trace d’annulation conservée, autres élèves préservés');

// 5. Recocher après annulation : exactement 1 encaissement actif de 50 DH
const rRecheck = applyRegistrationFeeToggle(store, {
  studentId: STUDENT_TEST,
  month: '2026-12',
  paid: true,
  nowIso: '2026-12-10T10:15:00.000Z',
  actor: 'admin@gmail.com',
});
store = rRecheck.records;
assert.equal(rRecheck.action, 'paid');
assert.equal(store.filter((r) => r.student_id === STUDENT_TEST && r.status === 'paid').length, 1);
decSummary = computeRegistrationFeeSummary(store, '2026-12');
decTotals = computeMonthTotalsWithFees({
  courseCollected: BASE_COURSES_DEC,
  teacherShare: BASE_TEACHER_SHARE,
  registrationFeesTotal: decSummary.total,
});
assert.equal(decSummary.total, 50);
assert.equal(decSummary.count, 1);
assert.equal(decTotals.monthCollected, 49098);
console.log('✓ Recocher après annulation : 1 seul encaissement actif de 50 DH -> 49 098 DH');

// 6. Élève exonéré (jamais coché) : case décochée, aucun frais ajouté
assert.equal(Boolean(decSummary.paidEverByStudent[STUDENT_EXEMPT]), false);
assert.equal(Boolean(decSummary.byStudent[STUDENT_EXEMPT]), false);
console.log('✓ Élève exonéré : case décochée, aucun frais ajouté');

console.log('\nTous les 6 tests du circuit Frais d’inscription 50 DH ont réussi.');
