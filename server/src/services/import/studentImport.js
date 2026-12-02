const { db } = require('../../db/database');
const { decodeUpload } = require('./parseFile');
const { autoMapColumns, applyMapping, requiredMissing } = require('./columnMapper');
const { resolveLevel } = require('./levelMatcher');
const { parseDateInput } = require('./dateParse');

function normalizePhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  return d || null;
}

function findStudentDuplicate(fullName, phone, levelId) {
  const phoneNorm = normalizePhone(phone);
  if (phoneNorm) {
    const byPhone = db
      .prepare(
        `SELECT id, full_name, level_id FROM students
         WHERE status != 'archive' AND replace(replace(replace(student_phone,' ',''),'-',''),'+','') LIKE ?
         LIMIT 1`
      )
      .get(`%${phoneNorm.slice(-9)}%`);
    if (byPhone) {
      return { id: byPhone.id, full_name: byPhone.full_name, reason: 'Téléphone déjà existant' };
    }
  }

  const byName = db
    .prepare(
      `SELECT id, full_name, level_id FROM students
       WHERE status != 'archive' AND level_id = ? AND lower(trim(full_name)) = lower(trim(?))
       LIMIT 1`
    )
    .get(levelId, fullName.trim());
  if (byName) {
    return { id: byName.id, full_name: byName.full_name, reason: 'Nom similaire sur le même niveau' };
  }

  return null;
}

function previewStudents(body) {
  const { rows: rawRows } = decodeUpload(body);
  const headers = Object.keys(rawRows[0] || {});
  const userMapping = body.columnMap || null;
  const mapping = userMapping && Object.keys(userMapping).length ? userMapping : autoMapColumns(headers, 'students');
  const missing = requiredMissing(mapping, 'students');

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

  const mapped = applyMapping(rawRows, mapping);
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

    const { level, ambiguous, suggestion } = resolveLevel(level_raw);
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

    const dup = findStudentDuplicate(full_name, phone, level.id);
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

function commitStudents(rows, userId) {
  const stats = { added: 0, updated: 0, skipped: 0, errors: 0, errorRows: [] };
  const ins = db.prepare(
    `INSERT INTO students (full_name, student_phone, cycle, level_id, status, enrollment_date, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, datetime('now'))`
  );
  const upd = db.prepare(
    `UPDATE students SET full_name = ?, student_phone = ?, level_id = ?, cycle = ?, enrollment_date = ?, updated_at = datetime('now') WHERE id = ?`
  );

  const tx = db.transaction(() => {
    for (const row of rows) {
      if (row.status === 'error') {
        stats.errors++;
        stats.errorRows.push(row);
        continue;
      }
      if (row.status === 'duplicate') {
        const action = row.duplicate_action || 'skip';
        if (action === 'skip') {
          stats.skipped++;
          continue;
        }
        if (action === 'update' && row.duplicate_id) {
          upd.run(
            row.full_name,
            row.phone || null,
            row.level_id,
            row.cycle,
            row.enrollment_date,
            row.duplicate_id
          );
          stats.updated++;
          continue;
        }
        if (action === 'import') {
          /* fall through to insert */
        } else {
          stats.skipped++;
          continue;
        }
      }
      if (row.status !== 'valid' && row.status !== 'duplicate') continue;

      try {
        ins.run(row.full_name, row.phone || null, row.cycle, row.level_id, row.enrollment_date);
        stats.added++;
      } catch (e) {
        stats.errors++;
        stats.errorRows.push({ ...row, message: e.message });
      }
    }
  });

  tx();
  return stats;
}

module.exports = { previewStudents, commitStudents, findStudentDuplicate };
