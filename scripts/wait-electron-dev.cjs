/**
 * Attend l'API (TCP), puis le port Vite écrit par le plugin (.gsm-vite-port), puis lance Electron.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const waitOn = require('wait-on');

const root = path.join(__dirname, '..');
const apiPort = String(process.env.GSM_API_PORT || 6828);
const portFile = path.join(root, '.gsm-vite-port');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  await waitOn({
    resources: [`tcp:127.0.0.1:${apiPort}`],
    timeout: 120000,
    interval: 200,
  });

  const deadline = Date.now() + 120000;
  let port;
  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(portFile)) {
        const raw = fs.readFileSync(portFile, 'utf8').trim();
        if (/^\d{2,5}$/.test(raw)) {
          port = raw;
          break;
        }
      }
    } catch {
      /* ignore */
    }
    await sleep(150);
  }

  if (!port) {
    console.error('[gsm] Timeout: .gsm-vite-port absent (Vite n’a pas démarré ?)');
    process.exit(1);
  }

  await waitOn({
    resources: [`http-get://127.0.0.1:${port}/`],
    timeout: 60000,
    interval: 200,
  });

  const electronBin = require('electron');
  const env = Object.fromEntries(
    Object.entries({ ...process.env, GSM_VITE_PORT: port, GSM_EXTERNAL_API: '1' }).filter(
      ([key]) => key !== 'ELECTRON_RUN_AS_NODE'
    )
  );
  const child = spawn(electronBin, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env,
  });
  child.on('exit', (code, signal) => {
    if (signal) process.exit(1);
    process.exit(code === null ? 0 : code);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
