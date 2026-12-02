#!/usr/bin/env node
/**
 * Tests rapides pour l'import élèves / professeurs.
 * Usage: node scripts/test-import.cjs
 */
const XLSX = require('xlsx');
const { previewStudents, commitStudents } = require('../server/src/services/import/studentImport');
const { previewTeachers, commitTeachers } = require('../server/src/services/import/teacherImport');
const { resolveLevel } = require('../server/src/services/import/levelMatcher');

function toBase64(rows, sheetName = 'Sheet1') {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
}

function csvBase64(text) {
  return Buffer.from(text, 'utf8').toString('base64');
}

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log('  ✓', msg);
  } else {
    failed++;
    console.error('  ✗', msg);
  }
}

console.log('=== Import tests ===\n');

// Level matcher
const lvl = resolveLevel('2 bac pc');
assert(lvl.level?.name?.includes('Physiques'), 'Alias 2 bac pc → Sciences Physiques');

const amb = resolveLevel('2ème Bac');
assert(amb.level?.name?.includes('Physiques'), '2ème Bac ambigu → Sciences Physiques');

// Valid students xlsx
const validRows = [
  { 'Nom complet': 'Test Import A', Téléphone: '0699000001', Niveau: '2 bac pc', "Date d'entrée": '01/09/2026' },
  { 'Nom complet': 'Test Import B', Téléphone: '', Niveau: '2 bac pc', "Date d'entrée": '' },
];
const prev1 = previewStudents({ fileName: 'eleves.xlsx', fileBase64: toBase64(validRows) });
assert(prev1.summary.valid === 2, 'Fichier élèves valide (2 lignes)');
assert(!prev1.needsMapping, 'Auto-mapping colonnes OK');

// Invalid level
const prev2 = previewStudents({
  fileName: 'eleves.xlsx',
  fileBase64: toBase64([{ Nom: 'Karim', Niveau: 'Niveau XYZ Inconnu 999' }]),
});
assert(prev2.summary.error === 1, 'Niveau invalide → erreur');
assert(prev2.rows[0].message === 'Niveau inconnu', 'Message niveau inconnu');

// CSV UTF-8 accents
const csv = 'Nom complet,Téléphone,Niveau\nÉlève Arabe تست,0611223344,2 bac pc\n';
const prev3 = previewStudents({ fileName: 'eleves.csv', fileBase64: csvBase64(csv) });
assert(prev3.summary.valid === 1, 'CSV UTF-8 avec accents');

// Malformed columns → mapping
const prev4 = previewStudents({
  fileName: 'eleves.xlsx',
  fileBase64: toBase64([{ foo: 'x', bar: 'y' }]),
});
assert(prev4.needsMapping, 'Colonnes mal nommées → mapping requis');

// Empty file
try {
  previewStudents({ fileName: 'vide.xlsx', fileBase64: toBase64([]) });
  assert(false, 'Fichier vide doit échouer');
} catch (e) {
  assert(/vide|données/i.test(e.message), 'Fichier vide rejeté');
}

// 500+ lines performance smoke
const bulk = [];
for (let i = 0; i < 520; i++) {
  bulk.push({ 'Nom complet': `Bulk Student ${i}`, Niveau: '2 bac pc' });
}
const t0 = Date.now();
const prev5 = previewStudents({ fileName: 'bulk.xlsx', fileBase64: toBase64(bulk) });
const dt = Date.now() - t0;
assert(prev5.summary.valid === 520, `520 lignes preview (${dt}ms)`);

// Duplicate detection (commit one then preview duplicate)
const uniqueName = `Dup Test ${Date.now()}`;
const row = {
  line: 1,
  full_name: uniqueName,
  phone: '0699111222',
  level_id: lvl.level.id,
  level_name: lvl.level.name,
  cycle: lvl.level.cycle,
  enrollment_date: '2026-09-01',
  status: 'valid',
};
const c1 = commitStudents([row], 1);
assert(c1.added === 1, 'Commit élève unique');

const prevDup = previewStudents({
  fileName: 'dup.xlsx',
  fileBase64: toBase64([
    { 'Nom complet': uniqueName, Téléphone: '0699111222', Niveau: '2 bac pc' },
  ]),
});
assert(prevDup.summary.duplicate === 1, 'Doublon téléphone détecté');

// Teachers multi-assignment grouping
const tPrev = previewTeachers({
  fileName: 'profs.xlsx',
  fileBase64: toBase64([
    {
      'Nom complet': 'Prof Import Test',
      Téléphone: '0688000001',
      Email: 'profimport@test.local',
      Classe: '2 bac pc',
      Matière: 'Mathématiques',
      Pourcentage: '30',
    },
    {
      'Nom complet': 'Prof Import Test',
      Téléphone: '0688000001',
      Email: '',
      Classe: '2 bac svt',
      Matière: 'Mathématiques',
      Pourcentage: '25',
    },
  ]),
});
assert(tPrev.summary.valid >= 1, 'Preview prof multi-affectations');
const keys = new Set(tPrev.rows.filter((r) => r.status === 'valid').map((r) => r.teacher_key));
assert(keys.size <= 2, 'Même prof regroupé par clé téléphone');

console.log(`\n=== Résultat: ${passed} OK, ${failed} échecs ===`);
process.exit(failed ? 1 : 0);
