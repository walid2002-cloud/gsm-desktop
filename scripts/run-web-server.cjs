/**
 * Lance GSM en mode web (navigateur), un seul port : API + interface.
 * Même Node qu’Electron pour better-sqlite3, même fichier sqlite.
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const serverEntry = path.join(root, 'server', 'src', 'index.js');
const distIndex = path.join(root, 'client', 'dist', 'index.html');
const electronExe = require('electron');
const { getGsmPrimaryDbPath, getLegacyDbPath } = require(path.join(root, 'main-process', 'paths.cjs'));

if (!fs.existsSync(distIndex)) {
  console.error('[gsm web] client/dist introuvable. Lancez d’abord : npm run build:client');
  process.exit(1);
}

const dbPath = getGsmPrimaryDbPath();
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
if (!fs.existsSync(dbPath) && fs.existsSync(getLegacyDbPath())) {
  try {
    fs.copyFileSync(getLegacyDbPath(), dbPath);
    console.log('[gsm web] Base migrée depuis legacy vers', dbPath);
  } catch (e) {
    console.warn('[gsm web] Migration legacy ignorée :', e.message);
  }
}

const env = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1',
  GSM_WEB: '1',
  GSM_SERVE_CLIENT: '1',
  GSM_DB_PATH: dbPath,
  GSM_USER_DATA: path.dirname(dbPath),
  NODE_ENV: process.env.NODE_ENV || 'production',
};

const child = spawn(electronExe, [serverEntry], {
  cwd: root,
  stdio: 'inherit',
  env,
});

child.on('exit', (code, signal) => {
  if (signal) process.exit(1);
  process.exit(code === null ? 0 : code);
});
