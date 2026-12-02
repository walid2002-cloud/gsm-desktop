/**
 * Dossier userData Electron (hors process principal, on reproduit la même convention que `app.getPath('userData')`).
 * Doit rester aligné sur le champ "name" du package.json : gsm-school-desktop.
 */
const path = require('path');
const os = require('os');

const APP_DIR_NAME = 'gsm-school-desktop';

function getElectronUserDataDir() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', APP_DIR_NAME);
  }
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(base, APP_DIR_NAME);
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, APP_DIR_NAME);
}

/** Base SQLite principale : directement sous userData (persistance install / build). */
function getGsmPrimaryDbPath() {
  return path.join(getElectronUserDataDir(), 'gsm.sqlite');
}

/** Ancien emplacement (userData/gsm-data/gsm.sqlite) — migration automatique si besoin. */
function getLegacyDbPath() {
  return path.join(getElectronUserDataDir(), 'gsm-data', 'gsm.sqlite');
}

module.exports = { getElectronUserDataDir, getGsmPrimaryDbPath, getLegacyDbPath, APP_DIR_NAME };
