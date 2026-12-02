/**
 * Lance GSM en mode développement : démarre Vite si besoin, puis Electron.
 * L’API est démarrée par main-process/main.cjs (pas besoin de npm run dev:server en parallèle).
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const waitOn = require('wait-on');

const root = path.join(__dirname, '..');
const portFile = path.join(root, '.gsm-vite-port');
const defaultPort = Number(process.env.GSM_VITE_PORT || 5174);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function httpOk(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/`, (res) => {
      resolve(res.statusCode > 0 && res.statusCode < 500);
      res.resume();
    });
    req.on('error', () => resolve(false));
    req.setTimeout(2500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function findActiveVitePort() {
  const candidates = [];
  if (process.env.GSM_VITE_PORT) candidates.push(Number(process.env.GSM_VITE_PORT));
  try {
    if (fs.existsSync(portFile)) {
      const n = Number(fs.readFileSync(portFile, 'utf8').trim());
      if (Number.isFinite(n) && n > 0) candidates.push(n);
    }
  } catch {
    /* ignore */
  }
  candidates.push(defaultPort);

  const seen = new Set();
  for (const p of candidates) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    if (await httpOk(p)) return String(p);
  }
  return null;
}

function startVite() {
  const viteJs = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  return spawn(process.execPath, [viteJs, '--config', 'client/vite.config.js'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env },
  });
}

async function waitForVitePort(deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const port = await findActiveVitePort();
    if (port) return port;
    await sleep(200);
  }
  return null;
}

async function main() {
  let viteChild = null;
  let weStartedVite = false;

  let port = await findActiveVitePort();

  if (!port) {
    console.log('[gsm] Interface Vite absente — démarrage en cours…');
    try {
      fs.unlinkSync(portFile);
    } catch {
      /* absent */
    }
    viteChild = startVite();
    weStartedVite = true;
    viteChild.on('error', (err) => {
      console.error('[gsm] Impossible de lancer Vite :', err.message);
      process.exit(1);
    });

    port = await waitForVitePort(120000);
    if (!port) {
      console.error(
        '[gsm] Timeout : Vite ne répond pas. Essayez dans un autre terminal : npm run dev:client\n' +
          '          ou lancez tout le mode dev : npm run dev'
      );
      if (viteChild && !viteChild.killed) viteChild.kill('SIGTERM');
      process.exit(1);
    }
  } else {
    console.log(`[gsm] Interface Vite déjà active (port ${port})`);
  }

  await waitOn({
    resources: [`http-get://127.0.0.1:${port}/`],
    timeout: 60000,
    interval: 200,
  });

  const electronBin = require('electron');
  const env = { ...process.env, GSM_VITE_PORT: port };
  delete env.ELECTRON_RUN_AS_NODE;

  const electronChild = spawn(electronBin, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env,
  });

  const cleanup = () => {
    if (weStartedVite && viteChild && !viteChild.killed) {
      viteChild.kill('SIGTERM');
    }
  };

  process.on('SIGINT', () => {
    cleanup();
    if (!electronChild.killed) electronChild.kill('SIGTERM');
  });
  process.on('SIGTERM', cleanup);

  electronChild.on('exit', (code, signal) => {
    cleanup();
    if (signal) process.exit(1);
    process.exit(code === null ? 0 : code);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
