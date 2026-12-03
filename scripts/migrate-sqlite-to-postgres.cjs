/**
 * Copie une base SQLite GSM vers PostgreSQL.
 * - conserve les identifiants et relations
 * - relançable : ON CONFLICT met à jour la ligne existante (pas de doublon d’id)
 * - ne lit la SQLite qu’en lecture, ne la supprime jamais
 *
 *   DATABASE_URL=postgres://... GSM_DB_PATH=/chemin/gsm.sqlite node scripts/migrate-sqlite-to-postgres.cjs
 *   (via Electron Node : npm run migrate:postgres)
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { Pool } = require('pg');

const TABLES = [
  'users',
  'levels',
  'subjects',
  'level_subjects',
  'teachers',
  'teacher_subjects',
  'students',
  'subscriptions',
  'subscription_subjects',
  'payments',
  'teacher_payments',
  'receipts',
  'activity_logs',
  'settings',
  'student_subject_history',
  'retargeting_contacts',
  'pricing_packs',
  'pricing_pack_levels',
  'pricing_pack_subjects',
  'teacher_remuneration_history',
  'monthly_closures',
  'monthly_closure_events',
  'student_status_history',
  'charges',
  'payment_call_logs',
];

const COUNT_ENTITIES = [
  'students',
  'teachers',
  'subscriptions',
  'payments',
  'users',
  'levels',
  'subjects',
  'receipts',
  'teacher_subjects',
  'subscription_subjects',
  'charges',
];

/** Saisies d'essai (charges) et journal des connexions de mise en place : non importés sauf GSM_MIGRATE_SKIP. */
const DEFAULT_SKIP = ['charges', 'activity_logs'];

/** Tables d'opérations qui doivent être vides pour un démarrage à zéro. */
const OPERATION_TABLES = [
  'students',
  'subscriptions',
  'subscription_subjects',
  'payments',
  'receipts',
  'teacher_payments',
  'payment_call_logs',
  'monthly_closures',
  'monthly_closure_events',
  'student_status_history',
  'student_subject_history',
  'retargeting_contacts',
];

