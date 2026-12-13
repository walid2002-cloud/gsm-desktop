/**
 * Identifiant lisible d'un élève : code de la classe + numéro de l'élève.
 * Ex. « Tronc commun » + id 123 → TC-0123 ; « 3ème année collège » → 3AC-0045.
 * Le numéro est l'identifiant unique de l'élève en base : il ne change jamais.
 */

const STOP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'en', 'd', 'l', 'a']);
const FILIERES = [
  [/sciences? economiques?/, 'ECO'],
  [/sciences? experimentales?/, 'EXP'],
  [/sciences? math(ematiques)?/, 'SM'],
  [/sciences? physiques?|physique.chimie|\bpc\b/, 'PC'],
  [/\bsvt\b|sciences? de la vie/, 'SVT'],
  [/lettres?/, 'LET'],
  [/sciences? humaines?/, 'SH'],
  [/gestion comptable|\bsgc\b/, 'SGC'],
];

function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function initials(text, max = 4) {
  const words = text.split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .map((w) => (/^\d/.test(w) ? w.replace(/\D.*/, '') : w[0]))
    .join('')
    .slice(0, max)
    .toUpperCase();
}

export function classCode(levelName) {
  const n = norm(levelName);
  if (!n) return '';
  if (n === 'tronc commun' || n.startsWith('tronc commun')) {
    const rest = n.replace(/^tronc commun\s*/, '');
    const fil = FILIERES.find(([re]) => re.test(rest));
    return 'TC' + (fil ? fil[1] : '');
  }
  const bac = n.match(/^(\d)\s*(?:ere|eme|er|e)?\s*(?:annee\s*)?bac\b\s*(.*)$/);
  if (bac) {
    const fil = FILIERES.find(([re]) => re.test(bac[2]));
    return `${bac[1]}B${fil ? fil[1] : bac[2] ? initials(bac[2], 3) : ''}`;
  }
  const college = n.match(/^(\d)\s*(?:ere|eme|er|e)?\s*annee\s*(?:du\s*)?college/);
  if (college) return `${college[1]}AC`;
  const prim = n.match(/^(\d)\s*(?:ere|eme|er|e)?\s*annee\s*(?:du\s*)?primaire/);
  if (prim) return `${prim[1]}AP`;
  if (n === 'primaire') return 'PR';
  if (n === 'communication') return 'COM';
  return initials(n);
}

export function studentCode(id, levelName) {
  if (id == null || id === '') return '';
  const num = String(id).padStart(4, '0');
  const code = classCode(levelName);
  return code ? `${code}-${num}` : `#${num}`;
}

/** « TC-0123 », « tc0123 », « #123 » → 123 ; sinon null. */
export function parseStudentCode(q) {
  const s = String(q || '').trim();
  const m = s.match(/^(?:[a-z0-9]{1,8}\s*-\s*|#)0*(\d{1,7})$/i) || s.match(/^[a-z]{1,6}\d?[a-z]{0,4}0*(\d{2,7})$/i);
  if (!m) return null;
  if (!/[#-]/.test(s) && !/^[a-z]/i.test(s)) return null;
  return Number(m[1]);
}
