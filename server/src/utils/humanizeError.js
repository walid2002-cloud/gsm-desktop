/**
 * Messages d'erreur lisibles pour l'utilisateur.
 * Le détail technique reste dans la console / les logs.
 */
function humanizeError(err, fallback = 'Une erreur s’est produite. Réessayez.') {
  if (!err) return fallback;
  const raw = typeof err === 'string' ? err : err.message || '';
  const code = err.code || '';
  const blob = `${code} ${raw}`.toUpperCase();

  if (
    blob.includes('SQLITE_CONSTRAINT_FOREIGNKEY') ||
    blob.includes('FOREIGN KEY') ||
    code === '23503'
  ) {
    return 'Impossible de supprimer cet élément car il possède déjà un historique.';
  }
  if (
    blob.includes('SQLITE_CONSTRAINT_UNIQUE') ||
    blob.includes('UNIQUE CONSTRAINT') ||
    code === '23505'
  ) {
    return 'Cette information existe déjà.';
  }
  if (blob.includes('SQLITE_CONSTRAINT')) {
    return 'Cette opération n’est pas possible : une règle de données n’est pas respectée.';
  }
  if (blob.includes('SQLITE_BUSY') || blob.includes('DATABASE IS LOCKED')) {
    return 'La base est occupée. Réessayez dans un instant.';
  }
  if (blob.includes('SQLITE')) {
    return 'Erreur de base de données. Réessayez ou contactez l’administrateur.';
  }
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|NETWORK|FAILED TO FETCH|LOAD FAILED/.test(blob)) {
    return 'Impossible de charger les données. Réessayer.';
  }
  if (blob.includes('MONTH_LOCKED') || blob.includes('CLÔTURÉ') || blob.includes('CLOTURE')) {
    return raw || 'Ce mois est clôturé. Réouvrez-le pour modifier les paiements.';
  }

  if (raw && !/SQLITE_|TYPEERROR|REFERENCEERROR|CANNOT READ|UNDEFINED/.test(blob) && raw.length < 180) {
    return raw;
  }
  return fallback;
}

module.exports = { humanizeError };
