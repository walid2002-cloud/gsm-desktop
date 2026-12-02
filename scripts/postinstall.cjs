/**
 * Compile better-sqlite3 pour Electron en local.
 * Ignoré sur Vercel / CI / hébergement Node distant (PostgreSQL).
 */
if (process.env.VERCEL || process.env.CI || process.env.GSM_SKIP_ELECTRON_REBUILD === '1') {
  process.exit(0);
}

const { spawnSync } = require('child_process');
const r = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['electron-rebuild', '-f', '-w', 'better-sqlite3'],
  { stdio: 'inherit' }
);
process.exit(r.status || 0);
