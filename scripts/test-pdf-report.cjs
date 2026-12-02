/**
 * Test réel du pipeline PDF (à lancer avec Electron, API démarrée).
 *
 *   GSM_API_PORT=6839 npx electron scripts/test-pdf-report.cjs
 *
 * Vérifie : fichier créé, taille > 0, générations successives, aucune fenêtre résiduelle.
 */
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const root = path.join(__dirname, '..');
const reportPdf = require(path.join(root, 'main-process', 'reportPdf.cjs'));

const failures = [];

function check(label, condition, detail = '') {
  const status = condition ? 'OK  ' : 'FAIL';
  console.log(`[${status}] ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(label);
}

function makeToken() {
  const jwt = require(path.join(root, 'node_modules', 'jsonwebtoken'));
  const config = require(path.join(root, 'server', 'src', 'config.js'));
  const { db } = require(path.join(root, 'server', 'src', 'db', 'database.js'));
  const user = db.prepare(`SELECT id, role, name, username FROM users WHERE role = 'ADMIN' LIMIT 1`).get();
  if (!user) throw new Error('Aucun utilisateur ADMIN en base');
  const levels = db
    .prepare(
      `SELECT l.id, l.name FROM levels l
       JOIN subscriptions s ON s.level_id = l.id AND s.status = 'active'
       GROUP BY l.id ORDER BY COUNT(*) DESC LIMIT 2`
    )
    .all();
  return { token: jwt.sign(user, config.jwtSecret, { expiresIn: '1h' }), levels };
}

async function run() {
  const created = [];
  const { token, levels } = makeToken();
  check('Niveaux avec élèves trouvés', levels.length > 0, `${levels.length}`);
  if (!levels.length) return created;

  const month = new Date().toISOString().slice(0, 7);

  for (let i = 0; i < 5; i += 1) {
    const level = levels[i % levels.length];
    const started = Date.now();
    const result = await reportPdf.generateReportPdf({
      apiPath: `/pdf-reports/class?level_id=${level.id}&month=${month}&mode=month`,
      token,
    });
    const elapsed = Date.now() - started;

    check(`Génération #${i + 1} (${level.name})`, result.success === true, result.error || `${elapsed} ms`);
    if (!result.success) continue;

    created.push(result.path);
    const stat = fs.existsSync(result.path) ? fs.statSync(result.path) : null;
    check(`  fichier présent #${i + 1}`, Boolean(stat), path.basename(result.path));
    check(`  taille > 0 #${i + 1}`, Boolean(stat && stat.size > 0), stat ? `${stat.size} octets` : '');
    const header = stat ? fs.readFileSync(result.path).subarray(0, 5).toString('latin1') : '';
    check(`  PDF valide #${i + 1}`, header === '%PDF-', header);
    check(`  rapide (< 15s) #${i + 1}`, elapsed < 15000, `${elapsed} ms`);
  }

  const uniqueNames = new Set(created.map((p) => path.basename(p)));
  check('Aucun écrasement de fichier', uniqueNames.size === created.length, `${uniqueNames.size}/${created.length}`);

  const bad = await reportPdf.generateReportPdf({ apiPath: '/pdf-reports/class?level_id=999999', token });
  check('Erreur gérée (retourne success:false)', bad.success === false && Boolean(bad.error), bad.error || '');

  return created;
}

app.disableHardwareAcceleration();
// Les fenêtres PDF sont détruites après usage : empêche Electron de quitter entre deux tests.
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  let created = [];
  try {
    created = await run();
  } catch (e) {
    console.error('[FAIL] Exception:', e);
    failures.push('exception');
  }

  const leftover = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
  check('Aucune fenêtre résiduelle', leftover.length === 0, `${leftover.length} fenêtre(s)`);

  for (const p of created) {
    try {
      fs.unlinkSync(p);
    } catch {
      /* déjà supprimé */
    }
  }
  console.log(`\n${created.length} PDF de test supprimés du dossier Téléchargements.`);
  console.log(failures.length === 0 ? '\nTOUS LES TESTS PASSENT' : `\n${failures.length} ÉCHEC(S): ${failures.join(', ')}`);

  app.exit(failures.length === 0 ? 0 : 1);
});
