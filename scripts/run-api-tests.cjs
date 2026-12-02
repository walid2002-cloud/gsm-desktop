/**
 * Lance les tests API/SQLite avec le runtime Node d'Electron
 * (better-sqlite3 est compilé via electron-rebuild).
 *
 *   npm run test:api
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const electronExe = require('electron');

const suites = [
  path.join(root, 'server', 'src', 'services', 'alertService.test.js'),
  ...fs
    .readdirSync(path.join(root, 'server', 'src', 'tests'))
    .filter((f) => f.endsWith('.test.js'))
    .sort()
    .map((f) => path.join(root, 'server', 'src', 'tests', f)),
];

const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
delete env.GSM_DB_PATH;
delete env.GSM_USER_DATA;

let failures = 0;

function runSuite(index) {
  if (index >= suites.length) {
    console.log(failures ? `\n${failures} suite(s) en échec.` : '\nToutes les suites sont vertes.');
    process.exit(failures ? 1 : 0);
  }
  const file = suites[index];
  console.log(`\n── ${path.relative(root, file)}`);
  const child = spawn(electronExe, [file], { cwd: root, stdio: 'inherit', env });
  child.on('exit', (code) => {
    if (code !== 0) failures += 1;
    runSuite(index + 1);
  });
}

runSuite(0);
