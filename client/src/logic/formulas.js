/**
 * Formules Primaire, Communication et Français — GSM Mohammedia.
 *
 * Règles :
 * - Pack Français + Communication : 400 DH (appliqué une seule fois pour les 2 composantes).
 * - Primaire seul, Communication seule, Pack Primaire + Communication : utilisent les tarifs
 *   configurés dans Réglages (clé `pricing.formula_*`). Si un tarif manque, aucun encaissement
 *   automatique ne doit être généré.
 */

export const FORMULA_DEFS = [
  {
    code: 'primaire_seul',
    label: 'Primaire seul',
    settingKey: 'pricing.formula_primaire_seul',
    defaultPrice: null,
    isPack: false,
    levelCycle: 'primaire',
    levelNameMatch: ['primaire'],
    components: [{ label: 'Primaire', subjectMatches: ['prim', 'primaire'] }],
  },
  {
    code: 'communication_seule',
    label: 'Communication seule',
    settingKey: 'pricing.formula_communication_seule',
    defaultPrice: null,
    isPack: false,
    levelCycle: 'independant',
    levelNameMatch: ['communication'],
    components: [{ label: 'Communication', subjectMatches: ['communication'] }],
  },
  {
    code: 'pack_francais_communication',
    label: 'Pack Français + Communication',
    settingKey: 'pricing.formula_francais_communication',
    defaultPrice: 400,
    isPack: true,
    levelCycle: null,
    levelNameMatch: ['communication', 'primaire', 'collège', 'tronc', 'bac'],
    components: [
      { label: 'Français', subjectMatches: ['français', 'francais'] },
      { label: 'Communication', subjectMatches: ['communication'] },
    ],
  },
  {
    code: 'pack_primaire_communication',
    label: 'Pack Primaire + Communication',
    settingKey: 'pricing.formula_primaire_communication',
    defaultPrice: null,
    isPack: true,
    levelCycle: 'primaire',
    levelNameMatch: ['primaire', 'communication'],
    components: [
      { label: 'Primaire', subjectMatches: ['prim', 'primaire'] },
      { label: 'Communication', subjectMatches: ['communication'] },
    ],
  },
];

function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function getFormulaDef(code) {
  return FORMULA_DEFS.find((f) => f.code === code) || null;
}

/**
 * Résout le tarif configuré pour une formule à partir du dictionnaire `settings` (`{ key: value }`).
 * Ne renvoie jamais un tarif inventé : si absent ou <= 0, `configured` vaut false et `price` vaut null.
 */
export function resolveFormulaPrice(code, settings = {}) {
  const def = getFormulaDef(code);
  if (!def) return { configured: false, price: null, label: '', isPack: false };
  const raw = settings?.[def.settingKey];
  const parsed = raw !== undefined && raw !== null && String(raw).trim() !== '' ? Number(raw) : def.defaultPrice;
  if (parsed != null && Number.isFinite(parsed) && parsed > 0) {
    return {
      code: def.code,
      label: def.label,
      isPack: def.isPack,
      components: def.components.map((c) => c.label),
      configured: true,
      price: Math.round(parsed * 100) / 100,
    };
  }
  return {
    code: def.code,
    label: def.label,
    isPack: def.isPack,
    components: def.components.map((c) => c.label),
    configured: false,
    price: null,
  };
}

export function getFormulaCatalog(settings = {}) {
  return FORMULA_DEFS.map((def) => ({
    ...def,
    ...resolveFormulaPrice(def.code, settings),
  }));
}

/**
 * Résout les `subject_id` réels d'une formule à partir de la table `subjects`.
 */
export function resolveFormulaSubjectIds(code, allSubjects = []) {
  const def = getFormulaDef(code);
  if (!def) return [];
  const ids = [];
  for (const comp of def.components) {
    const found = allSubjects.find((s) => {
      const n = norm(s.name);
      return comp.subjectMatches.some((m) => n === norm(m) || n.includes(norm(m)));
    });
    if (found && !ids.includes(Number(found.id))) {
      ids.push(Number(found.id));
    }
  }
  return ids;
}

/**
 * Calcule le montant dû d'une formule :
 * - Un pack applique son prix UNE SEULE FOIS même s'il comporte 2 composantes.
 * - Si le tarif manque, retourne `canCollect: false` et `dueAmount: null`.
 */
export function computeFormulaDue(code, settings = {}) {
  const info = resolveFormulaPrice(code, settings);
  if (!info.configured) {
    return {
      ...info,
      dueAmount: null,
      canCollect: false,
      warning: `Tarif de « ${info.label} » à renseigner dans Réglages. Aucun encaissement automatique généré.`,
    };
  }
  return {
    ...info,
    dueAmount: info.price,
    canCollect: true,
    warning: null,
  };
}

/**
 * Détecte une formule à partir d'une inscription (formula_code, notes ou matières).
 */
export function detectFormulaFromSubscription(sub, subjectNames = []) {
  if (sub?.formula_code && getFormulaDef(sub.formula_code)) {
    return getFormulaDef(sub.formula_code);
  }
  const noteMatch = String(sub?.notes || '').match(/\[formule:([a-z_]+)\]/i);
  if (noteMatch && getFormulaDef(noteMatch[1])) {
    return getFormulaDef(noteMatch[1]);
  }
  const names = subjectNames.map(norm);
  const hasPrim = names.some((n) => n === 'prim' || n.includes('primaire'));
  const hasComm = names.some((n) => n.includes('communication'));
  const hasFr = names.some((n) => n === 'francais' || n.includes('francais'));
  if (hasPrim && hasComm) return getFormulaDef('pack_primaire_communication');
  if (hasFr && hasComm) return getFormulaDef('pack_francais_communication');
  if (hasComm && names.length === 1) return getFormulaDef('communication_seule');
  if (hasPrim && names.length === 1) return getFormulaDef('primaire_seul');
  return null;
}

export function tagFormulaInNotes(notes, formulaCode) {
  const cleaned = String(notes || '')
    .replace(/\s*\[formule:[a-z_]+\]/gi, '')
    .trim();
  if (!formulaCode) return cleaned || null;
  return cleaned ? `${cleaned} [formule:${formulaCode}]` : `[formule:${formulaCode}]`;
}
