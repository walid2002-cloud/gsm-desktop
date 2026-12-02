#!/usr/bin/env node
/**
 * Complète professeurs + affectations + tarifs fixes (idempotent).
 * Ne touche pas aux élèves, inscriptions ni paiements.
 *
 * Usage: npm run seed:teachers
 */
const { db } = require('../server/src/db/database');
const { resolveFixedRate, normalizeSubject } = require('../server/src/services/teacherRates');
const { logRemunerationChange } = require('../server/src/services/remunerationHistory');
const { roundMoney } = require('../server/src/services/money');
const { refuseDemoSeed } = require('./refuse-demo-seed.cjs');

const stats = {
  teachers_created: 0,
  teachers_reused: 0,
  assignments_created: 0,
  assignments_updated: 0,
  rates_defined: 0,
  rates_undefined: 0,
  subscription_lines_updated: 0,
};

const undefinedRates = [];
const teacherIdCache = new Map();
const createdTeacherIds = new Set();
const reusedTeacherIds = new Set();

const TEACHER_POOL = [
  { full_name: 'Ahmed El Mansouri', phone: '0662000001', email: 'ahmed.mansouri@gsm-demo.ma', subjects: ['Mathématiques'] },
  { full_name: 'Youssef Amrani', phone: '0662000002', email: 'youssef.amrani@gsm-demo.ma', subjects: ['Physique-Chimie'] },
  { full_name: 'Karim Berrada', phone: '0662000003', email: 'karim.berrada@gsm-demo.ma', subjects: ['Philosophie'] },
  { full_name: 'Salma Idrissi', phone: '0662000004', email: 'salma.idrissi@gsm-demo.ma', subjects: ['Anglais'] },
  { full_name: 'Mehdi Alaoui', phone: '0662000005', email: 'mehdi.alaoui@gsm-demo.ma', subjects: ['Français'] },
  { full_name: 'Nabil Tazi', phone: '0662000006', email: 'nabil.tazi@gsm-demo.ma', subjects: ['Organisation des Entreprises', 'Économie générale et statistiques'] },
  { full_name: 'Imane Bennani', phone: '0662000007', email: 'imane.bennani@gsm-demo.ma', subjects: ['SVT'] },
  { full_name: 'Rachid El Fassi', phone: '0662000008', email: 'rachid.fassi@gsm-demo.ma', subjects: ['Comptabilité'] },
  { full_name: 'Othmane Benjelloun', phone: '0662000009', email: 'othmane.benjelloun@gsm-demo.ma', subjects: ['Économie générale et statistiques'] },
  { full_name: 'Sara Ouazzani', phone: '0662000010', email: 'sara.ouazzani@gsm-demo.ma', subjects: ['Anglais', 'Français'] },
  { full_name: 'Hicham Lahlou', phone: '0662000011', email: 'hicham.lahlou@gsm-demo.ma', subjects: ['Éducation Islamique'] },
  { full_name: 'Lina Chraibi', phone: '0662000012', email: 'lina.chraibi@gsm-demo.ma', subjects: ['Arabe', 'Histoire-Géographie'] },
  { full_name: 'Adil Bennis', phone: '0662000013', email: 'adil.bennis@gsm-demo.ma', subjects: ['Mathématiques', 'Physique-Chimie'] },
  { full_name: 'Kawtar Mansouri', phone: '0662000014', email: 'kawtar.mansouri@gsm-demo.ma', subjects: ['SVT', 'Français'] },
  { full_name: 'Zakaria Amrani', phone: '0662000015', email: 'zakaria.amrani@gsm-demo.ma', subjects: ['Philosophie', 'Anglais'] },
];

function getAdminUserId() {
  return db.prepare(`SELECT id FROM users WHERE role = 'ADMIN' AND status = 'active' LIMIT 1`).get()?.id || null;
}

function teacherForSubject(subjectName) {
  const norm = normalizeSubject(subjectName);
  for (const t of TEACHER_POOL) {
    if (t.subjects.some((s) => normalizeSubject(s) === norm)) return t;
  }
  return TEACHER_POOL[subjectName.length % TEACHER_POOL.length];
}

