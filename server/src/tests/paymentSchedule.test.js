/**
 * Tests des règles d'inscription, d'échéance et de retard.
 * Purement unitaires : aucune base de données requise.
 */
const assert = require('assert');
const {
  computeFirstPayment,
  firstOfNextMonth,
  normalizeDueDate,
  daysInMonth,
  daysLate,
  canDeactivateForLateness,
  expectedForCurrentPeriod,
  expectedForViewedMonth,
  monthBounds,
  LATE_DEACTIVATION_DAYS,
  CALL_LIST_AFTER_DAYS,
  isCallListEligible,
  isMoreThanOneMonthLate,
} = require('../services/paymentScheduleService');

let passed = 0;
let failed = 0;

function check(label, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${label}\n      ${err.message}`);
  }
}

const PRICE = 400;

console.log('\n── Montant du premier mois selon le jour d’inscription ──');

check('1er du mois → 100 %', () => {
  const r = computeFirstPayment('2026-09-01', PRICE);
  assert.strictEqual(r.amountDueToday, 400);
  assert.strictEqual(r.rule, 'cas1_full_month');
});

check('15 du mois → 100 % (dernier jour du plein tarif)', () => {
  assert.strictEqual(computeFirstPayment('2026-09-15', PRICE).amountDueToday, 400);
});

check('16 du mois → 50 % (premier jour du demi-tarif)', () => {
  const r = computeFirstPayment('2026-09-16', PRICE);
  assert.strictEqual(r.amountDueToday, 200);
  assert.strictEqual(r.rule, 'cas2_half_month');
});

check('20 du mois → 50 % (dernier jour du demi-tarif)', () => {
  assert.strictEqual(computeFirstPayment('2026-09-20', PRICE).amountDueToday, 200);
});

check('21 du mois → 0 % (premier jour de la gratuité)', () => {
  const r = computeFirstPayment('2026-09-21', PRICE);
  assert.strictEqual(r.amountDueToday, 0);
  assert.strictEqual(r.rule, 'cas3_next_month');
});

check('Exemple métier : inscription le 10 → 400 DH', () => {
  assert.strictEqual(computeFirstPayment('2026-09-10', 400).amountDueToday, 400);
});

check('Exemple métier : inscription le 18 → 200 DH', () => {
  assert.strictEqual(computeFirstPayment('2026-09-18', 400).amountDueToday, 200);
});

check('Exemple métier : inscription le 25 → 0 DH, échéance 1er octobre', () => {
  const r = computeFirstPayment('2026-09-25', 400);
  assert.strictEqual(r.amountDueToday, 0);
  assert.strictEqual(r.nextDueDate, '2026-10-01');
});

console.log('\n── Dernier jour du mois : 28, 29, 30 et 31 jours ──');

const lastDays = [
  ['2026-02-28', 28, 'février 28 jours'],
  ['2024-02-29', 29, 'février bissextile 29 jours'],
  ['2026-04-30', 30, 'avril 30 jours'],
  ['2026-01-31', 31, 'janvier 31 jours'],
];

for (const [date, expectedLen, label] of lastDays) {
  check(`${label} : dernier jour → 0 %`, () => {
    assert.strictEqual(daysInMonth(date), expectedLen, 'longueur du mois');
    assert.strictEqual(computeFirstPayment(date, PRICE).amountDueToday, 0);
    assert.strictEqual(computeFirstPayment(date, PRICE).rule, 'cas3_next_month');
  });
}

check('Février : le 21 déclenche déjà la gratuité (mois court)', () => {
  assert.strictEqual(computeFirstPayment('2026-02-21', PRICE).amountDueToday, 0);
});

check('Février : le 20 reste à 50 %', () => {
  assert.strictEqual(computeFirstPayment('2026-02-20', PRICE).amountDueToday, 200);
});

console.log('\n── Échéance : toujours le 1er du mois suivant ──');

for (const day of [1, 5, 15, 16, 20, 21, 28, 30]) {
  const date = `2026-09-${String(day).padStart(2, '0')}`;
  check(`Inscription le ${day} septembre → échéance 2026-10-01`, () => {
    assert.strictEqual(computeFirstPayment(date, PRICE).nextDueDate, '2026-10-01');
  });
}

check('Décembre → bascule d’année : échéance 2027-01-01', () => {
  assert.strictEqual(computeFirstPayment('2026-12-18', PRICE).nextDueDate, '2027-01-01');
});

check('31 janvier → échéance 2026-02-01 (pas de 31 février)', () => {
  assert.strictEqual(firstOfNextMonth('2026-01-31'), '2026-02-01');
});

check('Toute date est normalisée au 1er de son mois', () => {
  assert.strictEqual(normalizeDueDate('2026-09-05'), '2026-09-01');
  assert.strictEqual(normalizeDueDate('2026-09-30'), '2026-09-01');
  assert.strictEqual(normalizeDueDate('2026-09-01'), '2026-09-01');
});

console.log('\n── Retard ──');

check('Le jour de l’échéance, aucun retard', () => {
  assert.strictEqual(daysLate('2026-10-01', '2026-10-01'), 0);
});

check('Le lendemain de l’échéance, 1 jour de retard', () => {
  assert.strictEqual(daysLate('2026-10-01', '2026-10-02'), 1);
});

check('Avant l’échéance, aucun retard négatif', () => {
  assert.strictEqual(daysLate('2026-10-01', '2026-09-28'), 0);
});

console.log('\n── Désactivation après une semaine de retard ──');

check('Seuil métier fixé à 7 jours', () => {
  assert.strictEqual(LATE_DEACTIVATION_DAYS, 7);
});

check('2 octobre (1 jour de retard) → action indisponible', () => {
  assert.strictEqual(canDeactivateForLateness('2026-10-01', '2026-10-02'), false);
});

check('7 octobre (6 jours de retard) → action toujours indisponible', () => {
  assert.strictEqual(canDeactivateForLateness('2026-10-01', '2026-10-07'), false);
});

check('8 octobre (7 jours de retard) → action disponible', () => {
  assert.strictEqual(canDeactivateForLateness('2026-10-01', '2026-10-08'), true);
});

check('15 octobre → action toujours disponible', () => {
  assert.strictEqual(canDeactivateForLateness('2026-10-01', '2026-10-15'), true);
});

console.log('\n── Montant attendu sur la période en cours ──');

const baseSub = {
  total_price: 400,
  start_date: '2026-09-18',
  billing_period_start: '2026-09-18',
  due_date: '2026-10-01',
};

check('Première période, inscription le 18 → 200 DH attendus, pas 400', () => {
  assert.strictEqual(expectedForCurrentPeriod({ ...baseSub, billing_rule: 'cas2_half_month' }), 200);
});

check('Première période, inscription le 25 → 0 DH attendu', () => {
  assert.strictEqual(
    expectedForCurrentPeriod({
      ...baseSub,
      start_date: '2026-09-25',
      billing_period_start: '2026-09-25',
      billing_rule: 'cas3_next_month',
    }),
    0
  );
});

check('Première période, inscription le 10 → prix mensuel plein', () => {
  assert.strictEqual(
    expectedForCurrentPeriod({
      ...baseSub,
      start_date: '2026-09-10',
      billing_period_start: '2026-09-10',
      billing_rule: 'cas1_full_month',
    }),
    400
  );
});

check('Périodes suivantes → toujours le prix mensuel plein', () => {
  assert.strictEqual(
    expectedForCurrentPeriod({
      ...baseSub,
      billing_rule: 'cas2_half_month',
      billing_period_start: '2026-10-01',
      due_date: '2026-11-01',
    }),
    400
  );
});

check('Montant imposé par l’ADMIN respecté sur la première période', () => {
  assert.strictEqual(
    expectedForCurrentPeriod({ ...baseSub, billing_rule: 'override', first_payment_override: 150 }),
    150
  );
});

console.log('\n── Montant attendu pour un mois affiché ──');

check('Mois d’inscription (18 sept, 50 %) → 200 DH', () => {
  assert.strictEqual(
    expectedForViewedMonth({ ...baseSub, billing_rule: 'cas2_half_month' }, '2026-09'),
    200
  );
});

check('Mois suivant → prix plein, même si la première période était à 50 %', () => {
  assert.strictEqual(
    expectedForViewedMonth({ ...baseSub, billing_rule: 'cas2_half_month' }, '2026-10'),
    400
  );
});

check('Mois avant l’inscription → 0', () => {
  assert.strictEqual(expectedForViewedMonth({ ...baseSub, billing_rule: 'cas2_half_month' }, '2026-08'), 0);
});

check('Février n’inclut pas le 31', () => {
  const b = monthBounds('2026-02');
  assert.strictEqual(b.monthEnd, '2026-02-28');
});

console.log('\n── Retard 15 / 16 jours et plus d’un mois ──');

check('Seuil d’appel = 15 jours', () => {
  assert.strictEqual(CALL_LIST_AFTER_DAYS, 15);
});

check('Échéance 1er décembre, le 16 décembre = 15 jours → pas encore à appeler', () => {
  assert.strictEqual(daysLate('2026-12-01', '2026-12-16'), 15);
  assert.strictEqual(isCallListEligible('2026-12-01', '2026-12-16'), false);
});

check('Échéance 1er décembre, le 17 décembre = 16 jours → à appeler', () => {
  assert.strictEqual(daysLate('2026-12-01', '2026-12-17'), 16);
  assert.strictEqual(isCallListEligible('2026-12-01', '2026-12-17'), true);
});

check('Un mois pile (1er nov. → 1er déc.) n’est pas « plus d’un mois »', () => {
  assert.strictEqual(isMoreThanOneMonthLate('2026-11-01', '2026-12-01'), false);
});

check('Le lendemain du mois suivant est un retard de plus d’un mois', () => {
  assert.strictEqual(isMoreThanOneMonthLate('2026-11-01', '2026-12-02'), true);
});

console.log(`\n${passed} test(s) réussi(s), ${failed} échec(s)\n`);
process.exit(failed === 0 ? 0 : 1);
