#!/usr/bin/env node
/**
 * Lance seed-teachers-demo.cjs avec Electron Node + base userData.
 * Usage: npm run seed:teachers
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const script = path.join(root, 'scripts', 'seed-teachers-demo.cjs');
const electronExe = require('electron');
const { getGsmPrimaryDbPath } = require(path.join(root, 'main-process', 'paths.cjs'));

const dbPath = getGsmPrimaryDbPath();
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

console.log('\n👨‍🏫 Complément professeurs GSM — base :', dbPath);
console.log('ℹ️  Élèves, inscriptions et paiements conservés.\n');

const child = spawn(
  electronExe,
  [script],
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      GSM_DB_PATH: dbPath,
      GSM_USER_DATA: path.dirname(dbPath),
    },
  }
);

child.on('exit', (code) => process.exit(code === null ? 1 : code));
