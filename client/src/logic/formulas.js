/**
 * Primaire et Communication sont une seule classe.
 * L'élève y suit Primaire, Communication, ou les deux.
 * Le pack des deux matières utilise uniquement le tarif enregistré
 * (`pricing.formula_primaire_communication`), jamais la somme des deux matières.
 */

export const FORMULA_DEFS = [
  {
    code: 'primaire_seul',
    label: 'Primaire uniquement',
    displayLabel: 'Primaire uniquement',
    settingKey: 'pricing.formula_primaire_seul',
    defaultPrice: null,
    isPack: false,
    levelCycle: 'primaire',
    levelNameMatch: ['primaire'],
    components: [{ label: 'Primaire', subjectMatches: ['prim', 'primaire'] }],
  },
  {
    code: 'communication_seule',
    label: 'Communication uniquement',
    displayLabel: 'Communication uniquement',
    settingKey: 'pricing.formula_communication_seule',
    defaultPrice: null,
    isPack: false,
    levelCycle: 'primaire',
    levelNameMatch: ['primaire', 'communication'],
    components: [{ label: 'Communication', subjectMatches: ['communication'] }],
  },
  {
    code: 'pack_primaire_communication',
    label: 'Primaire + Communication',
    displayLabel: 'Primaire + Communication',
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

/** Classe unique. Les trois formules y inscrivent l'élève. */
export function findSharedPrimCommLevel(levels = []) {
  const active = (levels || []).filter((l) => l && l.is_active !== 0 && l.is_active !== false);
  const named = active.find((l) => /primaire/i.test(l.name || '') && /communication/i.test(l.name || ''));
  if (named) return named;
  const primaire = active.find((l) => l.cycle === 'primaire' || /^primaire$/i.test(l.name || ''));
  if (primaire) return primaire;
  return active.find((l) => /communication/i.test(l.name || '')) || null;
}

/** Tarif enregistré pour l'ensemble de matières, sans additionner Primaire et Communication. */
export function priceForSubjectIds(subjectIds = [], allSubjects = [], settings = {}) {
  const ids = subjectIds.map(Number);
  const prim = resolveFormulaSubjectIds('primaire_seul', allSubjects);
  const comm = resolveFormulaSubjectIds('communication_seule', allSubjects);
  const hasPrim = prim.some((id) => ids.includes(id));
  const hasComm = comm.some((id) => ids.includes(id));
  let code = null;
  if (hasPrim && hasComm) code = 'pack_primaire_communication';
  else if (hasComm && !hasPrim) code = 'communication_seule';
  else if (hasPrim && !hasComm) code = 'primaire_seul';
  if (!code) return { formulaCode: null, price: null, configured: false, warning: null };
  const due = computeFormulaDue(code, settings);
  return {
    formulaCode: code,
    price: due.dueAmount,
    configured: due.canCollect,
    warning: due.warning,
  };
}

/**
 * Résout le tarif configuré pour une formule à partir du dictionnaire `settings` (`{ key: value }`).
 * Le pack lit uniquement `pricing.formula_primaire_communication`.
 * Une matière seule utilise son tarif s'il est enregistré ; sinon `configured: false`.
 */
export function resolveFormulaPrice(code, settings = {}) {
  const def = getFormulaDef(code);
  if (!def) return { configured: false, price: null, label: '', displayLabel: '', isPack: false };
  const raw = settings?.[def.settingKey];
  const parsed = raw !== undefined && raw !== null && String(raw).trim() !== '' ? Number(raw) : def.defaultPrice;
  if (parsed != null && Number.isFinite(parsed) && parsed > 0) {
    return {
      code: def.code,
      label: def.label,
      displayLabel: def.displayLabel,
      isPack: def.isPack,
      components: def.components.map((c) => c.label),
      configured: true,
      price: Math.round(parsed * 100) / 100,
    };
  }
  return {
    code: def.code,
    label: def.label,
    displayLabel: def.displayLabel,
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
 * - Primaire + Communication applique le tarif du pack, jamais la somme des deux matières.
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
  if (hasPrim && hasComm) return getFormulaDef('pack_primaire_communication');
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
