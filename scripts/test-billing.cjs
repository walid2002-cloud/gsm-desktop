#!/usr/bin/env node
/** Tests unitaires — logique premier paiement (CAS A/B/C). */
const { computeFirstPayment } = require('../server/src/services/firstPaymentSchedule');
const assert = require('assert');

function test(name, fn) {
  try {
    fn();
    console.log('✓', name);
  } catch (e) {
    console.error('✗', name, e.message);
    process.exitCode = 1;
  }
}

test('CAS A — inscription le 3, prix 300 => paiement 300, échéance mois suivant', () => {
  const r = computeFirstPayment('2026-09-03', 300);
  assert.strictEqual(r.amountDueToday, 300);
  assert.strictEqual(r.rule, 'cas1_full_month');
  assert.strictEqual(r.nextDueDate, '2026-10-01');
});

test('CAS B — inscription le 15, prix 300 => paiement 150', () => {
  const r = computeFirstPayment('2026-09-15', 300);
  assert.strictEqual(r.amountDueToday, 150);
  assert.strictEqual(r.rule, 'cas2_half_month');
  assert.strictEqual(r.nextDueDate, '2026-10-01');
});

test('CAS C — inscription le 28, prix 300 => paiement 300, échéance mois d\'après', () => {
  const r = computeFirstPayment('2026-09-28', 300);
  assert.strictEqual(r.amountDueToday, 300);
  assert.strictEqual(r.rule, 'cas3_next_month');
  assert.strictEqual(r.nextDueDate, '2026-11-01');
});

console.log('Tests terminés.');
