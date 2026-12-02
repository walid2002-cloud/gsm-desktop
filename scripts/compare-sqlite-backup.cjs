/**
 * Compare la SQLite live et une sauvegarde, sans rien écrire.
 * Ne touche pas PostgreSQL.
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const TABLES = [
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

function livePath() {
  return (
    process.env.GSM_DB_PATH ||
    path.join(process.env.HOME || '', 'Library/Application Support/gsm-school-desktop/gsm.sqlite')
  );
}

function latestBackup() {
  if (process.env.GSM_BACKUP_PATH) return process.env.GSM_BACKUP_PATH;
  const dir = path.join(__dirname, '..', 'backups');
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sqlite'))
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return files[0] ? path.join(dir, files[0].f) : null;
}

function counts(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  const out = {};
  for (const t of TABLES) {
    try {
      out[t] = db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
    } catch {
      out[t] = null;
    }
  }
  db.close();
  return out;
}

const live = livePath();
const backup = latestBackup();
if (!fs.existsSync(live)) {
  console.error('SQLite live introuvable :', live);
  process.exit(2);
}
console.log('Live   :', live);
const liveCounts = counts(live);
console.log('Comptes live :', liveCounts);

if (!backup) {
  console.log('Aucune sauvegarde dans backups/ — comparaison après import PostgreSQL impossible ici.');
  process.exit(0);
}
console.log('Backup :', backup);
const backupCounts = counts(backup);
console.log('Comptes backup :', backupCounts);
let ok = true;
for (const t of TABLES) {
  if (liveCounts[t] !== backupCounts[t]) {
    ok = false;
    console.log(`  écart ${t}: live ${liveCounts[t]} ≠ backup ${backupCounts[t]}`);
  }
}
console.log(ok ? 'Contrôle live = backup : OK' : 'Contrôle live = backup : ÉCART');
process.exit(ok ? 0 : 1);
