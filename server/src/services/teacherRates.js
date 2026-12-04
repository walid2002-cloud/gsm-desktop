/**
 * Grille tarifaire prof (montant fixe / élève / mois).
 * Seuls les montants fournis sont définis — aucun fallback inventé.
 */
const SUBJECT_ALIASES = {
  'Économie Générale': 'Économie générale et statistiques',
  'Économie générale': 'Économie générale et statistiques',
  Organisation: 'Organisation des Entreprises',
  PC: 'Physique-Chimie',
  Maths: 'Mathématiques',
};

const MISSING_RATE_LABEL = 'Tarif manquant à configurer';

function normalizeSubject(name) {
  return SUBJECT_ALIASES[name] || name;
}

const PRIMAIRE_RATES = {
  Prim: 50,
  Français: 45,
  Arabe: 40,
  Mathématiques: 50,
  Anglais: 40,
};

const AC12_RATES = {
  Mathématiques: 60,
  'Physique-Chimie': 45,
  SVT: 35,
  Français: 45,
};

const AC3_RATES = {
  Mathématiques: 80,
  'Physique-Chimie': 45,
  Français: 45,
  SVT: 45,
};

const TRONC_RATES = {
  Mathématiques: 80,
  'Physique-Chimie': 80,
  SVT: 50,
  Français: 45,
};

const BAC1_RATES = {
  Français: 140,
  Mathématiques: 90,
  'Physique-Chimie': 90,
  Arabe: 70,
  'Histoire-Géographie': 70,
  'Éducation Islamique': 70,
};

const BAC2_ECO_RATES = {
  Comptabilité: 100,
  'Économie générale et statistiques': 100,
  'Organisation des Entreprises': 100,
  Mathématiques: 100,
};

const BAC2_EXP_RATES = {
  Mathématiques: 105,
  'Physique-Chimie': 100,
  SVT: 110,
};

const BAC2_SM_RATES = {
  Mathématiques: 120,
  'Physique-Chimie': 110,
  SVT: 100,
};

function isPrimaire(levelName) {
  return /primaire/i.test(levelName);
}

function isBac1(levelName) {
  return /1[èe]re?\s*bac/i.test(levelName);
}

function isBac2Eco(levelName) {
  return /2[èe]me?\s*bac/i.test(levelName) && /économiques/i.test(levelName);
}

function isBac2SM(levelName) {
  return /2[èe]me?\s*bac/i.test(levelName) && /mathématiques/i.test(levelName);
}

function isBac2Experimental(levelName) {
  return /2[èe]me?\s*bac/i.test(levelName) && /expérimentales/i.test(levelName);
}

function isBac2PC(levelName) {
  return /2[èe]me?\s*bac/i.test(levelName) && /physiques/i.test(levelName);
}

function isBac2SVT(levelName) {
  return /2[èe]me?\s*bac/i.test(levelName) && /vie et de la terre/i.test(levelName);
}

function isTronc(levelName) {
  return /tronc commun/i.test(levelName);
}

function isAc3(levelName) {
  return /3[èe]me?\s*année collège/i.test(levelName);
}

function isAc12(levelName) {
  return /1[èe]re?\s*année collège/i.test(levelName) || /2[èe]me?\s*année collège/i.test(levelName);
}

function pickTable(levelName) {
  const ln = levelName || '';
  if (isPrimaire(ln)) return PRIMAIRE_RATES;
  if (isAc12(ln)) return AC12_RATES;
  if (isAc3(ln)) return AC3_RATES;
  if (isTronc(ln)) return TRONC_RATES;
  if (isBac1(ln)) return BAC1_RATES;
  if (isBac2Eco(ln)) return BAC2_ECO_RATES;
  if (isBac2SM(ln)) return BAC2_SM_RATES;
  if (isBac2Experimental(ln) || isBac2PC(ln) || isBac2SVT(ln)) return BAC2_EXP_RATES;
  return {};
}

