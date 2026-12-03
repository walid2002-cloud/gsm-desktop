#!/usr/bin/env node
/**
 * Retire de PostgreSQL l’élève créé par scripts/smoke-online.cjs (et ses inscriptions,
 * paiements, reçus, historiques). L’application interdit la suppression définitive :
 * ce script sert uniquement à remettre la base à zéro élève après les tests de mise en ligne.
 *
 *   DATABASE_URL='postgres://…' node scripts/purge-smoke-student.cjs            (aperçu)
 *   DATABASE_URL='postgres://…' node scripts/purge-smoke-student.cjs --confirm  (suppression)
 */
const { Client } = require('pg');

const TEST_NAME = process.env.GSM_SMOKE_STUDENT || 'ZZ Test En Ligne GSM';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL requis.');
  const confirm = process.argv.includes('--confirm');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows: students } = await client.query('SELECT id FROM students WHERE full_name = $1', [TEST_NAME]);
    const ids = students.map((r) => r.id);
    console.log(`Élève(s) « ${TEST_NAME} » : ${ids.length}`);
    if (!ids.length) return;
    const subs = (await client.query('SELECT id FROM subscriptions WHERE student_id = ANY($1)', [ids])).rows.map(
      (r) => r.id
    );
    const pays = (await client.query('SELECT id FROM payments WHERE student_id = ANY($1)', [ids])).rows.map((r) => r.id);
    console.log(`  inscriptions : ${subs.length}, paiements : ${pays.length}`);
    if (!confirm) {
      console.log('Aperçu seulement. Ajouter --confirm pour supprimer.');
      return;
    }
    await client.query('BEGIN');
    await client.query('DELETE FROM receipts WHERE payment_id = ANY($1)', [pays]);
    await client.query('DELETE FROM payment_call_logs WHERE student_id = ANY($1) OR subscription_id = ANY($2)', [
      ids,
      subs,
    ]);
    await client.query('DELETE FROM payments WHERE id = ANY($1)', [pays]);
    await client.query('DELETE FROM subscription_subjects WHERE subscription_id = ANY($1)', [subs]);
    await client.query('DELETE FROM subscriptions WHERE id = ANY($1)', [subs]);
    for (const t of ['retargeting_contacts', 'student_status_history', 'student_subject_history']) {
      await client.query(`DELETE FROM ${t} WHERE student_id = ANY($1)`, [ids]);
    }
    await client.query('DELETE FROM students WHERE id = ANY($1)', [ids]);
    await client.query('COMMIT');
    const left = await client.query(
      'SELECT (SELECT COUNT(*) FROM students)::int AS students, (SELECT COUNT(*) FROM payments)::int AS payments'
    );
    console.log('Supprimé. Base :', JSON.stringify(left.rows[0]));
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
