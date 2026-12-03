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

const STATIC_LEVEL_ALIASES = {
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

function autoMapColumns(headers) {
  const normalizedHeaders = headers.map((h) => ({ raw: h, key: normalizeKey(h) }));
  const mapping = {};
  const used = new Set();

  for (const [field, list] of Object.entries(STUDENT_COLUMN_ALIASES)) {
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

function requiredMissing(mapping) {
  const required = ['full_name', 'level'];
  return required.filter((f) => !mapping[f]);
}

function buildLevelIndex(levels) {
  const byExact = new Map();
  const byNormalized = new Map();

  for (const l of levels || []) {
    byExact.set(l.name.toLowerCase(), l);
    byNormalized.set(normalizeKey(l.name), l);
  }
  for (const [alias, targetName] of Object.entries(STATIC_LEVEL_ALIASES)) {
    const lev = (levels || []).find((x) => x.name === targetName);
    if (lev) byNormalized.set(normalizeKey(alias), lev);
  }

  return { levels: levels || [], byExact, byNormalized };
}

function resolveLevel(raw, levels) {
  const input = String(raw || '').trim();
  if (!input) return { level: null, ambiguous: false, suggestion: null };

  const idx = buildLevelIndex(levels);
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

function parseDateInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return new Date().toISOString().slice(0, 10);

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const fr = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (fr) {
    const d = fr[1].padStart(2, '0');
    const m = fr[2].padStart(2, '0');
    return `${fr[3]}-${m}-${d}`;
  }

  const n = Number(s);
  if (!Number.isNaN(n) && n > 30000 && n < 60000) {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    epoch.setUTCDate(epoch.getUTCDate() + Math.floor(n));
    return epoch.toISOString().slice(0, 10);
  }

  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);

  return null;
}

function normalizePhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  return d || null;
}

export function findStudentDuplicate(fullName, phone, levelId, existingStudents = []) {
  const phoneNorm = normalizePhone(phone);
  if (phoneNorm) {
    const suffix = phoneNorm.slice(-9);
    const byPhone = (existingStudents || []).find((s) => {
      if (s.status === 'archive') return false;
      const sp = normalizePhone(s.student_phone);
      return sp && sp.includes(suffix);
    });
    if (byPhone) {
      return { id: byPhone.id, full_name: byPhone.full_name, reason: 'Téléphone déjà existant' };
    }
  }

  const name = fullName.trim().toLowerCase();
  const byName = (existingStudents || []).find(
    (s) =>
      s.status !== 'archive' &&
      Number(s.level_id) === Number(levelId) &&
      String(s.full_name || '').trim().toLowerCase() === name
  );
  if (byName) {
    return { id: byName.id, full_name: byName.full_name, reason: 'Nom similaire sur le même niveau' };
  }

  return null;
}

/**
 * Prévisualisation import élèves (lignes déjà parsées côté navigateur).
 * @param {object[]} rawRows objets clé = en-tête colonne
 * @param {object[]} levels niveaux actifs
 * @param {{ columnMap?: object, existingStudents?: object[] }} [options]
 */
export function previewStudentsFromRows(rawRows, levels, options = {}) {
  const { columnMap: userMapping = null, existingStudents = [] } = options;
  const rowsIn = rawRows || [];
  const headers = Object.keys(rowsIn[0] || {});
  const mapping = userMapping && Object.keys(userMapping).length ? userMapping : autoMapColumns(headers);
  const missing = requiredMissing(mapping);

  if (missing.length) {
    return {
      needsMapping: true,
      headers,
      mapping,
      missingFields: missing,
      rows: [],
      summary: { valid: 0, duplicate: 0, error: 0 },
    };
  }

  const mapped = applyMapping(rowsIn, mapping);
  const resultRows = [];
  let valid = 0;
  let duplicate = 0;
  let error = 0;

  for (const row of mapped) {
    const line = row._line;
    const full_name = row.full_name?.trim();
    const phone = row.phone || null;
    const level_raw = row.level || '';
    const enrollment_date_raw = row.enrollment_date || '';

    const base = {
      line,
      full_name: full_name || '',
      phone: phone || '',
      level_raw,
      enrollment_date_raw,
    };

    if (!full_name) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Nom obligatoire' });
      continue;
    }
    if (!level_raw) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Niveau obligatoire' });
      continue;
    }

    const { level, ambiguous, suggestion } = resolveLevel(level_raw, levels);
    if (ambiguous) {
      error++;
      resultRows.push({ ...base, status: 'error', message: suggestion || 'Filière ambiguë' });
      continue;
    }
    if (!level) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Niveau inconnu' });
      continue;
    }

    const enrollment_date = parseDateInput(enrollment_date_raw);
    if (enrollment_date_raw && !enrollment_date) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Date invalide' });
      continue;
    }

    const dup = findStudentDuplicate(full_name, phone, level.id, existingStudents);
    if (dup) {
      duplicate++;
      resultRows.push({
        ...base,
        status: 'duplicate',
        message: dup.reason,
        level_id: level.id,
        level_name: level.name,
        enrollment_date: enrollment_date || new Date().toISOString().slice(0, 10),
        duplicate_id: dup.id,
        duplicate_name: dup.full_name,
        duplicate_action: 'skip',
      });
      continue;
    }

    valid++;
    resultRows.push({
      ...base,
      status: 'valid',
      message: 'Valide',
      level_id: level.id,
      level_name: level.name,
      cycle: level.cycle,
      enrollment_date: enrollment_date || new Date().toISOString().slice(0, 10),
    });
  }

  return {
    needsMapping: false,
    headers,
    mapping,
    rows: resultRows,
    summary: { valid, duplicate, error, total: resultRows.length },
  };
}

/** Lignes prêtes pour l’API commit (valid + duplicates traitées côté UI). */
export function buildCommitPayload(previewRows) {
  return (previewRows || [])
    .filter((r) => r.status === 'valid' || r.status === 'duplicate')
    .map((r) => ({
      line: r.line,
      status: r.status,
      full_name: r.full_name,
      phone: r.phone || null,
      level_id: r.level_id,
      level_name: r.level_name,
      cycle: r.cycle,
      enrollment_date: r.enrollment_date,
      duplicate_id: r.duplicate_id,
      duplicate_action: r.duplicate_action,
    }));
}

export { autoMapColumns, applyMapping, requiredMissing, STUDENT_COLUMN_ALIASES, normalizeKey };