function skippedTables() {
  const raw = process.env.GSM_MIGRATE_SKIP;
  if (raw == null) return new Set(DEFAULT_SKIP);
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function sqlitePath() {
  return (
    process.env.GSM_DB_PATH ||
    path.join(process.env.HOME || '', 'Library/Application Support/gsm-school-desktop/gsm.sqlite')
  );
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function conflictTarget(table, cols) {
  if (table === 'pricing_pack_levels') return '(pack_id, level_id)';
  if (cols.includes('id')) return '(id)';
  return `(${cols.map(quoteIdent).join(', ')})`;
}

function counts(db, sqlCount) {
  const out = {};
  for (const t of COUNT_ENTITIES) {
    try {
      out[t] = Number(sqlCount(t));
    } catch {
      out[t] = null;
    }
  }
  return out;
}

function tableCount(sqlite, table) {
  const exists = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`).get(table);
  return exists ? sqlite.prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(table)}`).get().c : null;
}

function preview(sqlite, src, skip) {
  console.log(`Aperçu de l’import (aucune écriture) — source : ${src}\n`);
  console.log('Table                          Lignes  Import');
  for (const t of TABLES) {
    const n = tableCount(sqlite, t);
    if (n == null) continue;
    const status = skip.has(t) ? 'EXCLUE' : n ? 'importée' : '(vide)';
    console.log(`${t.padEnd(30)} ${String(n).padStart(6)}  ${status}`);
  }
  console.log('\nComptes :');
  for (const u of sqlite
    .prepare('SELECT username, role, status, password_hash, must_change_password FROM users ORDER BY id')
    .all()) {
    const bcrypt = /^\$2[aby]\$\d{2}\$/.test(u.password_hash || '');
    console.log(
      `  ${u.username} — ${u.role} — ${u.status} — mot de passe : ${bcrypt ? 'empreinte bcrypt' : 'NON BCRYPT'}`
    );
  }
  const t = sqlite
    .prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active FROM teachers`
    )
    .get();
  console.log(`\nProfesseurs : ${t.active} actifs / ${t.total} au total`);
  for (const ex of [...skip]) {
    const n = tableCount(sqlite, ex);
    if (!n) continue;
    console.log(`\nExclu — ${ex} (${n} ligne(s)) :`);
    const rows = sqlite.prepare(`SELECT * FROM ${quoteIdent(ex)} ORDER BY 1 LIMIT 30`).all();
    for (const r of rows) {
      if (ex === 'charges') console.log(`  ${r.charge_date}  ${r.name}  ${r.amount} DH`);
      else if (ex === 'activity_logs') console.log(`  ${r.created_at}  ${r.action}`);
      else console.log('  ', JSON.stringify(r).slice(0, 120));
    }
  }
  const ops = OPERATION_TABLES.filter((t2) => Number(tableCount(sqlite, t2)) > 0);
  console.log(
    ops.length
      ? `\nATTENTION : opérations présentes dans ${ops.join(', ')} — la migration sera refusée.`
      : '\nOpérations : 0 élève, 0 inscription, 0 encaissement, 0 reçu, 0 paie professeur.'
  );
}

async function main() {
  const skip = skippedTables();
  if (process.argv.includes('--preview')) {
    const src = sqlitePath();
    const sqlite = new Database(src, { readonly: true, fileMustExist: true });
    preview(sqlite, src, skip);
    sqlite.close();
    return;
  }
  const databaseUrl = process.env.DATABASE_URL || process.env.GSM_DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL (ou GSM_DATABASE_URL) est requis. La base SQLite n’a pas été modifiée.');
    process.exit(2);
  }

  const src = sqlitePath();
  if (!fs.existsSync(src)) {
    console.error(`SQLite introuvable : ${src}`);
    process.exit(2);
  }

  const sqlite = new Database(src, { readonly: true, fileMustExist: true });
  const before = counts(sqlite, (t) => sqlite.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c);
  const users = sqlite
    .prepare(`SELECT username, role, status FROM users WHERE status = 'active' ORDER BY role, username`)
    .all();
  console.log('SQLite :', src);
  console.log('Comptes avant import :', before);
  console.log('Utilisateurs actifs :', users.map((u) => `${u.username}/${u.role}`).join(', '));

  const expectEmptyStudents = process.env.GSM_EXPECT_EMPTY_STUDENTS !== '0';
  const nonEmptyOps = OPERATION_TABLES.filter((t) => Number(tableCount(sqlite, t)) > 0);
  if (expectEmptyStudents && nonEmptyOps.length) {
    console.error(
      `Refus : la SQLite source contient des opérations (${nonEmptyOps.join(', ')}). Le centre doit démarrer à 0. (GSM_EXPECT_EMPTY_STUDENTS=0 pour forcer.)`
    );
    sqlite.close();
    process.exit(2);
  }

  const ssl =
    /localhost|127\.0\.0\.1/i.test(databaseUrl) || databaseUrl.includes('sslmode=disable')
      ? false
      : { rejectUnauthorized: false };
  const pool = new Pool({ connectionString: databaseUrl, ssl, max: 4 });

  const schema = fs.readFileSync(path.join(__dirname, '..', 'server', 'src', 'db', 'schema.pg.sql'), 'utf8');
  await pool.query(schema);

  async function pgCount(table) {
    try {
      const r = await pool.query(`SELECT COUNT(*)::int AS c FROM ${quoteIdent(table)}`);
      return r.rows[0].c;
    } catch {
      return 0;
    }
  }
  const pgStudents = await pgCount('students');
  const pgPayments = await pgCount('payments');
  console.log('PostgreSQL avant import : élèves=', pgStudents, 'paiements=', pgPayments);
  if (expectEmptyStudents && (pgStudents > 0 || pgPayments > 0)) {
    console.error(
      'Refus : PostgreSQL a déjà des élèves ou des encaissements. Import annulé (SQLite inchangée).'
    );
    await pool.end();
    sqlite.close();
    process.exit(2);
  }

  const report = { sqlite: src, before, tables: {}, after: null, ok: false };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const table of TABLES) {
      if (skip.has(table)) {
        report.tables[table] = { skipped: true, reason: 'exclue (GSM_MIGRATE_SKIP)' };
        console.log(`  ${table}: exclue`);
        continue;
      }
      const exists = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`).get(table);
      if (!exists) {
        report.tables[table] = { skipped: true, reason: 'absent SQLite' };
        continue;
      }
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      const rows = sqlite.prepare(`SELECT * FROM ${table}`).all();
      if (!rows.length) {
        report.tables[table] = { copied: 0, columns: cols.length };
        continue;
      }
      const colSql = cols.map(quoteIdent).join(', ');
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
      const updates = cols
        .filter((c) => c !== 'id' && !(table === 'pricing_pack_levels' && (c === 'pack_id' || c === 'level_id')))
        .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
        .join(', ');
      const target = conflictTarget(table, cols);
      const sql = updates
        ? `INSERT INTO ${quoteIdent(table)} (${colSql}) VALUES (${placeholders}) ON CONFLICT ${target} DO UPDATE SET ${updates}`
        : `INSERT INTO ${quoteIdent(table)} (${colSql}) VALUES (${placeholders}) ON CONFLICT ${target} DO NOTHING`;
      for (const row of rows) {
        await client.query(
          sql,
          cols.map((c) => row[c])
        );
      }
      report.tables[table] = { copied: rows.length, columns: cols.length };
      console.log(`  ${table}: ${rows.length} ligne(s)`);
    }

    const seqs = await client.query(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND (is_identity = 'YES' OR column_default LIKE 'nextval%')
    `);
    for (const r of seqs.rows) {
      await client.query(
        `SELECT setval(
           pg_get_serial_sequence($1, $2),
           COALESCE((SELECT MAX(${quoteIdent(r.column_name)}) FROM ${quoteIdent(r.table_name)}), 1),
           (SELECT MAX(${quoteIdent(r.column_name)}) FROM ${quoteIdent(r.table_name)}) IS NOT NULL
         )`,
        [r.table_name, r.column_name]
      );
    }

    if (process.env.GSM_FORCE_PASSWORD_CHANGE === '1') {
      const forced = await client.query(
        `UPDATE users SET must_change_password = 1 WHERE status = 'active' RETURNING username`
      );
      console.log(`Changement de mot de passe exigé à la prochaine connexion : ${forced.rows.map((r) => r.username).join(', ')}`);
    }

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('Échec — PostgreSQL a été restauré (ROLLBACK). SQLite inchangée.');
    console.error(e);
    await client.release();
    await pool.end();
    sqlite.close();
    process.exit(1);
  }

  client.release();

  const after = {};
  for (const t of COUNT_ENTITIES) {
    const r = await pool.query(`SELECT COUNT(*)::int AS c FROM ${quoteIdent(t)}`);
    after[t] = r.rows[0].c;
  }
  report.after = after;
  const expected = (t) => (skip.has(t) ? 0 : before[t]);
  report.ok = COUNT_ENTITIES.every((t) => expected(t) === after[t]);
  console.log('Comptes après import :', after);
  console.log(report.ok ? 'Contrôle : OK, les totaux correspondent.' : 'Contrôle : ÉCART — voir le détail.');
  for (const t of COUNT_ENTITIES) {
    if (expected(t) !== after[t]) console.log(`  ${t}: attendu ${expected(t)} → PG ${after[t]}`);
  }

  const outDir = path.join(__dirname, '..', 'backups');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `migrate-report-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log('Rapport :', outFile);

  await pool.end();
  sqlite.close();
  process.exit(report.ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
