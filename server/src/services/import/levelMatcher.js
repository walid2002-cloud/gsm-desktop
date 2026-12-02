const { db } = require('../../db/database');
const { normalizeKey } = require('./columnMapper');
const { listActiveLevelsBrief } = require('../activeLevels');

const STATIC_ALIASES = {
  '2 bac pc': '2ème Bac Sciences Expérimentales',
  '2eme bac pc': '2ème Bac Sciences Expérimentales',
  '2bac pc': '2ème Bac Sciences Expérimentales',
  '2 bac sciences physiques': '2ème Bac Sciences Expérimentales',
  '2eme bac sciences physiques': '2ème Bac Sciences Expérimentales',
  '2 bac sp': '2ème Bac Sciences Expérimentales',
  '2 bac svt': '2ème Bac Sciences Expérimentales',
  '2 bac sciences svt': '2ème Bac Sciences Expérimentales',
  '2eme bac svt': '2ème Bac Sciences Expérimentales',
  '2 bac eco': '2ème Bac Sciences Économiques',
  '2 bac economiques': '2ème Bac Sciences Économiques',
  '2eme bac sciences economiques': '2ème Bac Sciences Économiques',
  '2 bac sm': '2ème Bac Sciences Mathématiques',
  '2 bac math': '2ème Bac Sciences Mathématiques',
  '2eme bac sciences mathematiques': '2ème Bac Sciences Mathématiques',
  '1 bac sm': '1ère Bac',
  '1 bac eco': '1ère Bac',
  '1 bac exp': '1ère Bac',
  '1ere bac sciences experimentales': '1ère Bac',
  '1ere bac sciences mathematiques': '1ère Bac',
  '1ere bac sciences economiques': '1ère Bac',
  'tronc commun': 'Tronc commun',
  '2 bac': '2ème Bac Sciences Expérimentales',
  '2eme bac': '2ème Bac Sciences Expérimentales',
  '1 bac': '1ère Bac',
  '1ere bac': '1ère Bac',
};

let cache = null;

function buildLevelIndex() {
  if (cache) return cache;
  const levels = listActiveLevelsBrief(db);
  const byExact = new Map();
  const byNormalized = new Map();

  for (const l of levels) {
    byExact.set(l.name.toLowerCase(), l);
    byNormalized.set(normalizeKey(l.name), l);
  }
  for (const [alias, targetName] of Object.entries(STATIC_ALIASES)) {
    const lev = levels.find((x) => x.name === targetName);
    if (lev) byNormalized.set(normalizeKey(alias), lev);
  }

  cache = { levels, byExact, byNormalized };
  return cache;
}

function resolveLevel(raw) {
  const input = String(raw || '').trim();
  if (!input) return { level: null, ambiguous: false, suggestion: null };

  const idx = buildLevelIndex();
  const nk = normalizeKey(input);

  if (idx.byNormalized.has(nk)) {
    return { level: idx.byNormalized.get(nk), ambiguous: false, suggestion: null };
  }

  const exact = idx.byExact.get(input.toLowerCase());
  if (exact) return { level: exact, ambiguous: false, suggestion: null };

  const partial = idx.levels.filter(
    (l) => normalizeKey(l.name).includes(nk) || nk.includes(normalizeKey(l.name))
  );
  if (partial.length === 1) {
    return { level: partial[0], ambiguous: false, suggestion: null };
  }
  if (partial.length > 1) {
    return { level: null, ambiguous: true, suggestion: 'Plusieurs niveaux possibles — précisez la filière' };
  }

  return { level: null, ambiguous: false, suggestion: null };
}

function getAllLevels() {
  return buildLevelIndex().levels;
}

module.exports = { resolveLevel, getAllLevels };
