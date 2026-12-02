/**
 * Libère les ports utilisés en développement (API + Vite)
 * et arrête les instances Electron GSM encore ouvertes.
 * Appelé automatiquement avant `npm run dev`.
 */
const { execSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');

const PORTS = [
  Number(process.env.GSM_API_PORT || 6828),
  Number(process.env.GSM_VITE_PORT || 5174),
  5175,
];

function killPort(port) {
  try {
    const pids = execSync(`lsof -ti :${port}`, { encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter(Boolean);
    for (const pid of pids) {
      try {
        process.kill(Number(pid), 'SIGTERM');
        console.log(`[gsm] Port ${port} libéré (PID ${pid})`);
      } catch {
        /* déjà terminé */
      }
    }
  } catch {
    /* rien n'écoute sur ce port */
  }
}

/** Arrête la fenêtre Electron GSM (pas le serveur API lancé via ELECTRON_RUN_AS_NODE). */
function killElectronGui() {
  try {
    const out = execSync('ps -ax -o pid=,command=', { encoding: 'utf8' });
    for (const line of out.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^(\d+)\s+(.*)$/);
      if (!match) continue;
      const pid = Number(match[1]);
      const cmd = match[2];
      if (!cmd.includes('Electron.app/Contents/MacOS/Electron')) continue;
      if (cmd.includes('server/src/index.js')) continue;
      const isGsmApp =
        cmd.includes(root) ||
        /\bElectron \.$/.test(cmd) ||
        /\bElectron \.\s/.test(cmd);
      if (!isGsmApp) continue;
      try {
        process.kill(pid, 'SIGTERM');
        console.log(`[gsm] Electron GSM arrêté (PID ${pid})`);
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

for (const port of PORTS) {
  if (Number.isFinite(port) && port > 0) killPort(port);
}

killElectronGui();
