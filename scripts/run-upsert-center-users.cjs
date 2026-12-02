const { spawn } = require('child_process');
const path = require('path');
const electronExe = require('electron');
const { getGsmPrimaryDbPath } = require('../main-process/paths.cjs');
const root = path.join(__dirname, '..');

const child = spawn(electronExe, [path.join(root, 'scripts', 'upsert-center-users.cjs')], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    GSM_DB_PATH: process.env.GSM_DB_PATH || getGsmPrimaryDbPath(),
  },
});
child.on('exit', (code) => process.exit(code === null ? 0 : code));
