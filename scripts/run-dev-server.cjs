/**
 * Démarre l’API Express avec le **même Node qu’Electron** (ELECTRON_RUN_AS_NODE=1),
 * pour que `better-sqlite3` (compilé via electron-rebuild) soit compatible avec `dev:server`.
 * Utilise la **même base** que l’app packagée : `userData/gsm.sqlite` (voir main-process/paths.cjs).
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const serverEntry = path.join(root, 'server', 'src', 'index.js');
const electronExe = require('electron');
const { getGsmPrimaryDbPath, getLegacyDbPath } = require(path.join(root, 'main-process', 'paths.cjs'));

const dbPath = getGsmPrimaryDbPath();
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
if (!fs.existsSync(dbPath) && fs.existsSync(getLegacyDbPath())) {
  try {
    fs.copyFileSync(getLegacyDbPath(), dbPath);
    console.log('[gsm dev:server] Base migrée depuis legacy vers', dbPath);
  } catch (e) {
    console.warn('[gsm dev:server] Migration legacy ignorée :', e.message);
  }
}

const web = process.env.GSM_WEB === '1' || process.argv.includes('--web');

const env = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1',
  GSM_DB_PATH: dbPath,
  GSM_USER_DATA: path.dirname(dbPath),
  ...(web
    ? {
        GSM_WEB: '1',
        GSM_BIND: process.env.GSM_BIND || '0.0.0.0',
      }
    : {}),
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
