/** Utilitaires monétaires — évite les erreurs flottantes. */

export function roundMoney(n) {
  return Math.round(Number(n) * 100) / 100;
}

/** Un reste inférieur à 1 DH est considéré réglé (arrondi d’affichage 38,4 → 38). */
export const SETTLED_REMAINDER = 1;