/** Utilitaires monétaires — évite les erreurs flottantes. */

export function roundMoney(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}

/** Affichage sûr : jamais NaN. */
export function safeMoney(n) {
  return roundMoney(n);
}

/** Un reste inférieur à 1 DH est considéré réglé (arrondi d’affichage 38,4 → 38). */
export const SETTLED_REMAINDER = 1;