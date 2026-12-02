/**
 * Tests — alertService (source de vérité unique)
 * node server/src/services/alertService.test.js
 */
const assert = require('assert');
const { getPaymentAlertStatus, ALERT_STATUS, verifyConsistency } = require('./alertService');

const TODAY = '2026-09-02';

function mockDb(paidAmount) {
  return {
    prepare() {
      return {
        get() {
          return { s: paidAmount };
        },
      };
    },
  };
}

function sub(overrides = {}) {
  return {
    id: 1,
    subscription_id: 1,
    total_price: 120,
    due_date: '2026-09-01',
    billing_period_start: '2026-08-01',
    start_date: '2026-08-01',
    ...overrides,
  };
}

// A — échéance hier + reste > 0 => overdue
{
  const st = getPaymentAlertStatus(sub({ total_price: 100, due_date: '2026-09-01' }), TODAY, mockDb(0));
  assert.strictEqual(st.status, ALERT_STATUS.OVERDUE);
  assert.strictEqual(st.alertStatus, 'late');
}

// B — échéance aujourd'hui + reste > 0 => due_today
{
  const st = getPaymentAlertStatus(sub({ due_date: TODAY }), TODAY, mockDb(0));
  assert.strictEqual(st.status, ALERT_STATUS.DUE_TODAY);
  assert.strictEqual(st.alertStatus, 'today');
}

// C — échéance demain + reste > 0 => upcoming
{
  const st = getPaymentAlertStatus(sub({ due_date: '2026-09-03' }), TODAY, mockDb(0));
  assert.strictEqual(st.status, ALERT_STATUS.UPCOMING);
  assert.strictEqual(st.alertStatus, 'upcoming');
}

// D — échéance passée + reste = 0 => paid
{
  const st = getPaymentAlertStatus(sub({ due_date: '2026-09-01' }), TODAY, mockDb(120));
  assert.strictEqual(st.status, ALERT_STATUS.PAID);
}

// D2 — reste d’arrondi (38,4 − 38) => paid
{
  const st = getPaymentAlertStatus(sub({ total_price: 120, due_date: '2026-09-01' }), TODAY, mockDb(119.6));
  assert.strictEqual(st.status, ALERT_STATUS.PAID);
}

// E — paiement partiel + échéance passée => overdue
{
  const st = getPaymentAlertStatus(sub({ total_price: 120, due_date: '2026-09-01' }), TODAY, mockDb(60));
  assert.strictEqual(st.status, ALERT_STATUS.OVERDUE);
  assert.strictEqual(st.remainingDue, 60);
  assert.strictEqual(st.isPartial, true);
}

// F — subscription_id sans id (bug historique)
{
  const row = { subscription_id: 42, total_price: 120, due_date: '2026-09-01', billing_period_start: '2026-08-01', start_date: '2026-08-01' };
  const st = getPaymentAlertStatus(row, TODAY, mockDb(120));
  assert.strictEqual(st.status, ALERT_STATUS.PAID);
}

// G — cohérence summary / listes
{
  const summary = { overdue: 2, dueToday: 1, upcoming: 3, totalActive: 6, badge: 6 };
  const lists = { overdue: [{}, {}], due_today: [{}], upcoming: [{}, {}, {}] };
  const c = verifyConsistency(summary, lists);
  assert.strictEqual(c.ok, true);
}

console.log('alertService: all tests passed');
