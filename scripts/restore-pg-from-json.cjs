#!/usr/bin/env node
/**
 * Restaure une sauvegarde JSON GSM (téléchargée depuis Paramètres → Sauvegarde)
 * dans une base PostgreSQL. REMPLACE tout le contenu de la base cible.
 *
 *   DATABASE_URL='postgres://…' node scripts/restore-pg-from-json.cjs gsm-backup-….json --confirm-overwrite
 *
 * Sans --confirm-overwrite : affiche seulement le contenu de la sauvegarde et de la base cible.
 * Arrêter le service web (ou le suspendre) pendant la restauration.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { FORMAT } = require('../server/src/db/jsonBackup');

async function main() {
  const file = process.argv[2];
  const confirm = process.argv.includes('--confirm-overwrite');
  const url = process.env.DATABASE_URL;
  if (!file || !url) {
    console.error('Usage : DATABASE_URL=… node scripts/restore-pg-from-json.cjs <sauvegarde.json> [--confirm-overwrite]');
    process.exit(2);
  }
  const dump = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  if (dump.format !== FORMAT || !Array.isArray(dump.order) || !dump.tables) {
    throw new Error('Ce fichier n’est pas une sauvegarde JSON GSM.');
  }
  console.log(`Sauvegarde du ${dump.exported_at}`);
  for (const t of ['users', 'teachers', 'teacher_subjects', 'students', 'subscriptions', 'payments']) {
    if (dump.counts?.[t] != null) console.log(`  ${t}: ${dump.counts[t]}`);
  }

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const listTables = async () =>
      new Set(
        (
          await client.query(
            `SELECT table_name FROM information_schema.tables
              WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
          )
        ).rows.map((r) => r.table_name)
      );
    let targetTables = await listTables();
    if (!targetTables.has('users')) {
      if (!confirm) {
        console.log('Base cible vide : le schéma GSM sera créé avec --confirm-overwrite.');
        return;
      }
      const schemaPath = path.join(__dirname, '..', 'server', 'src', 'db', 'schema.pg.sql');
      await client.query(fs.readFileSync(schemaPath, 'utf8'));
      targetTables = await listTables();
      console.log('Schéma GSM créé sur la base cible.');
    }
    const tables = dump.order.filter((t) => targetTables.has(t));
    const skipped = dump.order.filter((t) => !targetTables.has(t));
    if (skipped.length) console.log(`Tables absentes de la cible (ignorées) : ${skipped.join(', ')}`);

    const studentsNow = (await client.query('SELECT COUNT(*)::int AS c FROM students')).rows[0].c;
    const paymentsNow = (await client.query('SELECT COUNT(*)::int AS c FROM payments')).rows[0].c;
    console.log(`Base cible actuelle : ${studentsNow} élève(s), ${paymentsNow} paiement(s).`);

    if (!confirm) {
      console.log('\nAucune modification. Ajouter --confirm-overwrite pour remplacer la base cible.');
      return;
    }

    await client.query('BEGIN');
    const allTargets = [...targetTables].map((t) => `"${t}"`).join(', ');
    await client.query(`TRUNCATE ${allTargets} RESTART IDENTITY CASCADE`);

    for (const t of tables) {
      const rows = dump.tables[t] || [];
      if (!rows.length) continue;
      const { rows: colRows } = await client.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [t]
      );
      const targetCols = new Set(colRows.map((r) => r.column_name));
      const cols = Object.keys(rows[0]).filter((c) => targetCols.has(c));
      const colSql = cols.map((c) => `"${c}"`).join(', ');
      const batch = 200;
      for (let i = 0; i < rows.length; i += batch) {
        const chunk = rows.slice(i, i + batch);
        const values = [];
        const tuples = chunk.map((row) => {
          const ph = cols.map((c) => {
            values.push(row[c]);
            return `$${values.length}`;
          });
          return `(${ph.join(', ')})`;
        });
        await client.query(
          `INSERT INTO "${t}" (${colSql}) OVERRIDING SYSTEM VALUE VALUES ${tuples.join(', ')}`,
          values
        );
      }
      console.log(`  ${t}: ${rows.length} ligne(s) restaurée(s)`);
    }

    const { rows: seqCols } = await client.query(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND (is_identity = 'YES' OR column_default LIKE 'nextval%')`
    );
    for (const { table_name: t, column_name: c } of seqCols) {
      await client.query(
        `SELECT setval(pg_get_serial_sequence($1, $2), COALESCE(MAX("${c}"), 1), MAX("${c}") IS NOT NULL) FROM "${t}"`,
        [`public."${t}"`, c]
      );
    }
    await client.query('COMMIT');
    console.log('\nRestauration terminée. Redémarrer le service web.');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error('Échec :', e.message);
  process.exit(1);
});
