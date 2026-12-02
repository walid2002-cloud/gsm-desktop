/** Utilitaires monétaires — évite les erreurs flottantes. */

function roundMoney(n) {
  return Math.round(Number(n) * 100) / 100;
}

/** Un reste inférieur à 1 DH est considéré réglé (arrondi d’affichage 38,4 → 38). */
const SETTLED_REMAINDER = 1;

function sumMoney(values) {
  return roundMoney(values.reduce((a, b) => a + Number(b || 0), 0));
}

function splitEqual(total, count) {
  if (count <= 0) return [];
  const t = roundMoney(total);
  const base = roundMoney(t / count);
  const parts = Array(count).fill(base);
  const diff = roundMoney(t - sumMoney(parts));
  if (Math.abs(diff) > 0.001) parts[parts.length - 1] = roundMoney(parts[parts.length - 1] + diff);
  return parts;
}

module.exports = { roundMoney, sumMoney, splitEqual, SETTLED_REMAINDER };
