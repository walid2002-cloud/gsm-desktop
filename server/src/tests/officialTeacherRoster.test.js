const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsm-roster-'));
process.env.GSM_DB_PATH = path.join(tmpDir, 'gsm.sqlite');
process.env.GSM_DEFAULT_ADMIN_PASSWORD = 'AdminTest2026!';
process.env.GSM_DEFAULT_SECRETARY_PASSWORD = 'SecretaireTest2026!';

const { db } = require('../db/database');
const {
  normalizeTeacherKey,
  applyOfficialTeacherRoster,
  OFFICIAL_TEACHER_NAMES,
  getOfficialCatalog,
} = require('../services/officialTeacherRoster');

assert.strictEqual(normalizeTeacherKey('Prof. Oussama'), 'oussama');
assert.strictEqual(normalizeTeacherKey('prof oussama'), 'oussama');
assert.strictEqual(normalizeTeacherKey('Maître Mohssine'), 'mohssine');
assert.strictEqual(normalizeTeacherKey('Maitre mohssine'), 'mohssine');

db.prepare(
  `INSERT INTO teachers (full_name, status) VALUES ('Oussama', 'active'), ('Prof. Oussama', 'active')`
).run();

applyOfficialTeacherRoster(db);

const oussamas = db
  .prepare(`SELECT * FROM teachers WHERE status = 'active' AND full_name LIKE '%Oussama%'`)
  .all();
assert.strictEqual(oussamas.length, 1, 'Oussama doit exister une seule fois');
assert.strictEqual(oussamas[0].full_name, 'Prof Oussama');

for (const name of OFFICIAL_TEACHER_NAMES) {
  const n = db.prepare(`SELECT COUNT(*) AS c FROM teachers WHERE full_name = ? AND status = 'active'`).get(name).c;
  assert.strictEqual(n, 1, `${name} doit exister une seule fois`);
}

const tc = db.prepare(`SELECT id FROM levels WHERE name = 'Tronc commun' AND COALESCE(is_active,1)=1`).get();
assert.ok(tc, 'Tronc commun introuvable');
const tcSubjects = db
  .prepare(
    `SELECT s.name, t.full_name
     FROM level_subjects ls
     JOIN subjects s ON s.id = ls.subject_id
     LEFT JOIN teacher_subjects ts ON ts.level_id = ls.level_id AND ts.subject_id = ls.subject_id
     LEFT JOIN teachers t ON t.id = ts.teacher_id
     WHERE ls.level_id = ?
     ORDER BY s.name`
  )
  .all(tc.id);
assert.strictEqual(tcSubjects.length, 4, 'TC doit avoir exactement 4 matières actives');
assert.ok(tcSubjects.every((r) => r.full_name), 'chaque matière TC doit avoir un professeur');

function subjectsForLevel(levelId) {
  return db
    .prepare(
      `SELECT s.name, t.full_name, ts.fixed_amount_per_student, ts.remuneration_mode,
              ts.percentage_override, ts.notes
       FROM level_subjects ls
       JOIN subjects s ON s.id = ls.subject_id
       LEFT JOIN teacher_subjects ts ON ts.level_id = ls.level_id AND ts.subject_id = ls.subject_id
       LEFT JOIN teachers t ON t.id = ts.teacher_id
       WHERE ls.level_id = ?
       ORDER BY s.name`
    )
    .all(levelId);
}

function assertBac1Common(levelId, label) {
  const rows = subjectsForLevel(levelId);
  const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
  const expected = [
    ['Éducation Islamique', 'Prof Rami'],
    ['Histoire-Géographie', 'Prof Latifi'],
    ['Arabe', 'Prof Boumahdi'],
  ];
  for (const [subject, teacher] of expected) {
    assert.ok(byName[subject], `${label} doit avoir ${subject}`);
    assert.strictEqual(byName[subject].full_name, teacher, `${label} ${subject}`);
    assert.strictEqual(byName[subject].remuneration_mode, 'fixed_per_student');
    assert.strictEqual(byName[subject].fixed_amount_per_student, 70);
  }
}

const bac1 = db
  .prepare(`SELECT id FROM levels WHERE name = '1ère Bac' AND COALESCE(is_active,1)=1`)
  .get();
