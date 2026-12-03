#!/usr/bin/env node
/**
 * Exporte la config centre (profs, affectations, niveaux, matières, tarifs, settings)
 * depuis la SQLite locale vers un JSON prêt pour import Supabase.
 * N’exporte PAS : élèves, inscriptions, paiements, reçus, charges (essais), activity_logs.
 *
 *   node scripts/supabase/seed-config-from-sqlite.cjs
 *   node scripts/supabase/seed-config-from-sqlite.cjs --apply   # nécessite SUPABASE_DB_URL (postgres)
 *
 * Aucun mot de passe ni clé service_role dans ce fichier.
 */
const fs = require('fs');
const path = require('path');

const TABLES = [
  'levels',
  'subjects',
  'level_subjects',
  'teachers',
  'teacher_subjects',
  'pricing_packs',
  'pricing_pack_levels',
  'pricing_pack_subjects',
  'teacher_remuneration_history',
  'settings',
];

const FORBIDDEN = [
  'students',
  'subscriptions',
  'subscription_subjects',
  'payments',
  'receipts',
  'charges',
  'activity_logs',
  'teacher_payments',
  'payment_call_logs',
];

function sqlitePath() {
  return (
    process.env.GSM_DB_PATH ||
    path.join(process.env.HOME || '', 'Library/Application Support/gsm-school-desktop/gsm.sqlite')
  );
}

async function main() {
  const Database = require('better-sqlite3');
  const src = sqlitePath();
  const db = new Database(src, { readonly: true, fileMustExist: true });

  for (const t of FORBIDDEN) {
    try {
      const c = db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
      if (Number(c) > 0 && t !== 'charges' && t !== 'activity_logs') {
        console.error(`Refus : ${t} contient ${c} ligne(s). Démarrage à zéro requis.`);
        process.exit(2);
      }
      if ((t === 'charges' || t === 'activity_logs') && Number(c) > 0) {
        console.log(`Note : ${t} a ${c} ligne(s) en local — non exporté.`);
      }
    } catch {
      /* table absente */
    }
  }

  const dump = {
    format: 'gsm-supabase-config-seed',
    version: 1,
    exported_at: new Date().toISOString(),
    source: src,
    tables: {},
  };

  for (const t of TABLES) {
    const rows = db.prepare(`SELECT * FROM ${t}`).all();
    dump.tables[t] = rows;
    console.log(`  ${t}: ${rows.length}`);
  }
  db.close();

  const outDir = path.join(__dirname, '..', '..', 'backups');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `supabase-config-seed-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(out, JSON.stringify(dump, null, 2));
  console.log('Écrit :', out);
  console.log('Élèves/paiements/charges : 0 dans ce fichier.');

  if (!process.argv.includes('--apply')) return;

  const url = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
  if (!url) {
    console.error('SUPABASE_DB_URL requis pour --apply');
    process.exit(2);
  }
  const { Client } = require('pg');
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const t of TABLES) {
      const rows = dump.tables[t];
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      for (const row of rows) {
        const vals = cols.map((c) => row[c]);
        const ph = cols.map((_, i) => `$${i + 1}`).join(',');
        const colSql = cols.map((c) => `"${c}"`).join(',');
        await client.query(
          `INSERT INTO public.${t} (${colSql}) OVERRIDING SYSTEM VALUE VALUES (${ph})
           ON CONFLICT DO NOTHING`,
          vals
        );
      }
      console.log(`importé ${t}: ${rows.length}`);
    }
    // recalage séquences
    const seqs = await client.query(`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema='public' AND (is_identity='YES' OR column_default LIKE 'nextval%')
    `);
    for (const r of seqs.rows) {
      await client.query(
        `SELECT setval(pg_get_serial_sequence($1,$2), COALESCE((SELECT MAX("${r.column_name}") FROM "${r.table_name}"),1), true)`,
        [`public.${r.table_name}`, r.column_name]
      );
    }
    await client.query('COMMIT');
    console.log('Import Supabase terminé (config seule).');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
