import assert from 'node:assert/strict';
import {
  findSharedPrimCommLevel,
  priceForSubjectIds,
} from '../client/src/logic/formulas.js';
import { expectedForViewedMonth } from '../client/src/logic/paymentSchedule.js';
import { planSubjectSetChange } from '../client/src/logic/subjectChangePlan.js';

const subjects = [
  { id: 256, name: 'Prim' },
  { id: 255, name: 'Communication' },
];
const settings = { 'pricing.formula_primaire_communication': '400' };

const shared = findSharedPrimCommLevel([
  { id: 735, name: 'Communication (fusionné)', cycle: 'independant', is_active: 0 },
  { id: 6, name: 'Primaire et Communication', cycle: 'primaire', is_active: 1 },
]);
assert.equal(shared.id, 6);

const pack = priceForSubjectIds([256, 255], subjects, settings);
assert.equal(pack.configured, true);
assert.equal(pack.price, 400);
assert.equal(pack.formulaCode, 'pack_primaire_communication');

const single = priceForSubjectIds([256], subjects, settings);
assert.equal(single.configured, false);
assert.equal(single.price, null);

const full = planSubjectSetChange({
  currentPrice: 300,
  nextPrice: 400,
  mode: 'this_month',
  today: '2026-12-10',
  currentMonth: '2026-12',
  startDate: '2026-11-01',
});
assert.equal(full.schedule, false);
assert.equal(full.collectNowAmount, 100);
assert.equal(full.monthExpected, 400);

const half = planSubjectSetChange({
  currentPrice: 300,
  nextPrice: 400,
  mode: 'this_month',
  today: '2026-12-21',
  currentMonth: '2026-12',
  startDate: '2026-11-01',
});
assert.equal(half.schedule, false);
assert.equal(half.collectNowAmount, 50);
assert.equal(half.monthExpected, 350);
assert.ok(half.freeze.some((row) => row.month === '2026-12' && row.price === 350));

const late = planSubjectSetChange({
  currentPrice: 300,
  nextPrice: 400,
  mode: 'this_month',
  today: '2026-12-26',
  currentMonth: '2026-12',
  startDate: '2026-11-01',
});
assert.equal(late.schedule, false);
assert.equal(late.collectNowAmount, 100);
assert.equal(late.nextMonthExpected, 300);

const next = planSubjectSetChange({
  currentPrice: 300,
  nextPrice: 400,
  mode: 'next_month',
  today: '2026-12-10',
  currentMonth: '2026-12',
  startDate: '2026-11-01',
});
assert.equal(next.schedule, true);
assert.equal(next.collectNowAmount, 0);
assert.equal(next.effectiveMonth, '2027-01');

const removal = planSubjectSetChange({
  currentPrice: 400,
  nextPrice: 300,
  mode: 'this_month',
  today: '2026-12-21',
  currentMonth: '2026-12',
  startDate: '2026-11-01',
});
assert.equal(removal.schedule, false);
assert.equal(removal.collectNowAmount, 0);
assert.equal(removal.monthExpected, 300);

assert.equal(
  expectedForViewedMonth(
    { month_expected: { '2026-11': 300, '2026-12': 300 }, total_price: 400, start_date: '2026-11-01' },
    '2026-12'
  ),
  300
);
assert.equal(
  expectedForViewedMonth(
    { month_expected: { '2026-11': 300, '2026-12': 300 }, total_price: 400, start_date: '2026-11-01' },
    '2027-01'
  ),
  400
);

console.log('test-prim-comm-plan: ok');
