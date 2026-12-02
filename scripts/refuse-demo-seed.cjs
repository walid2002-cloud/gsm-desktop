function refuseDemoSeed(db) {
  if (process.env.GSM_ALLOW_DEMO_SEED === '1') return;
  let row;
  try {
    row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get('gsm.center_live_v1');
  } catch {
    return;
  }
  if (row) {
    console.error('\nSeed démo refusé : la base du centre est en service.');
    console.error('Les élèves et paiements de démonstration ne doivent plus être recréés.');
    console.error('(GSM_ALLOW_DEMO_SEED=1 uniquement pour un jeu de test volontaire.)\n');
    process.exit(1);
  }
}

module.exports = { refuseDemoSeed };