function findOrCreateTeacher(def) {
  if (teacherIdCache.has(def.full_name)) return teacherIdCache.get(def.full_name);

  const byName = db
    .prepare(`SELECT id FROM teachers WHERE lower(trim(full_name)) = lower(trim(?)) AND status = 'active'`)
    .get(def.full_name);
  if (byName) {
    reusedTeacherIds.add(byName.id);
    teacherIdCache.set(def.full_name, byName.id);
    return byName.id;
  }
  const byPhone = def.phone
    ? db.prepare(`SELECT id FROM teachers WHERE phone = ? AND status = 'active'`).get(def.phone)
    : null;
  if (byPhone) {
    reusedTeacherIds.add(byPhone.id);
    teacherIdCache.set(def.full_name, byPhone.id);
    return byPhone.id;
  }
  const r = db
    .prepare(
      `INSERT INTO teachers (full_name, phone, email, remuneration_type, default_percentage, status)
       VALUES (?, ?, ?, 'percentage', 30, 'active')`
    )
    .run(def.full_name, def.phone, def.email);
  const id = Number(r.lastInsertRowid);
  createdTeacherIds.add(id);
  teacherIdCache.set(def.full_name, id);
  return id;
}

function getRequiredLevelSubjects() {
  const used = db
    .prepare(
      `SELECT DISTINCT sub.level_id, ss.subject_id, l.name AS level_name, s.name AS subject_name
       FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id AND sub.status = 'active'
       JOIN students st ON st.id = sub.student_id AND st.status = 'active'
       JOIN levels l ON l.id = sub.level_id
       JOIN subjects s ON s.id = ss.subject_id`
    )
    .all();

  const authorized = db
    .prepare(
      `SELECT DISTINCT ls.level_id, ls.subject_id, l.name AS level_name, s.name AS subject_name
       FROM level_subjects ls
       JOIN levels l ON l.id = ls.level_id
       JOIN subjects s ON s.id = ls.subject_id
       WHERE EXISTS (
         SELECT 1 FROM students st WHERE st.level_id = ls.level_id AND st.status = 'active'
       )`
    )
    .all();

  const map = new Map();
  for (const row of [...used, ...authorized]) {
    map.set(`${row.level_id}|${row.subject_id}`, row);
  }
  return [...map.values()];
}

function upsertAssignment(levelId, subjectId, teacherId, fixedAmount, defined, adminId) {
  const existing = db
    .prepare(`SELECT * FROM teacher_subjects WHERE level_id = ? AND subject_id = ? LIMIT 1`)
    .get(levelId, subjectId);

  const mode = 'fixed_per_student';
  const fixed = defined && fixedAmount != null ? fixedAmount : null;

  if (existing) {
    const needsUpdate =
      existing.teacher_id !== teacherId ||
      existing.remuneration_mode !== mode ||
      (existing.fixed_amount_per_student ?? null) !== (fixed ?? null);

    if (needsUpdate) {
      db.prepare(
        `UPDATE teacher_subjects
         SET teacher_id = ?, remuneration_mode = ?, fixed_amount_per_student = ?, percentage_override = NULL
         WHERE level_id = ? AND subject_id = ?`
      ).run(teacherId, mode, fixed, levelId, subjectId);

      logRemunerationChange({
        level_id: levelId,
        subject_id: subjectId,
        teacher_id: teacherId,
        remuneration_mode: mode,
        fixed_amount: fixed,
        percentage: null,
        userId: adminId,
      });
      stats.assignments_updated++;
    }
    return;
  }

  db.prepare(
    `INSERT INTO teacher_subjects (teacher_id, level_id, subject_id, remuneration_mode, fixed_amount_per_student, percentage_override)
     VALUES (?, ?, ?, ?, ?, NULL)`
  ).run(teacherId, levelId, subjectId, mode, fixed);

  logRemunerationChange({
    level_id: levelId,
    subject_id: subjectId,
    teacher_id: teacherId,
    remuneration_mode: mode,
    fixed_amount: fixed,
    percentage: null,
    userId: adminId,
  });
  stats.assignments_created++;
}