assert.ok(bac1, '1ère Bac introuvable');
const bac1Subjects = subjectsForLevel(bac1.id);
assert.strictEqual(bac1Subjects.length, 7, '1ère Bac doit avoir 7 matières actives');
const byName = Object.fromEntries(bac1Subjects.map((r) => [r.name, r.full_name]));
assert.strictEqual(byName.Français, 'Maître Mohssine');
assert.strictEqual(byName.Mathématiques, 'Prof Manoub');
assert.strictEqual(byName['Physique-Chimie'], 'Assila');
assert.strictEqual(byName.SI, 'Sifar');
assertBac1Common(bac1.id, '1ère Bac');
const bac1ByRate = Object.fromEntries(bac1Subjects.map((r) => [r.name, r]));
assert.strictEqual(bac1ByRate.Français.remuneration_mode, 'percentage');
assert.strictEqual(bac1ByRate.Français.percentage_override, 70);
assert.strictEqual(bac1ByRate.Français.notes, '300 DH');
assert.strictEqual(bac1ByRate.Mathématiques.percentage_override, 70);
assert.strictEqual(bac1ByRate['Physique-Chimie'].percentage_override, 60);
assert.strictEqual(bac1ByRate.SI.percentage_override, 50);

const splitBac1 = db
  .prepare(
    `SELECT COUNT(*) AS c FROM levels
     WHERE COALESCE(is_active,1)=1 AND name IN (
       '1ère Bac Sciences Mathématiques',
       '1ère Bac Sciences Économiques',
       '1ère Bac Sciences Expérimentales'
     )`
  )
  .get().c;
assert.strictEqual(splitBac1, 0, 'les filières 1ère Bac ne doivent plus être actives');

const oussamaPcOther = db
  .prepare(
    `SELECT COUNT(*) AS c
     FROM teacher_subjects ts
     JOIN teachers t ON t.id = ts.teacher_id
     JOIN subjects s ON s.id = ts.subject_id
     WHERE t.full_name = 'Prof Oussama' AND s.name = 'Physique-Chimie'`
  )
  .get().c;
assert.ok(oussamaPcOther > 0, 'Oussama doit garder PC sur le Tronc commun');

const pc = db.prepare(`SELECT id FROM subjects WHERE name = 'Physique-Chimie'`).get();
const fr = db.prepare(`SELECT id FROM subjects WHERE name = 'Français'`).get();
const maths = db.prepare(`SELECT id FROM subjects WHERE name = 'Mathématiques'`).get();

const student = db
  .prepare(
    `INSERT INTO students (full_name, cycle, level_id, status) VALUES ('Élève 1Bac', 'lycee', ?, 'active')`
  )
  .run(bac1.id);
const activeSub = db
  .prepare(
    `INSERT INTO subscriptions (student_id, level_id, total_price, start_date, due_date, status, payment_status)
     VALUES (?, ?, 500, '2026-09-01', '2026-10-01', 'active', 'paye')`
  )
  .run(student.lastInsertRowid, bac1.id);
for (const sid of [fr.id, maths.id, pc.id]) {
  db.prepare(
    `INSERT INTO subscription_subjects (subscription_id, subject_id, teacher_id, subject_amount, teacher_percentage, teacher_amount, school_amount)
     VALUES (?, ?, ?, 166.67, 30, 50, 116.67)`
  ).run(activeSub.lastInsertRowid, sid, null);
}
db.prepare(
  `INSERT INTO payments (student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after, payment_method, payment_date)
   VALUES (?, ?, 500, 500, 0, 0, 'especes', '2026-09-05')`
).run(student.lastInsertRowid, activeSub.lastInsertRowid);

const cancelledSub = db
  .prepare(
    `INSERT INTO subscriptions (student_id, level_id, total_price, start_date, due_date, status, payment_status)
     VALUES (?, ?, 500, '2025-09-01', '2025-10-01', 'cancelled', 'paye')`
  )
  .run(student.lastInsertRowid, bac1.id);
db.prepare(
  `INSERT INTO subscription_subjects (subscription_id, subject_id, teacher_id, subject_amount, teacher_percentage, teacher_amount, school_amount)
   VALUES (?, ?, ?, 500, 30, 90, 410)`
).run(cancelledSub.lastInsertRowid, pc.id, null);

applyOfficialTeacherRoster(db);

