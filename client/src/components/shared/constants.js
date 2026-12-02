export const PAY_LABEL = {
  paye: 'Payé',
  partiel: 'Partiel',
  non_paye: 'Non payé',
  en_retard: 'En retard',
};

export function badgeClassForPayment(st) {
  if (st === 'paye') return 'success';
  if (st === 'partiel') return 'warning';
  if (st === 'en_retard') return 'danger';
  return 'muted';
}

export function badgeClassForStudent(st) {
  if (st === 'active') return 'success';
  if (st === 'suspendu') return 'warning';
  return 'muted';
}

/** Abrège un libellé de niveau pour les listes. */
export function formatLevelShort(name) {
  if (!name) return '—';
  return name
    .replace(/^2ème?\s*Bac\s*/i, '2 Bac ')
    .replace(/^1ère?\s*Bac\s*/i, '1 Bac ')
    .replace(/Sciences Physiques/i, 'PC')
    .replace(/Sciences Math/i, 'SM')
    .replace(/Sciences de la Vie et de la Terre/i, 'SVT');
}