function backfillSubscriptionSubjects() {
  const lines = db
    .prepare(
      `SELECT ss.id, ss.subscription_id, ss.subject_id, ss.subject_amount,
              sub.level_id, sub.total_price, sub.normal_reference_price
       FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id
       WHERE sub.status = 'active'`
    )
    .all();

  const upd = db.prepare(
    `UPDATE subscription_subjects
     SET teacher_id = ?, remuneration_mode = ?, fixed_amount_per_student = ?,
         teacher_amount = ?, teacher_percentage = 0, school_amount = ?
     WHERE id = ?`
  );

  for (const line of lines) {
    const ts = db
      .prepare(`SELECT * FROM teacher_subjects WHERE level_id = ? AND subject_id = ? LIMIT 1`)
      .get(line.level_id, line.subject_id);
    if (!ts?.teacher_id) continue;

    const ref = Number(line.normal_reference_price) || Number(line.total_price) || 1;
    const discountRatio = ref > 0 ? Number(line.total_price) / ref : 1;
    const baseFixed = ts.fixed_amount_per_student != null ? Number(ts.fixed_amount_per_student) : null;
    const fixedSnapshot =
      baseFixed != null && baseFixed > 0 ? roundMoney(baseFixed * discountRatio) : null;

    const subjectAmount = roundMoney(Number(line.subject_amount) || 0);
    const teacherAmount = fixedSnapshot ?? 0;
    const schoolAmount = roundMoney(Math.max(0, subjectAmount - teacherAmount));

    upd.run(
      ts.teacher_id,
      'fixed_per_student',
      fixedSnapshot,
      teacherAmount,
      schoolAmount,
      line.id
    );
    stats.subscription_lines_updated++;
  }
}

function main() {
  refuseDemoSeed(db);
  console.log('=== Complément professeurs + rémunération GSM ===\n');

  const adminId = getAdminUserId();
  const pairs = getRequiredLevelSubjects();
  console.log(`Couples classe/matière à traiter : ${pairs.length}\n`);

  const tx = db.transaction(() => {
    for (const row of pairs) {
      const { amount, defined } = resolveFixedRate(row.level_name, row.subject_name);
      const teacherDef = teacherForSubject(row.subject_name);
      const teacherId = findOrCreateTeacher(teacherDef);

      upsertAssignment(row.level_id, row.subject_id, teacherId, amount, defined, adminId);

      if (defined && amount != null) stats.rates_defined++;
      else {
        stats.rates_undefined++;
        undefinedRates.push(`${row.level_name} — ${row.subject_name}`);
      }
    }

    backfillSubscriptionSubjects();
  });

  try {
    tx();
  } catch (e) {
    console.error('❌ Erreur (rollback) :', e.message);
    process.exit(1);
  }

  console.log('✅ Complément terminé\n');
  stats.teachers_created = createdTeacherIds.size;
  stats.teachers_reused = reusedTeacherIds.size;
  console.log(`Professeurs créés        : ${stats.teachers_created}`);
  console.log(`Professeurs réutilisés   : ${stats.teachers_reused}`);
  console.log(`Affectations créées      : ${stats.assignments_created}`);
  console.log(`Affectations mises à jour: ${stats.assignments_updated}`);
  console.log(`Tarifs définis           : ${stats.rates_defined}`);
  console.log(`Tarifs à définir         : ${stats.rates_undefined}`);
  console.log(`Lignes abonnement sync   : ${stats.subscription_lines_updated}`);

  if (undefinedRates.length) {
    console.log('\nMatières sans tarif connu :');
    [...new Set(undefinedRates)].sort().forEach((l) => console.log(`  • ${l}`));
  }

  const eco = db.prepare(`SELECT id, name FROM levels WHERE name LIKE '%2%Économiques%'`).get();
  if (eco) {
    const synth = db
      .prepare(
        `SELECT COUNT(DISTINCT ts.subject_id) AS subs,
                SUM(CASE WHEN ts.fixed_amount_per_student > 0 THEN 1 ELSE 0 END) AS rated
         FROM teacher_subjects ts WHERE ts.level_id = ?`
      )
      .get(eco.id);
    console.log(`\nVérif 2 Bac ECO : ${synth.subs} matières affectées, ${synth.rated} avec tarif > 0`);
  }

  console.log('');
}

main();
