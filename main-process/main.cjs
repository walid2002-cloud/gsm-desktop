const { app, BrowserWindow, shell, ipcMain, dialog } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const { getElectronUserDataDir, getGsmPrimaryDbPath, getLegacyDbPath } = require('./paths.cjs');
const reportPdf = require('./reportPdf.cjs');

process.on('uncaughtException', (err) => console.error('[gsm] uncaughtException', err));
process.on('unhandledRejection', (reason) => console.error('[gsm] unhandledRejection', reason));

let mainWindow;
let serverProcess;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

const isDev = !app.isPackaged;
const API_PORT = process.env.GSM_API_PORT || 6828;

function getViteDevPort() {
  if (process.env.GSM_VITE_PORT) return Number(process.env.GSM_VITE_PORT);
  try {
    const f = path.join(__dirname, '..', '.gsm-vite-port');
    if (fs.existsSync(f)) {
      const n = Number(fs.readFileSync(f, 'utf8').trim());
      if (Number.isFinite(n) && n > 0) return n;
    }
  } catch {
    /* ignore */
  }
  return 5174;
}

function migrateLegacyDatabaseIfNeeded() {
  const primary = getGsmPrimaryDbPath();
  const legacy = getLegacyDbPath();
  try {
    if (!fs.existsSync(primary) && fs.existsSync(legacy)) {
      fs.mkdirSync(path.dirname(primary), { recursive: true });
      fs.copyFileSync(legacy, primary);
      console.log('[gsm] Base migrée (legacy) :', legacy, '→', primary);
    }
  } catch (e) {
    console.error('[gsm] Échec migration base legacy :', e.message);
  }
}

function getResolvedDbPath() {
  migrateLegacyDatabaseIfNeeded();
  return getGsmPrimaryDbPath();
}

/** Répertoire de travail du sous-processus API : jamais `app.asar` (fichier → spawn ENOTDIR). */
function getServerCwd() {
  if (app.isPackaged) {
    return path.dirname(app.getAppPath());
  }
  return path.join(__dirname, '..');
}

function getServerEntryPath() {
  if (app.isPackaged) {
    return path.join(app.getAppPath(), 'server', 'src', 'index.js');
  }
  return path.join(__dirname, '..', 'server', 'src', 'index.js');
}

function killServerProcess() {
  return new Promise((resolve) => {
    if (!serverProcess || serverProcess.killed) {
      resolve();
      return;
    }
    const done = () => resolve();
    serverProcess.once('exit', done);
    serverProcess.once('close', done);
    serverProcess.kill('SIGTERM');
    setTimeout(done, 1500);
  });
}

function startServer() {
  if (isDev && process.env.GSM_EXTERNAL_API === '1') {
    console.log('[gsm] API externe (dev:server) — pas de second serveur embarqué.');
    return;
  }
  const dbPath = getResolvedDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const serverEntry = getServerEntryPath();
  const userDataDir = getElectronUserDataDir();
  const serverCwd = getServerCwd();
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    GSM_DB_PATH: dbPath,
    GSM_USER_DATA: userDataDir,
    GSM_API_PORT: String(API_PORT),
    NODE_ENV: isDev ? 'development' : 'production',
    GSM_SERVE_CLIENT: isDev ? '' : '1',
  };
  console.log('[gsm] Démarrage API', { serverEntry, cwd: serverCwd, dbPath });
  serverProcess = spawn(process.execPath, [serverEntry], {
    env,
    stdio: isDev ? 'inherit' : 'pipe',
    cwd: serverCwd,
  });
  serverProcess.on('error', (err) => console.error('[gsm] Erreur spawn serveur :', err.message));
  if (!isDev && serverProcess.stderr) {
    serverProcess.stderr.on('data', (chunk) => process.stderr.write(chunk));
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForApiHealth(retries = 50) {
  const url = `http://127.0.0.1:${API_PORT}/api/health`;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      /* pas encore prêt */
    }
    await sleep(200);
  }
  return false;
}

