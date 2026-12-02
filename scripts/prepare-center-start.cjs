/**
 * Prépare la SQLite locale du centre : sauvegarde datée, puis suppression
 * des élèves / inscriptions / encaissements de démonstration.
 * Conserve professeurs, affectations, tarifs, paramètres, comptes ADMIN/SECRETAIRE.
 *
 * Ne s’exécute jamais sur PostgreSQL. Ne touche pas gsm-data-dev.
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { getGsmPrimaryDbPath } = require('../main-process/paths.cjs');

const STUDENT_TABLES = [
  'receipts',
  'payments',
  'payment_call_logs',
  'retargeting_contacts',
  'student_subject_history',
  'student_status_history',
  'subscription_subjects',
  'subscriptions',
  'students',
];

const DEMO_FINANCE_TABLES = ['teacher_payments', 'monthly_closure_events', 'monthly_closures'];

const KEEP_TABLES = [
  'teachers',
  'teacher_subjects',
  'teacher_remuneration_history',
  'users',
  'levels',
  'subjects',
  'level_subjects',
  'settings',
  'pricing_packs',
  'pricing_pack_levels',
  'pricing_pack_subjects',
  'charges',
];

function tableExists(db, name) {
  return Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name));
}

function countTable(db, name) {
  if (!tableExists(db, name)) return null;
  return Number(db.prepare(`SELECT COUNT(*) AS c FROM ${name}`).get().c);
}

function snapshot(db) {
  const out = {};
  for (const t of [...STUDENT_TABLES, ...DEMO_FINANCE_TABLES, ...KEEP_TABLES, 'activity_logs']) {
    out[t] = countTable(db, t);
  }
  return out;
}

async function main() {
  if (process.env.DATABASE_URL || process.env.GSM_DATABASE_URL) {
    console.error('Refus : DATABASE_URL est défini. Ce nettoyage ne s’applique qu’à la SQLite locale.');
    process.exit(2);
  }

  const dbPath = process.env.GSM_DB_PATH || getGsmPrimaryDbPath();
  const expected = getGsmPrimaryDbPath();
  if (path.resolve(dbPath) !== path.resolve(expected)) {
    console.error('Refus : la base demandée n’est pas la SQLite Electron du centre.');
    console.error('  demandée :', dbPath);
    console.error('  attendue :', expected);
    process.exit(2);
  }
  if (!fs.existsSync(dbPath)) {
    console.error('SQLite introuvable :', dbPath);
    process.exit(2);
  }

  console.log('Moteur          : SQLite locale (Electron)');
  console.log('PostgreSQL      : non (DATABASE_URL absent)');
  console.log('Base ciblée     :', dbPath);
  console.log('Hors cible      : gsm-data-dev et PostgreSQL hébergée (non touchées)\n');

  const live = new Database(dbPath);
  live.pragma('foreign_keys = ON');

  const before = snapshot(live);
  const teachersBefore = live.prepare(`SELECT id, full_name, status FROM teachers ORDER BY full_name`).all();
  const usersBefore = live.prepare(`SELECT username, role, status FROM users ORDER BY role`).all();
  console.log('Avant nettoyage :');
  console.log('  élèves         ', before.students);
  console.log('  inscriptions   ', before.subscriptions);
  console.log('  paiements      ', before.payments);
  console.log('  reçus          ', before.receipts);
  console.log('  paiements prof ', before.teacher_payments);
  console.log('  professeurs    ', teachersBefore.length, `(${teachersBefore.filter((t) => t.status === 'active').length} actifs)`);
  console.log('  comptes        ', usersBefore.map((u) => `${u.username}/${u.role}`).join(', '));

  const backupDir = path.join(__dirname, '..', 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupPath = path.join(backupDir, `gsm-pre-center-start-${stamp}.sqlite`);

  await live.backup(backupPath);
  if (!fs.existsSync(backupPath) || fs.statSync(backupPath).size < 100) {
    console.error('Sauvegarde illisible ou vide :', backupPath);
    live.close();
    process.exit(1);
  }

  const backup = new Database(backupPath, { readonly: true, fileMustExist: true });
  const header = Buffer.alloc(16);
  const fd = fs.openSync(backupPath, 'r');
  fs.readSync(fd, header, 0, 16, 0);
  fs.closeSync(fd);
  if (!header.toString('utf8').startsWith('SQLite format 3')) {
    console.error('Sauvegarde : en-tête SQLite invalide.');
    backup.close();
    live.close();
    process.exit(1);
  }
  const backupSnap = snapshot(backup);
  const backupOk =
    backupSnap.students === before.students &&
    backupSnap.teachers === before.teachers &&
    backupSnap.subscriptions === before.subscriptions &&
    backupSnap.payments === before.payments;
  backup.close();
  if (!backupOk) {
    console.error('Sauvegarde lisible mais les totaux ne correspondent pas à la base live. Abandon.');
    live.close();
    process.exit(1);
  }
  console.log('\nSauvegarde OK   :', backupPath);
  console.log('Taille          :', fs.statSync(backupPath).size, 'octets');
  console.log('Contrôle lecture: élèves/profs/inscriptions/paiements identiques à la live.\n');

  const deleted = {};
  const tx = live.transaction(() => {
    for (const t of [...STUDENT_TABLES, ...DEMO_FINANCE_TABLES]) {
      if (!tableExists(live, t)) {
        deleted[t] = 0;
        continue;
      }
      deleted[t] = countTable(live, t) || 0;
      live.prepare(`DELETE FROM ${t}`).run();
    }
    if (tableExists(live, 'activity_logs')) {
      const info = live
        .prepare(`DELETE FROM activity_logs WHERE action NOT IN ('bootstrap', 'bootstrap_secretary')`)
        .run();
      deleted.activity_logs = info.changes;
    }
    const liveKey = 'gsm.center_live_v1';
    const stampIso = new Date().toISOString();
    const existing = live.prepare(`SELECT id FROM settings WHERE key = ?`).get(liveKey);
    if (existing) {
      live.prepare(`UPDATE settings SET value = ? WHERE id = ?`).run(stampIso, existing.id);
    } else {
      live.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)`).run(liveKey, stampIso);
    }
    if (tableExists(live, 'sqlite_sequence')) {
      const names = [...STUDENT_TABLES, ...DEMO_FINANCE_TABLES, 'activity_logs'];
      const placeholders = names.map(() => '?').join(',');
      live.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${placeholders})`).run(...names);
    }
  });
  tx();

  const after = snapshot(live);
  const teachersAfter = live.prepare(`SELECT id, full_name, status FROM teachers ORDER BY id`).all();
  const usersAfter = live.prepare(`SELECT username, role, status FROM users`).all();
  const assignmentsAfter = countTable(live, 'teacher_subjects');
  const ratesAfter = countTable(live, 'teacher_remuneration_history');

  const emptyOk =
    (after.students || 0) === 0 &&
    (after.subscriptions || 0) === 0 &&
    (after.payments || 0) === 0 &&
    (after.receipts || 0) === 0 &&
    (after.teacher_payments || 0) === 0 &&
    (after.payment_call_logs || 0) === 0 &&
    (after.retargeting_contacts || 0) === 0 &&
    (after.student_subject_history || 0) === 0 &&
    (after.student_status_history || 0) === 0;

  const keepOk =
    teachersAfter.length === teachersBefore.length &&
    usersAfter.some((u) => u.username === 'admin' && u.role === 'ADMIN' && u.status === 'active') &&
    usersAfter.some((u) => u.username === 'secretaire' && u.role === 'SECRETAIRE' && u.status === 'active') &&
    assignmentsAfter === before.teacher_subjects &&
    (after.charges || 0) === (before.charges || 0);

  const activeStudents = live.prepare(`SELECT COUNT(*) AS c FROM students WHERE status = 'active'`).get().c;
  const remainingToCollect = live
    .prepare(
      `SELECT COALESCE(SUM(remaining_amount), 0) AS s FROM subscriptions WHERE status = 'active'`
    )
    .get().s;
  const late = live
    .prepare(
      `SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'active' AND payment_status IN ('en_retard','non_paye','partiel')`
    )
    .get().c;
  const collected = live.prepare(`SELECT COALESCE(SUM(amount), 0) AS s FROM payments`).get().s;
  const evolutionRows = live
    .prepare(
      `SELECT COUNT(*) AS c FROM students
        WHERE date(COALESCE(enrollment_date, created_at)) <= date('now')`
    )
    .get().c;

  live.close();

  console.log('Après nettoyage :');
  console.log('  élèves actifs          ', activeStudents);
  console.log('  inscriptions           ', after.subscriptions);
  console.log('  encaissements          ', after.payments, `/ montant ${collected}`);
  console.log('  retards                ', late);
  console.log('  restes à encaisser     ', remainingToCollect);
  console.log('  évolution (élèves)     ', evolutionRows);
  console.log('  professeurs conservés  ', teachersAfter.length);
  console.log('  affectations conservées', assignmentsAfter);
  console.log('  historique rémun.      ', ratesAfter);
  console.log('  comptes                ', usersAfter.map((u) => `${u.username}/${u.role}/${u.status}`).join(', '));

  console.log('\nSuppressions :');
  for (const [t, n] of Object.entries(deleted)) {
    console.log(`  ${t}: ${n}`);
  }

  const report = {
    engine: 'sqlite',
    dbPath,
    backupPath,
    before,
    after,
    deleted,
    teachersKept: teachersAfter.length,
    teacherAssignmentsKept: assignmentsAfter,
    ok: emptyOk && keepOk,
  };
  const reportPath = path.join(backupDir, `center-start-report-${stamp}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log('\nRapport :', reportPath);

  if (!emptyOk || !keepOk) {
    console.error('\nÉchec du contrôle post-nettoyage.');
    process.exit(1);
  }
  console.log('\nNettoyage OK. SQLite live prête pour le démarrage réel du centre.');
  console.log('Sauvegarde (hors Git) :', backupPath);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
