const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsm-indep-'));
process.env.GSM_DB_PATH = path.join(tmpDir, 'gsm.sqlite');
process.env.GSM_DEFAULT_ADMIN_PASSWORD = 'AdminTest2026!';
process.env.GSM_DEFAULT_SECRETARY_PASSWORD = 'SecretaireTest2026!';

const { db } = require('../db/database');
const { applyOfficialTeacherRoster } = require('../services/officialTeacherRoster');
const { migrateIndependentCourses } = require('../db/migrationsV2');
const { getStudentsOverview } = require('../services/studentsOverview');
const { getTeachersLevelsOverview, getMonthlyFinanceOverview } = require('../services/financeOverview');

applyOfficialTeacherRoster(db);

const communication = db.prepare(`SELECT * FROM levels WHERE name = 'Communication'`).get();
const primaire = db.prepare(`SELECT * FROM levels WHERE name = 'Primaire'`).get();
const collegeLevel = db.prepare(`SELECT * FROM levels WHERE name = '3ème année collège' AND COALESCE(is_active,1)=1`).get();
assert.ok(communication && primaire && collegeLevel);
assert.strictEqual(communication.cycle, 'independant');
assert.notStrictEqual(communication.id, primaire.id);

const commSubject = db.prepare(`SELECT id FROM subjects WHERE name = 'Communication'`).get();
const today = new Date().toISOString().slice(0, 10);
const month = today.slice(0, 7);

const commStudent = db
  .prepare(
    `INSERT INTO students (full_name, cycle, level_id, status, enrollment_date) VALUES (?, 'independant', ?, 'active', ?)`
  )
  .run('Inscrit Communication', communication.id, today);
const collegeStudent = db
  .prepare(
    `INSERT INTO students (full_name, cycle, level_id, status, enrollment_date) VALUES (?, 'college', ?, 'active', ?)`
  )
  .run('Élève Collège', collegeLevel.id, today);

const commSub = db
  .prepare(
    `INSERT INTO subscriptions (student_id, level_id, total_price, paid_amount, remaining_amount, start_date, due_date, status, payment_status)
     VALUES (?, ?, 400, 400, 0, ?, ?, 'active', 'paye')`
  )
  .run(commStudent.lastInsertRowid, communication.id, today, `${month}-01`);

db.prepare(
  `INSERT INTO payments (student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after, payment_method, payment_date, notes)
   VALUES (?, ?, 400, 400, 0, 0, 'especes', ?, 'Communication')`
).run(commStudent.lastInsertRowid, commSub.lastInsertRowid, today);

if (commSubject) {
  const chaymaeId = db.prepare(`SELECT id FROM teachers WHERE full_name = 'Chaymae'`).get()?.id;
  db.prepare(
    `INSERT INTO subscription_subjects (subscription_id, subject_id, teacher_id, subject_amount, teacher_percentage, teacher_amount, school_amount)
     VALUES (?, ?, ?, 400, 50, 200, 200)`
  ).run(commSub.lastInsertRowid, commSubject.id, chaymaeId || null);
}

const commStudentId = commStudent.lastInsertRowid;
const commSubId = commSub.lastInsertRowid;
const payment = db.prepare(`SELECT * FROM payments WHERE subscription_id = ?`).get(commSubId);
assert.ok(payment);

db.prepare(`UPDATE levels SET cycle = 'college' WHERE id = ?`).run(communication.id);
db.prepare(`UPDATE students SET cycle = 'college' WHERE id = ?`).run(commStudentId);
migrateIndependentCourses(db);

const afterLevel = db.prepare(`SELECT * FROM levels WHERE id = ?`).get(communication.id);
const afterStudent = db.prepare(`SELECT * FROM students WHERE id = ?`).get(commStudentId);
const afterSub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(commSubId);
const afterPay = db.prepare(`SELECT * FROM payments WHERE id = ?`).get(payment.id);

assert.strictEqual(afterLevel.cycle, 'independant');
assert.strictEqual(afterStudent.cycle, 'independant');
assert.strictEqual(afterStudent.level_id, communication.id);
assert.strictEqual(afterSub.id, commSubId);
assert.strictEqual(Number(afterPay.amount), 400);

const overview = getStudentsOverview(db);
const collegeCycle = overview.cycles.find((c) => c.id === 'college');
const indepCycle = overview.cycles.find((c) => c.id === 'independant');
assert.ok(indepCycle, 'catégorie Cours indépendants présente');
assert.strictEqual(indepCycle.label, 'Cours indépendants');
assert.ok(indepCycle.levels.some((l) => l.name === 'Communication'));
assert.ok(collegeCycle.levels.every((l) => l.name !== 'Communication'));
assert.ok(
  collegeCycle.levels.every((l) => l.id !== communication.id),
  'Communication n’est pas dans les effectifs collège'
);
assert.ok(indepCycle.student_count >= 1);

const teachersOverview = getTeachersLevelsOverview();
assert.ok((teachersOverview.cycles.independant || []).some((l) => l.level_name === 'Communication'));
assert.ok(!(teachersOverview.cycles.college || []).some((l) => l.level_name === 'Communication'));

const monthOverview = getMonthlyFinanceOverview(month);
assert.ok((monthOverview.cycles.independant || []).some((l) => l.level_name === 'Communication'));
assert.ok(!(monthOverview.cycles.college || []).some((l) => l.level_name === 'Communication'));

const chaymae = db.prepare(`SELECT id FROM teachers WHERE full_name = 'Chaymae'`).get();
const chaymaeAssigns = db
  .prepare(
    `SELECT l.name AS level_name, l.cycle, ts.percentage_override
     FROM teacher_subjects ts
     JOIN levels l ON l.id = ts.level_id
     WHERE ts.teacher_id = ?`
  )
  .all(chaymae.id);
assert.ok(chaymaeAssigns.some((a) => a.level_name === 'Communication' && a.cycle === 'independant' && a.percentage_override === 50));
assert.ok(chaymaeAssigns.some((a) => a.level_name === 'Primaire' && a.cycle === 'primaire' && a.percentage_override === 50));

const isolated = new Database(':memory:');
isolated.exec(`
  CREATE TABLE levels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle TEXT NOT NULL CHECK(cycle IN ('primaire','college','lycee')),
    name TEXT NOT NULL,
    UNIQUE(cycle, name)
  );
  CREATE TABLE students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    cycle TEXT NOT NULL CHECK(cycle IN ('primaire','college','lycee')),
    level_id INTEGER NOT NULL REFERENCES levels(id),
    status TEXT NOT NULL DEFAULT 'active'
  );
`);
isolated.prepare(`INSERT INTO levels (cycle, name) VALUES ('college', 'Communication')`).run();
const oldId = isolated.prepare(`SELECT id FROM levels WHERE name = 'Communication'`).get().id;
isolated.prepare(`INSERT INTO students (full_name, cycle, level_id) VALUES ('Amina Comm', 'college', ?)`).run(oldId);
migrateIndependentCourses(isolated);
const rebuilt = isolated.prepare(`SELECT * FROM levels WHERE id = ?`).get(oldId);
const rebuiltStudent = isolated.prepare(`SELECT * FROM students WHERE full_name = 'Amina Comm'`).get();
assert.strictEqual(rebuilt.cycle, 'independant');
assert.strictEqual(rebuiltStudent.cycle, 'independant');
assert.strictEqual(rebuiltStudent.level_id, oldId);
const sql = isolated.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='levels'`).get().sql;
assert.ok(sql.includes("'independant'"));
isolated.close();

console.log('independentCourse: all tests passed');
