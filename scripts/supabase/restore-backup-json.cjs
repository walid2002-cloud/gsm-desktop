#!/usr/bin/env node
/**
 * Restaure un export gsm_export_backup (JSON) dans une base Postgres Supabase de TEST.
 *   SUPABASE_DB_URL='…' node scripts/supabase/restore-backup-json.cjs backup.json --confirm-overwrite
 */
const fs = require('fs');
const { Client } = require('pg');

async function main() {
  const file = process.argv[2];
  const confirm = process.argv.includes('--confirm-overwrite');
  const url = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
  if (!file) {
    console.error('Usage : node scripts/supabase/restore-backup-json.cjs <fichier.json> [--confirm-overwrite]');
    console.error('Pour écrire : SUPABASE_DB_URL=… (projet TEST) + --confirm-overwrite');
    process.exit(2);
  }
  const dump = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (dump.format !== 'gsm-supabase-json-backup' || !dump.tables) {
    throw new Error('Fichier non reconnu (format gsm-supabase-json-backup attendu).');
  }
  console.log('Export du', dump.exported_at);
  const order = [
    'profiles', 'levels', 'subjects', 'level_subjects', 'teachers', 'teacher_subjects',
    'pricing_packs', 'pricing_pack_levels', 'pricing_pack_subjects', 'settings',
    'students', 'subscriptions', 'subscription_subjects', 'payments', 'receipts',
    'teacher_payments', 'teacher_remuneration_history', 'charges', 'payment_call_logs',
    'student_subject_history', 'student_status_history', 'monthly_closures',
    'monthly_closure_events', 'activity_logs', 'retargeting_contacts',
  ];
  for (const t of order) {
    const n = (dump.tables[t] || []).length;
    if (n) console.log(`  ${t}: ${n}`);
  }
  if (!confirm) {
    console.log('Aperçu seulement. Ajouter --confirm-overwrite + SUPABASE_DB_URL (TEST) pour écrire.');
    return;
  }
  if (!url) {
    console.error('SUPABASE_DB_URL requis pour --confirm-overwrite');
    process.exit(2);
  }
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('BEGIN');
    const tables = order.filter((t) => dump.tables[t]);
    if (tables.length) {
      await client.query(`TRUNCATE ${tables.map((t) => `public."${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
    }
    for (const t of tables) {
      const rows = dump.tables[t] || [];
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      for (const row of rows) {
        const vals = cols.map((c) => row[c]);
        const ph = cols.map((_, i) => `$${i + 1}`).join(',');
        await client.query(
          `INSERT INTO public."${t}" (${cols.map((c) => `"${c}"`).join(',')}) OVERRIDING SYSTEM VALUE VALUES (${ph})`,
          vals
        );
      }
      console.log('restauré', t, rows.length);
    }
    await client.query('COMMIT');
    console.log('OK');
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
