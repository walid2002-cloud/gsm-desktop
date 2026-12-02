#!/usr/bin/env node
/**
 * Migre les élèves « Filière à préciser » vers de vraies filières lycée.
 * Usage: npm run migrate:filiere
 */
const { db } = require('../server/src/db/database');
const {
  migrateFilierePlaceholderStudents,
  countActiveStudentsOnPlaceholder,
} = require('../server/src/services/filiereMigration');
const { getStudentsOverview } = require('../server/src/services/studentsOverview');

function main() {
  console.log('=== Migration filières GSM ===\n');
  console.log(`Base : ${process.env.GSM_DB_PATH || '(défaut)'}\n`);

  const before = countActiveStudentsOnPlaceholder(db);
  console.log(`Élèves actifs sur « Filière à préciser » : ${before}`);

  if (before === 0) {
    const { migrateFilierePlaceholderStudents: migrate } = require('../server/src/services/filiereMigration');
    migrate(db);
    console.log('\n✅ Aucun élève à migrer — niveaux temporaires désactivés.\n');
  } else {
    const stats = migrateFilierePlaceholderStudents(db);
    console.log('\n✅ Migration terminée\n');
    console.log(`Élèves migrés           : ${stats.migrated_students}`);
    console.log(`Inscriptions mises à jour : ${stats.updated_subscriptions}`);
    if (Object.keys(stats.by_target).length) {
      console.log('\nRépartition :');
      Object.entries(stats.by_target)
        .sort((a, b) => a[0].localeCompare(b[0], 'fr'))
        .forEach(([name, count]) => console.log(`  • ${name} : ${count}`));
    }
    if (stats.errors.length) {
      console.log('\n⚠️  Erreurs :');
      stats.errors.forEach((e) => console.log(`  • ${e}`));
    }
  }

  const after = countActiveStudentsOnPlaceholder(db);
  const lycee = getStudentsOverview(db).cycles.find((c) => c.id === 'lycee');
  const lyceeTotal = lycee?.student_count ?? 0;
  const lyceeLevelNames = (lycee?.levels || []).map((l) => l.name);
  const hasPlaceholderInUi = lyceeLevelNames.some((n) => n.includes('Filière à préciser'));

  console.log('\n── Vérification ──');
  console.log(`${after === 0 ? '✓' : '✗'} Élèves actifs sur filière temporaire : ${after}`);
  console.log(`${!hasPlaceholderInUi ? '✓' : '✗'} Niveaux lycée sans « Filière à préciser » : ${lyceeLevelNames.length} classes`);
  console.log(`✓ Total élèves Lycée : ${lyceeTotal}`);

  if (after > 0 || hasPlaceholderInUi) {
    console.log('\n⚠️  Migration incomplète.');
    process.exit(1);
  }
  console.log('\n🎉 Filières nettoyées.\n');
}

main();