const bac1After = subjectsForLevel(bac1.id);
assert.strictEqual(bac1After.length, 7);
assert.ok(bac1After.some((r) => r.name === 'SI' && r.full_name === 'Sifar'));
assert.ok(bac1After.some((r) => r.name === 'Physique-Chimie' && r.full_name === 'Assila'));

const cancelledPc = db
  .prepare(
    `SELECT COUNT(*) AS c FROM subscription_subjects WHERE subscription_id = ? AND subject_id = ?`
  )
  .get(cancelledSub.lastInsertRowid, pc.id).c;
assert.strictEqual(cancelledPc, 1, 'l’historique d’abonnement annulé doit conserver PC');

const payCount = db
  .prepare(`SELECT COUNT(*) AS c FROM payments WHERE subscription_id = ?`)
  .get(activeSub.lastInsertRowid).c;
assert.strictEqual(payCount, 1, 'les paiements ne doivent pas être supprimés');

const { getClassSynthesis } = require('../services/classAnalytics');
const synth = getClassSynthesis(bac1.id, '2026-09');
assert.strictEqual(synth.summary.subject_count, 7);
assert.strictEqual(synth.summary.teacher_count, 7);
assert.deepStrictEqual(
  synth.subjects.map((s) => [s.subject_name, s.teacher_name]).sort((a, b) => a[0].localeCompare(b[0], 'fr')),
  [
    ['Arabe', 'Prof Boumahdi'],
    ['Éducation Islamique', 'Prof Rami'],
    ['Français', 'Maître Mohssine'],
    ['Histoire-Géographie', 'Prof Latifi'],
    ['Mathématiques', 'Prof Manoub'],
    ['Physique-Chimie', 'Assila'],
    ['SI', 'Sifar'],
  ]
);

const frSynth = synth.subjects.find((s) => s.subject_name === 'Français');
assert.ok(String(frSynth.remuneration_label).includes('70 %'));
assert.ok(String(frSynth.remuneration_label).includes('300 DH'));

const bac2Exp = db
  .prepare(`SELECT id FROM levels WHERE name = '2ème Bac Sciences Expérimentales' AND COALESCE(is_active,1)=1`)
  .get();
const bac2ExpRows = Object.fromEntries(subjectsForLevel(bac2Exp.id).map((r) => [r.name, r]));
assert.strictEqual(bac2ExpRows.Mathématiques.full_name, 'Prof Manoub');
assert.strictEqual(bac2ExpRows.Mathématiques.percentage_override, 70);
assert.strictEqual(bac2ExpRows['Physique-Chimie'].full_name, 'Soufiane');
assert.strictEqual(bac2ExpRows['Physique-Chimie'].percentage_override, 60);
assert.strictEqual(bac2ExpRows.SVT.full_name, 'Mouhib');
assert.strictEqual(bac2ExpRows.SVT.percentage_override, 70);
assert.ok(!bac2ExpRows.Philosophie, 'Philosophie ne doit plus figurer en 2Bac Exp');

const bac2Eco = db
  .prepare(`SELECT id FROM levels WHERE name = '2ème Bac Sciences Économiques' AND COALESCE(is_active,1)=1`)
  .get();
const bac2EcoRows = Object.fromEntries(subjectsForLevel(bac2Eco.id).map((r) => [r.name, r]));
assert.strictEqual(bac2EcoRows.Comptabilité.full_name, 'Alae');
assert.strictEqual(bac2EcoRows.Comptabilité.fixed_amount_per_student, 100);
assert.strictEqual(bac2EcoRows.Comptabilité.remuneration_mode, 'fixed_per_student');
assert.strictEqual(bac2EcoRows['Économie générale et statistiques'].full_name, 'Saad');
assert.strictEqual(bac2EcoRows['Organisation des Entreprises'].full_name, 'Badr');
assert.strictEqual(bac2EcoRows.Mathématiques.full_name, 'Prof Manoub');
assert.strictEqual(bac2EcoRows.Mathématiques.fixed_amount_per_student, 100);

