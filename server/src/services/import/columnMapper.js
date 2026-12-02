function stripAccents(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizeKey(s) {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STUDENT_COLUMN_ALIASES = {
  full_name: ['nom complet', 'nom', 'eleve', 'élève', 'student', 'name', 'nom de l eleve'],
  phone: ['telephone', 'téléphone', 'tel', 'phone', 'gsm', 'mobile'],
  level: ['niveau', 'classe', 'filiere', 'filière', 'level', 'niveau filiere'],
  enrollment_date: ['date entree', 'date entrée', 'date inscription', 'date', 'entree', 'entrée', 'enrollment'],
};

const TEACHER_COLUMN_ALIASES = {
  full_name: ['nom complet', 'nom', 'professeur', 'prof', 'teacher', 'name'],
  phone: ['telephone', 'téléphone', 'tel', 'phone'],
  email: ['email', 'mail', 'e mail'],
  level: ['classe', 'niveau', 'filiere', 'filière', 'level'],
  subject: ['matiere', 'matière', 'subject', 'discipline'],
  percentage: ['pourcentage', 'percentage', 'pct', '%', 'part prof'],
};

function autoMapColumns(headers, type) {
  const aliases = type === 'students' ? STUDENT_COLUMN_ALIASES : TEACHER_COLUMN_ALIASES;
  const normalizedHeaders = headers.map((h) => ({ raw: h, key: normalizeKey(h) }));
  const mapping = {};
  const used = new Set();

  for (const [field, list] of Object.entries(aliases)) {
    for (const nh of normalizedHeaders) {
      if (used.has(nh.raw)) continue;
      if (list.includes(nh.key) || nh.key === field.replace('_', ' ')) {
        mapping[field] = nh.raw;
        used.add(nh.raw);
        break;
      }
    }
  }

  return mapping;
}

function applyMapping(rows, mapping) {
  return rows.map((row, idx) => {
    const out = { _line: idx + 2 };
    for (const [field, col] of Object.entries(mapping)) {
      if (col && row[col] != null) out[field] = String(row[col]).trim();
    }
    return out;
  });
}

function requiredMissing(mapping, type) {
  const required = type === 'students' ? ['full_name', 'level'] : ['full_name', 'level', 'subject', 'percentage'];
  return required.filter((f) => !mapping[f]);
}

module.exports = {
  autoMapColumns,
  applyMapping,
  requiredMissing,
  normalizeKey,
  STUDENT_COLUMN_ALIASES,
  TEACHER_COLUMN_ALIASES,
};
