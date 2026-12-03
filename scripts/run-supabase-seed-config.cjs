const { spawn } = require('child_process');
const path = require('path');
const electronExe = require('electron');
const root = path.join(__dirname, '..');
const child = spawn(
  electronExe,
  [path.join(root, 'scripts', 'supabase', 'seed-config-from-sqlite.cjs'), ...process.argv.slice(2)],
  { cwd: root, stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
);
child.on('exit', (code) => process.exit(code === null ? 0 : code));
