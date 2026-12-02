const assert = require('assert');
const { normalizeMoroccanPhone, buildWhatsAppUrl, latePaymentReminder } = require('../services/whatsappService');

const cases = [
  ['0612345678', '212612345678'],
  ['06 12 34 56 78', '212612345678'],
  ['+212612345678', '212612345678'],
  ['212612345678', '212612345678'],
  ['0712345678', '212712345678'],
  ['2120612345678', '212612345678'],
];

for (const [raw, expected] of cases) {
  assert.strictEqual(normalizeMoroccanPhone(raw), expected, raw);
}

assert.strictEqual(normalizeMoroccanPhone('abc'), null);
assert.ok(buildWhatsAppUrl('0612345678', 'Bonjour').startsWith('https://wa.me/212612345678'));
assert.ok(latePaymentReminder({ fullName: 'Amine', remaining: 500, dueDate: '2026-10-01', lang: 'ar' }).includes('درهم'));
assert.ok(latePaymentReminder({ fullName: 'Amine', remaining: 500, dueDate: '2026-10-01', lang: 'fr' }).includes('mensualité'));

console.log('whatsappService: all tests passed');
