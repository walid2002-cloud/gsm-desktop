/**
 * Vérifie que les fusions Primaire / 2Bac SE sont idempotentes
 * et ne créent pas de doublons.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsm-merge-'));
process.env.GSM_DB_PATH = path.join(tmpDir, 'gsm.sqlite');
process.env.GSM_DEFAULT_ADMIN_PASSWORD = 'AdminTest2026!';
process.env.GSM_DEFAULT_SECRETARY_PASSWORD = 'SecretaireTest2026!';

const { db } = require('../db/database');
const { applyLevelMerges, applyBac1Merge, PRIMAIRE_TARGET, BAC2_EXPERIMENTAL_TARGET, BAC1_TARGET } = require('../db/levelMerge');

const primaire = db.prepare(`SELECT id, name, is_active FROM levels WHERE cycle = 'primaire' AND name = ?`).get(PRIMAIRE_TARGET);
assert.ok(primaire, 'classe Primaire unique absente');
assert.strictEqual(primaire.is_active, 1);

const oldYears = db
  .prepare(
    `SELECT COUNT(*) AS c FROM levels WHERE cycle = 'primaire' AND is_active = 1 AND name != ?`
  )
  .get(PRIMAIRE_TARGET).c;
assert.strictEqual(oldYears, 0, 'des années de primaire sont encore actives');

const bac2 = db
  .prepare(`SELECT id, name, is_active FROM levels WHERE cycle = 'lycee' AND name = ?`)
  .get(BAC2_EXPERIMENTAL_TARGET);
assert.ok(bac2, '2ème Bac Sciences Expérimentales absente');

const leftover = db
  .prepare(
    `SELECT COUNT(*) AS c FROM levels
     WHERE cycle = 'lycee' AND is_active = 1
       AND name IN ('2ème Bac Sciences Physiques', '2ème Bac Sciences de la Vie et de la Terre')`
  )
  .get().c;
assert.strictEqual(leftover, 0, 'PC/SVT encore actives');

const bac1 = db.prepare(`SELECT id, name, is_active FROM levels WHERE cycle = 'lycee' AND name = ?`).get(BAC1_TARGET);
assert.ok(bac1, 'classe 1ère Bac unique absente');
assert.strictEqual(bac1.is_active, 1);
const leftoverBac1 = db
  .prepare(
    `SELECT COUNT(*) AS c FROM levels
     WHERE cycle = 'lycee' AND is_active = 1
       AND name IN ('1ère Bac Sciences Mathématiques', '1ère Bac Sciences Économiques', '1ère Bac Sciences Expérimentales')`
  )
  .get().c;
assert.strictEqual(leftoverBac1, 0, 'filières 1ère Bac encore actives');

const second = applyLevelMerges(db);
assert.strictEqual(second, null, 'la fusion ne doit plus se rejouer');
assert.strictEqual(applyBac1Merge(db), null, 'la fusion 1ère Bac ne doit plus se rejouer');

console.log('levelMerge: all tests passed');
fs.rmSync(tmpDir, { recursive: true, force: true });
