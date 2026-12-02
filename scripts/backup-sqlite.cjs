/**
 * Copie la SQLite live vers backups/ sans la modifier.
 */
const fs = require('fs');
const path = require('path');

const src =
  process.env.GSM_DB_PATH ||
  path.join(process.env.HOME || '', 'Library/Application Support/gsm-school-desktop/gsm.sqlite');
if (!fs.existsSync(src)) {
  console.error('SQLite introuvable :', src);
  process.exit(2);
}

const dir = path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dest = path.join(dir, `gsm-pre-postgres-${stamp}.sqlite`);
fs.copyFileSync(src, dest);
for (const ext of ['-wal', '-shm']) {
  if (fs.existsSync(src + ext)) fs.copyFileSync(src + ext, dest + ext);
}
const stat = fs.statSync(dest);
console.log('Sauvegarde créée :', dest);
console.log('Taille :', stat.size, 'octets');
console.log('SQLite live inchangée :', src);
