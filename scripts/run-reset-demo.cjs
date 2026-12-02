#!/usr/bin/env node
/**
 * Lance reset-demo-data.cjs avec le Node d'Electron (better-sqlite3 compatible)
 * et la base userData GSM.
 *
 * Usage:
 *   npm run reset:demo
 *   npm run reset:demo -- --force   (autorise même si NODE_ENV=production)
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const script = path.join(root, 'scripts', 'reset-demo-data.cjs');
const electronExe = require('electron');
const { getGsmPrimaryDbPath } = require(path.join(root, 'main-process', 'paths.cjs'));

const force = process.argv.includes('--force');
if (process.env.NODE_ENV === 'production' && !force) {
  console.error('\n⚠️  REFUS : NODE_ENV=production');
  console.error('Ce script supprime toutes les données métier (élèves, profs, paiements).');
  console.error('Relancez avec : npm run reset:demo -- --force\n');
  process.exit(1);
}
if (process.env.GSM_ALLOW_DEMO_SEED !== '1') {
  console.error('\n⚠️  REFUS : seed démo bloqué après préparation du centre.');
  console.error('Pour un jeu de test volontaire uniquement : GSM_ALLOW_DEMO_SEED=1 npm run reset:demo\n');
  process.exit(1);
}

const dbPath = getGsmPrimaryDbPath();
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const env = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1',
  GSM_DB_PATH: dbPath,
  GSM_USER_DATA: path.dirname(dbPath),
};

console.log('\n🔄 Reset démo GSM — base :', dbPath);
console.log('⚠️  Suppression des données métier puis recréation du jeu de démo.\n');

const child = spawn(electronExe, [script, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env,
});

child.on('exit', (code) => process.exit(code === null ? 1 : code));