const ac3 = db.prepare(`SELECT id FROM levels WHERE name = '3ème année collège' AND COALESCE(is_active,1)=1`).get();
const ac3Rows = Object.fromEntries(subjectsForLevel(ac3.id).map((r) => [r.name, r]));
assert.strictEqual(ac3Rows['Physique-Chimie'].full_name, 'Prof Ayoub');
assert.strictEqual(ac3Rows['Physique-Chimie'].percentage_override, 50);
assert.strictEqual(ac3Rows.Mathématiques.full_name, 'Belhafiane');
assert.strictEqual(ac3Rows.Mathématiques.percentage_override, 70);
assert.strictEqual(ac3Rows.Français.full_name, 'Wafae');
assert.strictEqual(ac3Rows.Français.percentage_override, 50);
assert.strictEqual(ac3Rows.SVT.full_name, 'Amal');
assert.strictEqual(ac3Rows.SVT.percentage_override, 60);

const primaire = db.prepare(`SELECT id FROM levels WHERE name = 'Primaire' AND COALESCE(is_active,1)=1`).get();
const primaireRows = subjectsForLevel(primaire.id);
assert.strictEqual(primaireRows.length, 1);
assert.strictEqual(primaireRows[0].name, 'Prim');
assert.strictEqual(primaireRows[0].full_name, 'Chaymae');
assert.strictEqual(primaireRows[0].percentage_override, 50);

const communication = db.prepare(`SELECT * FROM levels WHERE name = 'Communication'`).get();
assert.ok(communication, 'classe Communication créée');
assert.strictEqual(communication.cycle, 'independant');
assert.strictEqual(
  db.prepare(`SELECT COUNT(*) AS c FROM levels WHERE cycle = 'college' AND name = 'Communication'`).get().c,
  0
);
const commRows = subjectsForLevel(communication.id);
assert.strictEqual(commRows.length, 1);
assert.strictEqual(commRows[0].name, 'Communication');
assert.strictEqual(commRows[0].full_name, 'Chaymae');
assert.strictEqual(Number(commRows[0].percentage_override), 50);
assert.notStrictEqual(communication.id, primaire.id, 'Communication et Primaire restent des classes distinctes');

const chaymaeAc = db
  .prepare(
    `SELECT COUNT(*) AS c
     FROM teacher_subjects ts
     JOIN teachers t ON t.id = ts.teacher_id
     JOIN levels l ON l.id = ts.level_id
     WHERE t.full_name = 'Chaymae' AND l.name IN ('1ère année collège', '2ème année collège')`
  )
  .get().c;
assert.strictEqual(chaymaeAc, 0, 'Chaymae ne doit pas être affectée en 1AC/2AC');

db.prepare(
  `INSERT OR IGNORE INTO levels (cycle, name) VALUES
     ('college', '1ère année collège'),
     ('college', '2ème année collège'),
     ('lycee', '2ème Bac Sciences Mathématiques')`
).run();
db.prepare(
  `UPDATE levels SET is_active = 1 WHERE name IN ('1ère année collège', '2ème année collège', '2ème Bac Sciences Mathématiques')`
).run();
applyOfficialTeacherRoster(db);
const retired = db
  .prepare(
    `SELECT name, COALESCE(is_active, 1) AS is_active FROM levels
     WHERE name IN ('1ère année collège', '2ème année collège', '2ème Bac Sciences Mathématiques')`
  )
  .all();
assert.ok(retired.length >= 3, 'les classes retirées doivent rester en base pour l’historique');
assert.ok(
  retired.every((r) => Number(r.is_active) === 0),
  '1AC, 2AC et 2Bac SM doivent être désactivées'
);
const retiredAssigns = db
  .prepare(
    `SELECT COUNT(*) AS c FROM teacher_subjects ts
     JOIN levels l ON l.id = ts.level_id
     WHERE l.name IN ('1ère année collège', '2ème année collège', '2ème Bac Sciences Mathématiques')`
  )
  .get().c;
assert.strictEqual(retiredAssigns, 0, 'plus d’affectation professeur sur les classes retirées');
const catalogNames = getOfficialCatalog(db).levels.map((l) => l.name);
assert.ok(!catalogNames.includes('1ère année collège'));
assert.ok(!catalogNames.includes('2ème année collège'));
assert.ok(!catalogNames.includes('2ème Bac Sciences Mathématiques'));

const dupSlots = db
  .prepare(
    `SELECT level_id, subject_id, COUNT(*) AS c FROM teacher_subjects
     GROUP BY level_id, subject_id HAVING COUNT(*) > 1`
  )
  .all();
assert.strictEqual(dupSlots.length, 0, 'un seul professeur par matière / classe');

console.log('officialTeacherRoster: all tests passed');