function resolveFixedRate(levelName, subjectName) {
  const subject = normalizeSubject(subjectName);
  const table = pickTable(levelName);
  if (table[subject] != null) return { amount: table[subject], defined: true };
  return { amount: null, defined: false };
}

function formatRemunerationLabel(mode, fixedAmount, percentage, mention) {
  let label = '';
  if (mode === 'percentage' && percentage != null) {
    label = `${percentage} %`;
  } else if (mode === 'fixed_per_student' || mode == null) {
    if (fixedAmount != null && Number(fixedAmount) > 0) {
      label = `${Number(fixedAmount)} DH / élève`;
    }
  }
  const note = mention != null && String(mention).trim() ? String(mention).trim() : '';
  if (note) {
    label = label ? `${label} · mention : ${note}` : `mention : ${note}`;
  }
  return label;
}

function computeTeacherShare(resolved, { alloc = 0, payRatio = 0 } = {}) {
  const { roundMoney } = require('./money');
  const ratio = Number(payRatio) || 0;
  if (!resolved || !resolved.defined || ratio <= 0) return 0;
  if (resolved.mode === 'percentage') {
    return roundMoney((Number(alloc) || 0) * (Number(resolved.percentage) / 100) * ratio);
  }
  if (resolved.amount != null && Number(resolved.amount) > 0) {
    return roundMoney(Number(resolved.amount) * ratio);
  }
  return 0;
}

function resolveTeacherRate(levelId, subjectId) {
  const { db } = require('../db/database');
  const assignment = db
    .prepare(
      `SELECT ts.fixed_amount_per_student, ts.remuneration_mode, ts.percentage_override, ts.notes,
              l.name AS level_name, s.name AS subject_name
       FROM teacher_subjects ts
       JOIN levels l ON l.id = ts.level_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE ts.level_id = ? AND ts.subject_id = ?
       LIMIT 1`
    )
    .get(levelId, subjectId);

  if (assignment && assignment.remuneration_mode === 'percentage') {
    const pct = assignment.percentage_override != null ? Number(assignment.percentage_override) : null;
    if (pct != null) {
      return {
        amount: null,
        mode: 'percentage',
        percentage: pct,
        defined: true,
        source: 'assignment',
        mention: assignment.notes || null,
      };
    }
  }

  if (assignment && assignment.fixed_amount_per_student != null && Number(assignment.fixed_amount_per_student) > 0) {
    return {
      amount: Number(assignment.fixed_amount_per_student),
      mode: assignment.remuneration_mode || 'fixed_per_student',
      percentage: null,
      defined: true,
      source: 'assignment',
      mention: assignment.notes || null,
    };
  }

  const { getSubjectFixedRate } = require('./packPricing');
  const pack = getSubjectFixedRate(levelId, subjectId);
  if (pack && Number(pack.fixed_teacher_amount) > 0) {
    return {
      amount: Number(pack.fixed_teacher_amount),
      mode: 'fixed_per_student',
      percentage: null,
      defined: true,
      source: 'pack',
      mention: assignment?.notes || null,
    };
  }

  const level = assignment
    ? { name: assignment.level_name }
    : db.prepare(`SELECT name FROM levels WHERE id = ?`).get(levelId);
  const subject = assignment
    ? { name: assignment.subject_name }
    : db.prepare(`SELECT name FROM subjects WHERE id = ?`).get(subjectId);
  const grid = resolveFixedRate(level?.name, subject?.name);
  if (grid.defined) {
    return {
      amount: grid.amount,
      mode: 'fixed_per_student',
      percentage: null,
      defined: true,
      source: 'grid',
      mention: assignment?.notes || null,
    };
  }

  return {
    amount: null,
    mode: assignment?.remuneration_mode || 'fixed_per_student',
    percentage: assignment?.percentage_override != null ? Number(assignment.percentage_override) : null,
    defined: false,
    source: null,
    mention: assignment?.notes || null,
  };
}

module.exports = {
  resolveFixedRate,
  resolveTeacherRate,
  formatRemunerationLabel,
  computeTeacherShare,
  normalizeSubject,
  pickTable,
  MISSING_RATE_LABEL,
};
