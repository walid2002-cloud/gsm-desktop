const { db } = require('../../db/database');
const { decodeUpload } = require('./parseFile');
const { autoMapColumns, applyMapping, requiredMissing, normalizeKey } = require('./columnMapper');
const { resolveLevel } = require('./levelMatcher');

function normalizePhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  return d || null;
}

function teacherKey(row) {
  const phone = normalizePhone(row.phone);
  const email = row.email ? normalizeKey(row.email) : null;
  const name = normalizeKey(row.full_name);
  if (phone) return `phone:${phone}`;
  if (email) return `email:${email}`;
  return `name:${name}`;
}

function findExistingTeacher(fullName, phone, email) {
  const phoneNorm = normalizePhone(phone);
  if (phoneNorm) {
    const t = db
      .prepare(
        `SELECT id, full_name FROM teachers WHERE status = 'active'
         AND replace(replace(replace(phone,' ',''),'-',''),'+','') LIKE ? LIMIT 1`
      )
      .get(`%${phoneNorm.slice(-9)}%`);
    if (t) return t;
  }
  if (email) {
    const t = db
      .prepare(`SELECT id, full_name FROM teachers WHERE status = 'active' AND lower(trim(email)) = lower(trim(?)) LIMIT 1`)
      .get(email);
    if (t) return t;
  }
  const t = db
    .prepare(`SELECT id, full_name FROM teachers WHERE status = 'active' AND lower(trim(full_name)) = lower(trim(?)) LIMIT 1`)
    .get(fullName.trim());
  return t || null;
}

function resolveSubject(levelId, raw) {
  const name = String(raw || '').trim();
  if (!name) return { subject: null, message: 'Matière obligatoire' };
  const sub = db.prepare(`SELECT id, name FROM subjects WHERE lower(trim(name)) = lower(trim(?))`).get(name);
  if (!sub) return { subject: null, message: 'Matière inconnue' };

  const linked = db
    .prepare(`SELECT 1 FROM level_subjects WHERE level_id = ? AND subject_id = ?`)
    .get(levelId, sub.id);
  if (!linked) {
    return {
      subject: sub,
      message: 'Matière non associée à cette classe',
      needs_link: true,
    };
  }
  return { subject: sub, message: null };
}

