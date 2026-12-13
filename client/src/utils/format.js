/** Espace insécable classique : l’espace fine (U+202F) de fr-FR n’existe pas dans toutes les polices. */
const nbsp = (s) => s.replace(/\u202f/g, '\u00a0');

export function formatMoney(amount) {
  const n = Math.round(Number(amount) || 0);
  return `${nbsp(n.toLocaleString('fr-FR'))} DH`;
}

/** Garde les centimes pour qu’un total soit la somme des lignes affichées. */
export function formatMoneyExact(amount) {
  const x = Number(amount);
  const n = Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
  const digits = Number.isInteger(n) ? 0 : 2;
  return `${nbsp(n.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: 2 }))} DH`;
}

export function formatPercent(value) {
  const n = Math.round(Number(value) || 0);
  return `${n} %`;
}

export function formatPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '—';
  if (digits.length === 10 && digits.startsWith('0')) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 6)} ${digits.slice(6, 8)} ${digits.slice(8)}`;
  }
  return String(phone);
}
