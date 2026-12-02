/**
 * Génération PDF des rapports GSM.
 *
 * Pipeline : HTML statique (API) -> BrowserWindow technique cachée -> printToPDF -> Téléchargements.
 * Le HTML est autonome (aucun React, aucun appel API depuis la fenêtre PDF).
 */
const path = require('path');
const fs = require('fs');
const { BrowserWindow, app, shell } = require('electron');

const DEBUG = process.env.GSM_PDF_DEBUG === '1';

function log(...args) {
  if (DEBUG) console.log('[PDF]', ...args);
}

function sanitizeFileName(name) {
  const safe = String(name || 'GSM_rapport.pdf').replace(/[/\\?%*:|"<>\u0000-\u001f]/g, '_');
  return safe.toLowerCase().endsWith('.pdf') ? safe : `${safe}.pdf`;
}

/** Évite l'écrasement : fichier.pdf -> fichier_2.pdf -> fichier_3.pdf */
function resolveUniquePath(dir, filename) {
  const safe = sanitizeFileName(filename);
  const target = path.join(dir, safe);
  if (!fs.existsSync(target)) return target;

  const ext = path.extname(safe);
  const base = path.basename(safe, ext);
  let n = 2;
  while (fs.existsSync(path.join(dir, `${base}_${n}${ext}`))) n += 1;
  return path.join(dir, `${base}_${n}${ext}`);
}

async function fetchReportHtmlFromApi(apiPath, token) {
  const port = process.env.GSM_API_PORT || 6828;
  const url = `http://127.0.0.1:${port}/api${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!res.ok) {
    let msg = `Impossible de générer le rapport (HTTP ${res.status})`;
    try {
      if ((res.headers.get('content-type') || '').includes('application/json')) {
        const data = await res.json();
        if (data?.error) msg = data.error;
      }
    } catch {
      /* réponse non JSON */
    }
    throw new Error(msg);
  }

  return {
    html: await res.text(),
    filename: decodeURIComponent(res.headers.get('X-GSM-Filename') || 'GSM_rapport.pdf'),
    landscape: res.headers.get('X-GSM-Landscape') === '1',
  };
}

function createPdfWindow() {
  return new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      javascript: false,
    },
  });
}

async function writeTempHtml(html) {
  const tempPath = path.join(
    app.getPath('temp'),
    `gsm-report-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`
  );
  await fs.promises.writeFile(tempPath, html, 'utf8');
  return tempPath;
}

/**
 * Rend le HTML en buffer PDF. `loadFile` se résout après did-finish-load :
 * aucune attente supplémentaire, aucun focus, aucun timeout artificiel.
 */
async function renderHtmlToPdf(html, landscape) {
  let pdfWindow = null;
  let tempPath = null;

  try {
    log('start');
    pdfWindow = createPdfWindow();
    tempPath = await writeTempHtml(html);
    log('html written', tempPath);

    await pdfWindow.loadFile(tempPath);
    log('window loaded');

    const pdfBuffer = await pdfWindow.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      landscape: !!landscape,
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
    });
    log('buffer generated', pdfBuffer.length);

    return pdfBuffer;
  } finally {
    if (pdfWindow && !pdfWindow.isDestroyed()) pdfWindow.destroy();
    if (tempPath) fs.promises.unlink(tempPath).catch(() => {});
    log('window destroyed');
  }
}

/** @returns {Promise<{success: boolean, path?: string, error?: string}>} */
async function generateReportPdf({ apiPath, token, fileName } = {}) {
  try {
    if (!apiPath) return { success: false, error: 'Chemin du rapport manquant.' };

    const report = await fetchReportHtmlFromApi(apiPath, token);
    const pdfBuffer = await renderHtmlToPdf(report.html, report.landscape);

    const outputPath = resolveUniquePath(app.getPath('downloads'), fileName || report.filename);
    await fs.promises.writeFile(outputPath, pdfBuffer);
    log('saved', outputPath);

    return { success: true, path: outputPath };
  } catch (error) {
    console.error('[gsm] generateReportPdf', error);
    return { success: false, error: error.message || 'Erreur génération PDF' };
  }
}

/** Impression : même rendu HTML, dialogue système natif. */
async function printReport({ apiPath, token } = {}) {
  let pdfWindow = null;
  let tempPath = null;

  try {
    if (!apiPath) return { success: false, error: 'Chemin du rapport manquant.' };

    const report = await fetchReportHtmlFromApi(apiPath, token);
    pdfWindow = createPdfWindow();
    tempPath = await writeTempHtml(report.html);
    await pdfWindow.loadFile(tempPath);

    const printed = await new Promise((resolve, reject) => {
      pdfWindow.webContents.print(
        { silent: false, printBackground: true, landscape: !!report.landscape },
        (success, failureReason) => {
          if (success) resolve(true);
          else if (failureReason === 'Print job canceled' || failureReason === 'cancelled') resolve(false);
          else reject(new Error(failureReason || 'Impression impossible'));
        }
      );
    });

    return { success: true, cancelled: !printed };
  } catch (error) {
    console.error('[gsm] printReport', error);
    return { success: false, error: error.message || 'Erreur impression' };
  } finally {
    if (pdfWindow && !pdfWindow.isDestroyed()) pdfWindow.destroy();
    if (tempPath) fs.promises.unlink(tempPath).catch(() => {});
  }
}

function openPath(target) {
  if (target) shell.openPath(target);
}

function revealPath(target) {
  if (target) shell.showItemInFolder(target);
}

module.exports = {
  generateReportPdf,
  printReport,
  renderHtmlToPdf,
  fetchReportHtmlFromApi,
  resolveUniquePath,
  openPath,
  revealPath,
};