function previewTeachers(body) {
  const { rows: rawRows } = decodeUpload(body);
  const headers = Object.keys(rawRows[0] || {});
  const userMapping = body.columnMap || null;
  const mapping = userMapping && Object.keys(userMapping).length ? userMapping : autoMapColumns(headers, 'teachers');
  const missing = requiredMissing(mapping, 'teachers');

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
    const email = row.email || null;
    const level_raw = row.level || '';
    const subject_raw = row.subject || '';
    const pctRaw = row.percentage;

    const base = {
      line,
      full_name: full_name || '',
      phone: phone || '',
      email: email || '',
      level_raw,
      subject_raw,
      percentage_raw: pctRaw != null ? String(pctRaw) : '',
      teacher_key: teacherKey({ full_name, phone, email }),
    };

    if (!full_name) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Nom obligatoire' });
      continue;
    }
    if (!level_raw) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Classe obligatoire' });
      continue;
    }
    if (!subject_raw) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Matière obligatoire' });
      continue;
    }
    if (pctRaw == null || pctRaw === '') {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Pourcentage obligatoire' });
      continue;
    }

    const pct = Number(String(pctRaw).replace(',', '.').replace('%', '').trim());
    if (Number.isNaN(pct) || pct < 0 || pct > 100) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Pourcentage invalide (0-100)' });
      continue;
    }

    const { level, ambiguous, suggestion } = resolveLevel(level_raw);
    if (ambiguous) {
      error++;
      resultRows.push({ ...base, status: 'error', message: suggestion || 'Classe ambiguë' });
      continue;
    }
    if (!level) {
      error++;
      resultRows.push({ ...base, status: 'error', message: 'Classe inconnue' });
      continue;
    }

    const subRes = resolveSubject(level.id, subject_raw);
    if (!subRes.subject) {
      error++;
      resultRows.push({
        ...base,
        status: 'error',
        message: subRes.message,
        needs_subject_link: subRes.needs_link,
        level_id: level.id,
        level_name: level.name,
      });
      continue;
    }
    if (subRes.needs_link) {
      error++;
      resultRows.push({
        ...base,
        status: 'error',
        message: subRes.message,
        needs_subject_link: true,
        level_id: level.id,
        level_name: level.name,
        subject_id: subRes.subject.id,
        subject_name: subRes.subject.name,
      });
      continue;
    }

    const existing = findExistingTeacher(full_name, phone, email);
    const isDupAssignment =
      existing &&
      db
        .prepare(
          `SELECT 1 FROM teacher_subjects WHERE teacher_id = ? AND level_id = ? AND subject_id = ?`
        )
        .get(existing.id, level.id, subRes.subject.id);

    if (isDupAssignment) {
      duplicate++;
      resultRows.push({
        ...base,
        status: 'duplicate',
        message: 'Affectation déjà existante',
        level_id: level.id,
        level_name: level.name,
        subject_id: subRes.subject.id,
        subject_name: subRes.subject.name,
        percentage: pct,
        existing_teacher_id: existing.id,
        duplicate_action: 'skip',
      });
      continue;
    }

    valid++;
    resultRows.push({
      ...base,
      status: 'valid',
      message: existing ? 'Nouvelle affectation (prof existant)' : 'Valide',
      level_id: level.id,
      level_name: level.name,
      subject_id: subRes.subject.id,
      subject_name: subRes.subject.name,
      percentage: pct,
      existing_teacher_id: existing?.id || null,
      default_percentage: pct,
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

function commitTeachers(rows, userId) {
  const stats = { teachers_created: 0, assignments_added: 0, skipped: 0, errors: 0, errorRows: [] };

  const grouped = new Map();
  for (const row of rows) {
    if (row.status === 'error') {
      stats.errors++;
      stats.errorRows.push(row);
      continue;
    }
    if (row.status === 'duplicate' && (row.duplicate_action || 'skip') === 'skip') {
      stats.skipped++;
      continue;
    }
    if (row.status !== 'valid' && row.status !== 'duplicate') continue;

    const key = row.teacher_key;
    if (!grouped.has(key)) {
      grouped.set(key, {
        full_name: row.full_name,
        phone: row.phone || null,
        email: row.email || null,
        default_percentage: row.default_percentage || row.percentage || 30,
        existing_teacher_id: row.existing_teacher_id || null,
        assignments: [],
      });
    }
    grouped.get(key).assignments.push({
      level_id: row.level_id,
      subject_id: row.subject_id,
      percentage: row.percentage,
    });
  }

  const insTeacher = db.prepare(
    `INSERT INTO teachers (full_name, phone, email, default_percentage, status) VALUES (?,?,?,?, 'active')`
  );
  const insAssign = db.prepare(
    `INSERT INTO teacher_subjects (teacher_id, level_id, subject_id, percentage_override)
     VALUES (?,?,?,?)
     ON CONFLICT(teacher_id, level_id, subject_id) DO UPDATE SET percentage_override = excluded.percentage_override`
  );
  const delAssign = db.prepare(`DELETE FROM teacher_subjects WHERE level_id = ? AND subject_id = ?`);

  const tx = db.transaction(() => {
    for (const [, prof] of grouped) {
      let teacherId = prof.existing_teacher_id;
      if (!teacherId) {
        const existing = findExistingTeacher(prof.full_name, prof.phone, prof.email);
        teacherId = existing?.id;
      }
      if (!teacherId) {
        const r = insTeacher.run(
          prof.full_name,
          prof.phone,
          prof.email,
          prof.default_percentage
        );
        teacherId = r.lastInsertRowid;
        stats.teachers_created++;
      }

      for (const a of prof.assignments) {
        delAssign.run(a.level_id, a.subject_id);
        insAssign.run(teacherId, a.level_id, a.subject_id, a.percentage);
        stats.assignments_added++;
      }
    }
  });

  tx();
  return stats;
}

module.exports = { previewTeachers, commitTeachers };