async function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  const winOpts = {
    width: 1280,
    height: 820,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    title: 'GSM',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  };
  if (fs.existsSync(iconPath)) {
    winOpts.icon = iconPath;
  }

  mainWindow = new BrowserWindow(winOpts);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('[gsm] Échec chargement page :', errorCode, errorDescription, validatedURL);
  });

  if (isDev) {
    mainWindow.loadURL(`http://127.0.0.1:${getViteDevPort()}`);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    const ok = await waitForApiHealth();
    if (ok) {
      const url = `http://127.0.0.1:${API_PORT}/`;
      console.log('[gsm] Chargement frontend :', url);
      mainWindow.loadURL(url);
    } else {
      const indexHtml = path.join(__dirname, '..', 'client', 'dist', 'index.html');
      console.error('[gsm] API indisponible, fallback loadFile :', indexHtml);
      mainWindow.loadFile(indexHtml).catch((err) => console.error('[gsm] loadFile', err));
    }
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

ipcMain.handle('gsm:backup-db', async () => {
  const dbPath = getResolvedDbPath();
  if (!fs.existsSync(dbPath)) {
    return { ok: false, error: 'Base introuvable.' };
  }
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Sauvegarder la base GSM',
    defaultPath: `gsm-backup-${new Date().toISOString().slice(0, 10)}.sqlite`,
    filters: [{ name: 'SQLite', extensions: ['sqlite'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  await fs.promises.copyFile(dbPath, filePath);
  return { ok: true, path: filePath };
});

ipcMain.handle('gsm:restore-db', async () => {
  const dbPath = getResolvedDbPath();

  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Annuler', 'Continuer'],
    defaultId: 0,
    cancelId: 0,
    message: 'Attention : cette action va remplacer la base actuelle.',
    detail:
      'Vous allez choisir un fichier de sauvegarde SQLite. Toutes les données actuelles seront remplacées. L’application va redémarrer le service de données.',
  });
  if (response !== 1) return { ok: false, canceled: true };

  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Choisir une sauvegarde SQLite',
    filters: [{ name: 'SQLite', extensions: ['sqlite', 'db'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths || !filePaths[0]) return { ok: false, canceled: true };

  const { response: confirm2 } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Annuler', 'Remplacer la base'],
    defaultId: 0,
    cancelId: 0,
    message: 'Confirmer le remplacement de la base ?',
    detail: `Le fichier suivant sera copié vers :\n${dbPath}`,
  });
  if (confirm2 !== 1) return { ok: false, canceled: true };

  try {
    await killServerProcess();
    await fs.promises.copyFile(filePaths[0], dbPath);
    startServer();
    return { ok: true, path: dbPath };
  } catch (e) {
    console.error(e);
    startServer();
    return { ok: false, error: e.message || 'Échec de la restauration' };
  }
});

ipcMain.handle('gsm:open-user-data', async () => {
  const dir = getElectronUserDataDir();
  await fs.promises.mkdir(dir, { recursive: true });
  await shell.openPath(dir);
  return { ok: true, path: dir };
});

ipcMain.handle('gsm:get-db-path', async () => {
  return { path: getResolvedDbPath(), userDataDir: getElectronUserDataDir() };
});

ipcMain.handle('gsm:report-save-pdf', async (_event, payload) => {
  return reportPdf.generateReportPdf({
    apiPath: payload?.apiPath,
    token: payload?.token,
    fileName: payload?.fileName,
  });
});

ipcMain.handle('gsm:report-print', async (_event, payload) => {
  return reportPdf.printReport({
    apiPath: payload?.apiPath,
    token: payload?.token,
  });
});

ipcMain.handle('gsm:open-file', async (_event, filePath) => {
  reportPdf.openPath(filePath);
  return { success: true };
});

ipcMain.handle('gsm:reveal-file', async (_event, filePath) => {
  reportPdf.revealPath(filePath);
  return { success: true };
});

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  console.log('[gsm] GSM starting...');
  console.log('[gsm] isPackaged:', app.isPackaged);
  console.log('[gsm] userData:', app.getPath('userData'));

  if (process.platform === 'darwin' && fs.existsSync(path.join(__dirname, '..', 'build', 'icon.png'))) {
    app.dock?.setIcon?.(path.join(__dirname, '..', 'build', 'icon.png'));
  }
  startServer();
  setTimeout(() => {
    createWindow().catch((err) => console.error('[gsm] createWindow', err));
  }, isDev ? 400 : 200);

  app.on('activate', () => {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length === 0) {
      createWindow().catch((err) => console.error('[gsm] createWindow', err));
    } else {
      windows[0].show();
      windows[0].focus();
    }
  });
});

app.on('window-all-closed', () => {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill('SIGTERM');
  }
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill('SIGTERM');
  }
});
