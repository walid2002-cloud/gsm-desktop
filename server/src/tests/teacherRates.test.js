const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsm-rates-'));
process.env.GSM_DB_PATH = path.join(tmpDir, 'gsm.sqlite');
process.env.GSM_DEFAULT_ADMIN_PASSWORD = 'AdminTest2026!';
process.env.GSM_DEFAULT_SECRETARY_PASSWORD = 'SecretaireTest2026!';

const { db } = require('../db/database');
const { validatePackTotals, getPackSubjectRates, findMatchingPack } = require('../services/packPricing');
const {
  formatRemunerationLabel,
  resolveFixedRate,
  resolveTeacherRate,
} = require('../services/teacherRates');
const { getClassSynthesis } = require('../services/classAnalytics');

assert.strictEqual(formatRemunerationLabel('fixed_per_student', 140, null), '140 DH / élève');
assert.strictEqual(formatRemunerationLabel('fixed_per_student', null, 50), '');
assert.ok(!formatRemunerationLabel('fixed_per_student', null, null).includes('Tarif à définir'));

assert.strictEqual(resolveFixedRate('1ère Bac', 'Français').amount, 140);
assert.strictEqual(resolveFixedRate('Tronc commun', 'Mathématiques').amount, 80);
assert.strictEqual(resolveFixedRate('2ème Bac Sciences Expérimentales', 'Philosophie').defined, false);

function packShare(levelName, subjectNames, expectedPrice, expectedTeachers, expectedSchool) {
  const level = db.prepare(`SELECT id FROM levels WHERE name = ?`).get(levelName);
  assert.ok(level, levelName);
  const ids = subjectNames.map((n) => {
    const s = db.prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id = s.id WHERE ls.level_id = ? AND s.name = ?`).get(level.id, n);
    assert.ok(s, `${levelName} ${n}`);
    return s.id;
  });
  const pack = findMatchingPack(level.id, ids);
  assert.ok(pack, `pack ${levelName}`);
  const v = validatePackTotals(pack.pack_price, getPackSubjectRates(pack.id));
  assert.strictEqual(v.pack_price, expectedPrice, `${pack.name} prix`);
  assert.strictEqual(v.total_teachers, expectedTeachers, `${pack.name} profs`);
  assert.strictEqual(v.school_share, expectedSchool, `${pack.name} école calculée`);
}

packShare(
  'Tronc commun',
  ['Mathématiques', 'Physique-Chimie', 'SVT', 'Français'],
  350,
  255,
  95
);

const bac1 = db.prepare(`SELECT id FROM levels WHERE name = '1ère Bac' AND COALESCE(is_active,1)=1`).get();
const fr = db.prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id WHERE ls.level_id=? AND s.name='Français'`).get(bac1.id);
const maths = db.prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id WHERE ls.level_id=? AND s.name='Mathématiques'`).get(bac1.id);
const pc = db.prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id WHERE ls.level_id=? AND s.name='Physique-Chimie'`).get(bac1.id);
const arabe = db.prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id WHERE ls.level_id=? AND s.name='Arabe'`).get(bac1.id);
const hg = db.prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id WHERE ls.level_id=? AND s.name='Histoire-Géographie'`).get(bac1.id);
const ei = db.prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id WHERE ls.level_id=? AND s.name='Éducation Islamique'`).get(bac1.id);

let pack = findMatchingPack(bac1.id, [fr.id, maths.id, pc.id, arabe.id, hg.id, ei.id]);
assert.ok(pack);
let v = validatePackTotals(pack.pack_price, getPackSubjectRates(pack.id));
assert.strictEqual(v.pack_price, 700);
assert.strictEqual(v.total_teachers, 530);
assert.strictEqual(v.school_share, 170);

pack = findMatchingPack(bac1.id, [fr.id, maths.id, pc.id]);
v = validatePackTotals(pack.pack_price, getPackSubjectRates(pack.id));
assert.strictEqual(v.pack_price, 500);
assert.strictEqual(v.total_teachers, 320);
assert.strictEqual(v.school_share, 180);

pack = findMatchingPack(bac1.id, [fr.id, arabe.id, ei.id, hg.id]);
v = validatePackTotals(pack.pack_price, getPackSubjectRates(pack.id));
assert.strictEqual(v.pack_price, 500);
assert.strictEqual(v.total_teachers, 350);
assert.strictEqual(v.school_share, 150);

pack = findMatchingPack(bac1.id, [fr.id]);
v = validatePackTotals(pack.pack_price, getPackSubjectRates(pack.id));
assert.strictEqual(v.pack_price, 250);
assert.strictEqual(pack.pack_type, 'single_subject');

const ac3 = db.prepare(`SELECT id FROM levels WHERE name = '3ème année collège'`).get();
const ac3Ids = ['Mathématiques', 'Physique-Chimie', 'Français', 'SVT'].map((n) =>
  db.prepare(`SELECT s.id FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id WHERE ls.level_id=? AND s.name=?`).get(ac3.id, n).id
);
pack = findMatchingPack(ac3.id, ac3Ids);
v = validatePackTotals(pack.pack_price, getPackSubjectRates(pack.id));
assert.strictEqual(v.total_teachers, 215);
assert.strictEqual(v.school_share, 135);

const exp = db.prepare(`SELECT id FROM levels WHERE name = '2ème Bac Sciences Expérimentales'`).get();
const synth = getClassSynthesis(exp.id, '2026-09');
assert.ok(!synth.subjects.some((s) => s.subject_name === 'Philosophie'));
assert.ok(synth.subjects.every((s) => !String(s.remuneration_label).includes('Tarif à définir')));

const frRate = resolveTeacherRate(bac1.id, fr.id);
assert.strictEqual(frRate.mode, 'percentage');
assert.strictEqual(frRate.percentage, 70);
assert.strictEqual(frRate.mention, '300 DH');
const synth1 = getClassSynthesis(bac1.id, '2026-09');
for (const sub of synth1.subjects) {
  assert.ok(!String(sub.remuneration_label).includes('Tarif à définir'), sub.subject_name);
  if (['Français', 'Mathématiques', 'Physique-Chimie', 'SI'].includes(sub.subject_name)) {
    assert.strictEqual(sub.remuneration_mode, 'percentage', sub.subject_name);
    assert.ok(/%/.test(sub.remuneration_label), sub.remuneration_label);
  } else {
    assert.ok(sub.fixed_amount_per_student > 0, `${sub.subject_name} doit avoir un tarif`);
    assert.ok(/DH \/ élève/.test(sub.remuneration_label), sub.remuneration_label);
  }
}

console.log('teacherRates: all tests passed');
