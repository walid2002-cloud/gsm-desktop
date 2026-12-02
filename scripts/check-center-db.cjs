/**
 * Lecture seule : volumes élèves / paiements / profs / comptes.
 * SQLite locale (GSM_DB_PATH) ou PostgreSQL (DATABASE_URL).
 * N’affiche jamais les empreintes de mot de passe.
 */
const fs = require('fs');

function printReport(label, source, rows) {
  const users = rows.users || [];
  console.log(label);
  console.log('  source     :', source);
  console.log('  élèves     :', rows.students);
  console.log('  inscriptions:', rows.subscriptions);
  console.log('  paiements  :', rows.payments);
  console.log('  reçus      :', rows.receipts);
  console.log('  professeurs:', `${rows.teachers_active} actifs / ${rows.teachers} total`);
  console.log('  affectations:', rows.teacher_subjects);
  console.log(
    '  comptes    :',
    users.map((u) => `${u.username}/${u.role}/${u.status}`).join(', ') || '(aucun)'
  );
}

async function fromPostgres(databaseUrl) {
  const { Pool } = require('pg');
  const ssl =
    /localhost|127\.0\.0\.1/i.test(databaseUrl) || databaseUrl.includes('sslmode=disable')
      ? false
      : { rejectUnauthorized: false };
  const pool = new Pool({ connectionString: databaseUrl, ssl, max: 2 });
  const count = async (table) => {
    const r = await pool.query(`SELECT COUNT(*)::int AS c FROM "${table}"`);
    return r.rows[0].c;
  };
  try {
    const teachersActive = await pool.query(
      `SELECT COUNT(*)::int AS c FROM teachers WHERE status = 'active'`
    );
    const users = await pool.query(
      `SELECT username, role, status FROM users ORDER BY role, username`
    );
    printReport('PostgreSQL', 'DATABASE_URL', {
      students: await count('students'),
      subscriptions: await count('subscriptions'),
      payments: await count('payments'),
      receipts: await count('receipts'),
      teachers: await count('teachers'),
      teachers_active: teachersActive.rows[0].c,
      teacher_subjects: await count('teacher_subjects'),
      users: users.rows,
    });
  } finally {
    await pool.end();
  }
}

function fromSqlite(dbPath) {
  if (!fs.existsSync(dbPath)) {
    console.error('SQLite introuvable :', dbPath);
    process.exit(2);
  }
  const Database = require('better-sqlite3');
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  const c = (sql) => db.prepare(sql).get().c;
  printReport('SQLite', dbPath, {
    students: c('SELECT COUNT(*) AS c FROM students'),
    subscriptions: c('SELECT COUNT(*) AS c FROM subscriptions'),
    payments: c('SELECT COUNT(*) AS c FROM payments'),
    receipts: c('SELECT COUNT(*) AS c FROM receipts'),
    teachers: c('SELECT COUNT(*) AS c FROM teachers'),
    teachers_active: c(`SELECT COUNT(*) AS c FROM teachers WHERE status = 'active'`),
    teacher_subjects: c('SELECT COUNT(*) AS c FROM teacher_subjects'),
    users: db.prepare(`SELECT username, role, status FROM users ORDER BY role, username`).all(),
  });
  db.close();
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL || process.env.GSM_DATABASE_URL;
  if (databaseUrl) {
    await fromPostgres(databaseUrl);
    return;
  }
  const { getGsmPrimaryDbPath } = require('../main-process/paths.cjs');
  fromSqlite(process.env.GSM_DB_PATH || getGsmPrimaryDbPath());
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
