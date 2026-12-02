/**
 * Configuration officielle des professeurs et matières par classe.
 * Idempotente, non destructive : pas de suppression d’historique financier.
 */

const { displayCycle } = require('./cycles');

const OFFICIAL_TEACHER_NAMES = [
  'Prof Oussama',
  'Prof Essadik',
  'Prof Yassin',
  'Prof Manoub',
  'Prof Ayoub',
  'Maître Mohssine',
  'Prof Rami',
  'Prof Latifi',
  'Prof Boumahdi',
  'Soufiane',
  'Mouhib',
  'Alae',
  'Saad',
  'Badr',
  'Assila',
  'Sifar',
  'Belhafiane',
  'Wafae',
  'Amal',
  'Chaymae',
];

const SUBJECT_CANON = {
  PC: 'Physique-Chimie',
  Maths: 'Mathématiques',
  Mathématiques: 'Mathématiques',
  SVT: 'SVT',
  Français: 'Français',
  Comptabilité: 'Comptabilité',
  'Économie générale': 'Économie générale et statistiques',
  'Économie générale et statistiques': 'Économie générale et statistiques',
  Économie: 'Économie générale et statistiques',
  Organisation: 'Organisation des Entreprises',
  'Organisation des Entreprises': 'Organisation des Entreprises',
  Philosophie: 'Philosophie',
  Arabe: 'Arabe',
  'Histoire-Géographie': 'Histoire-Géographie',
  'Éducation islamique': 'Éducation Islamique',
  'Éducation Islamique': 'Éducation Islamique',
  SI: 'SI',
  Communication: 'Communication',
};

const BAC1_COMMON_SUBJECTS = [
  { subject: 'Éducation Islamique', teacher: 'Prof Rami', fixed_amount_per_student: 70 },
  { subject: 'Histoire-Géographie', teacher: 'Prof Latifi', fixed_amount_per_student: 70 },
  { subject: 'Arabe', teacher: 'Prof Boumahdi', fixed_amount_per_student: 70 },
];

const BAC1_FRANCAIS = {
  subject: 'Français',
  teacher: 'Maître Mohssine',
  percentage: 70,
  notes: '300 DH',
};

/** @type {Record<string, { cycle: string, subjects: { subject: string, teacher: string, fixed_amount_per_student?: number, percentage?: number, notes?: string }[] }>} */
const OFFICIAL_CLASSES = {
  'Tronc commun': {
    cycle: 'lycee',
    subjects: [
      { subject: 'Physique-Chimie', teacher: 'Prof Oussama', fixed_amount_per_student: 80 },
      { subject: 'SVT', teacher: 'Prof Essadik', fixed_amount_per_student: 50 },
      { subject: 'Français', teacher: 'Prof Yassin', fixed_amount_per_student: 45 },
      { subject: 'Mathématiques', teacher: 'Prof Manoub', fixed_amount_per_student: 80 },
    ],
  },
  '3ème année collège': {
    cycle: 'college',
    subjects: [
      { subject: 'Mathématiques', teacher: 'Belhafiane', percentage: 70 },
      { subject: 'Physique-Chimie', teacher: 'Prof Ayoub', percentage: 50 },
      { subject: 'SVT', teacher: 'Amal', percentage: 60 },
      { subject: 'Français', teacher: 'Wafae', percentage: 50 },
    ],
  },
  '2ème Bac Sciences Économiques': {
    cycle: 'lycee',
    subjects: [
      { subject: 'Comptabilité', teacher: 'Alae', fixed_amount_per_student: 100 },
      { subject: 'Économie générale et statistiques', teacher: 'Saad', fixed_amount_per_student: 100 },
      { subject: 'Organisation des Entreprises', teacher: 'Badr', fixed_amount_per_student: 100 },
      { subject: 'Mathématiques', teacher: 'Prof Manoub', fixed_amount_per_student: 100 },
    ],
  },
  '2ème Bac Sciences Expérimentales': {
    cycle: 'lycee',
    subjects: [
      { subject: 'SVT', teacher: 'Mouhib', percentage: 70 },
      { subject: 'Mathématiques', teacher: 'Prof Manoub', percentage: 70 },
      { subject: 'Physique-Chimie', teacher: 'Soufiane', percentage: 60 },
    ],
  },
  '1ère Bac': {
    cycle: 'lycee',
    subjects: [
      BAC1_FRANCAIS,
      { subject: 'Mathématiques', teacher: 'Prof Manoub', percentage: 70 },
      { subject: 'Physique-Chimie', teacher: 'Assila', percentage: 60 },
      { subject: 'SI', teacher: 'Sifar', percentage: 50 },
      ...BAC1_COMMON_SUBJECTS,
    ],
  },
  Primaire: {
    cycle: 'primaire',
    subjects: [
      { subject: 'Mathématiques', teacher: 'Chaymae', percentage: 50 },
      { subject: 'Français', teacher: 'Chaymae', percentage: 50 },
      { subject: 'Arabe', teacher: 'Chaymae', percentage: 50 },
    ],
  },
  Communication: {
    cycle: 'independant',
    subjects: [{ subject: 'Communication', teacher: 'Chaymae', percentage: 50 }],
  },
};

function normalizeTeacherKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(prof|maitre)\.?\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function canonSubject(name) {
  const trimmed = String(name || '').trim();
  return SUBJECT_CANON[trimmed] || trimmed;
}

function findLevel(db, levelName, cycle) {
  const active = db
    .prepare(
      `SELECT * FROM levels WHERE name = ? AND COALESCE(is_active, 1) = 1 ORDER BY id LIMIT 1`
    )
    .get(levelName);
  if (active) return active;
  if (cycle) {
    return db.prepare(`SELECT * FROM levels WHERE cycle = ? AND name = ? LIMIT 1`).get(cycle, levelName);
  }
  return db.prepare(`SELECT * FROM levels WHERE name = ? LIMIT 1`).get(levelName);
}

function ensureLevel(db, levelName, cycle) {
  const existing = findLevel(db, levelName, cycle);
  if (existing) {
    try {
      db.prepare(`UPDATE levels SET is_active = 1 WHERE id = ? AND COALESCE(is_active, 1) = 0`).run(existing.id);
    } catch {
      /* colonne optionnelle */
    }
    if (cycle && existing.cycle !== cycle) {
      db.prepare(`UPDATE levels SET cycle = ? WHERE id = ?`).run(cycle, existing.id);
      db.prepare(`UPDATE students SET cycle = ? WHERE level_id = ?`).run(cycle, existing.id);
    }
    return findLevel(db, levelName, cycle) || existing;
  }
  db.prepare(`INSERT INTO levels (cycle, name) VALUES (?, ?)`).run(cycle, levelName);
  return findLevel(db, levelName, cycle);
}

function ratesEqual(existing, teacherId, mode, pct, fixed, notes) {
  if (!existing || existing.teacher_id !== teacherId) return false;
  if ((existing.remuneration_mode || '') !== mode) return false;
  const exPct = existing.percentage_override == null ? null : Number(existing.percentage_override);
  const nextPct = pct == null ? null : Number(pct);
  if (exPct !== nextPct) return false;
  const exFixed = existing.fixed_amount_per_student == null ? null : Number(existing.fixed_amount_per_student);
  const nextFixed = fixed == null ? null : Number(fixed);
  if (exFixed !== nextFixed) return false;
  const exNotes = existing.notes == null || existing.notes === '' ? null : String(existing.notes);
  const nextNotes = notes == null || notes === '' ? null : String(notes);
  return exNotes === nextNotes;
}

function removeTeacherFromLevels(db, teacherId, levelNames) {
  if (!teacherId || !levelNames?.length) return;
  const placeholders = levelNames.map(() => '?').join(',');
  const levels = db
    .prepare(`SELECT id FROM levels WHERE name IN (${placeholders})`)
    .all(...levelNames);
  for (const level of levels) {
    db.prepare(`DELETE FROM teacher_subjects WHERE teacher_id = ? AND level_id = ?`).run(teacherId, level.id);
  }
}

const RETIRED_LEVEL_NAMES = [
  '1ère année collège',
  '2ème année collège',
  '2ème Bac Sciences Mathématiques',
];

function deactivateRetiredCollegeLevels(db) {
  const placeholders = RETIRED_LEVEL_NAMES.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id FROM levels WHERE name IN (${placeholders})`)
    .all(...RETIRED_LEVEL_NAMES);
  for (const row of rows) {
    db.prepare(`UPDATE levels SET is_active = 0 WHERE id = ?`).run(row.id);
    db.prepare(`DELETE FROM teacher_subjects WHERE level_id = ?`).run(row.id);
  }
}

function makeTeacherSoleOnLevel(db, teacherId, levelId) {
  db.prepare(`DELETE FROM teacher_subjects WHERE level_id = ? AND teacher_id != ?`).run(levelId, teacherId);
}

function makeTeacherSoleOnSubject(db, teacherId, subjectId) {
  db.prepare(`DELETE FROM teacher_subjects WHERE subject_id = ? AND teacher_id != ?`).run(subjectId, teacherId);
}

function ensureSubject(db, name) {
  const canon = canonSubject(name);
  let row = db.prepare(`SELECT * FROM subjects WHERE name = ?`).get(canon);
  if (!row) {
    db.prepare(`INSERT INTO subjects (name) VALUES (?)`).run(canon);
    row = db.prepare(`SELECT * FROM subjects WHERE name = ?`).get(canon);
  }
  return row;
}

function teacherScore(db, teacherId) {
  const subs = db.prepare(`SELECT COUNT(*) AS c FROM subscription_subjects WHERE teacher_id = ?`).get(teacherId).c;
  const pays = db.prepare(`SELECT COUNT(*) AS c FROM teacher_payments WHERE teacher_id = ?`).get(teacherId).c;
  const assigns = db.prepare(`SELECT COUNT(*) AS c FROM teacher_subjects WHERE teacher_id = ?`).get(teacherId).c;
  return subs * 10 + pays * 5 + assigns;
}

function mergeTeacherInto(db, keeperId, loserId) {
  if (keeperId === loserId) return;
  const loserAssigns = db.prepare(`SELECT * FROM teacher_subjects WHERE teacher_id = ?`).all(loserId);
  for (const a of loserAssigns) {
    const exists = db
      .prepare(`SELECT id FROM teacher_subjects WHERE teacher_id = ? AND level_id = ? AND subject_id = ?`)
      .get(keeperId, a.level_id, a.subject_id);
    if (exists) {
      db.prepare(`DELETE FROM teacher_subjects WHERE id = ?`).run(a.id);
    } else {
      db.prepare(`UPDATE teacher_subjects SET teacher_id = ? WHERE id = ?`).run(keeperId, a.id);
    }
  }
  db.prepare(`UPDATE subscription_subjects SET teacher_id = ? WHERE teacher_id = ?`).run(keeperId, loserId);
  db.prepare(`UPDATE teacher_payments SET teacher_id = ? WHERE teacher_id = ?`).run(keeperId, loserId);
  try {
    db.prepare(`UPDATE teacher_remuneration_history SET teacher_id = ? WHERE teacher_id = ?`).run(keeperId, loserId);
  } catch {
    /* table optionnelle */
  }
  const leftover = db.prepare(`SELECT COUNT(*) AS c FROM subscription_subjects WHERE teacher_id = ?`).get(loserId).c
    + db.prepare(`SELECT COUNT(*) AS c FROM teacher_payments WHERE teacher_id = ?`).get(loserId).c;
  if (leftover > 0) {
    db.prepare(`UPDATE teachers SET status = 'inactive' WHERE id = ?`).run(loserId);
  } else {
    db.prepare(`DELETE FROM teacher_subjects WHERE teacher_id = ?`).run(loserId);
    db.prepare(`DELETE FROM teachers WHERE id = ?`).run(loserId);
  }
}

function ensureOfficialTeacher(db, officialName) {
  const key = normalizeTeacherKey(officialName);
  const all = db.prepare(`SELECT * FROM teachers`).all();
  const matches = all.filter((t) => normalizeTeacherKey(t.full_name) === key);
  if (!matches.length) {
    const r = db
      .prepare(
        `INSERT INTO teachers (full_name, remuneration_type, default_percentage, status)
         VALUES (?, 'fixed_per_student', 30, 'active')`
      )
      .run(officialName);
    return r.lastInsertRowid;
  }
  matches.sort((a, b) => teacherScore(db, b.id) - teacherScore(db, a.id));
  const keeper = matches[0];
  db.prepare(`UPDATE teachers SET full_name = ?, status = 'active' WHERE id = ?`).run(officialName, keeper.id);
  for (const extra of matches.slice(1)) {
    mergeTeacherInto(db, keeper.id, extra.id);
  }
  return keeper.id;
}

function markSubjectStoppedOnActiveClass(db, levelId, subjectId) {
  const activeRows = db
    .prepare(
      `SELECT sub.id AS subscription_id, sub.student_id
       FROM subscriptions sub
       JOIN subscription_subjects ss ON ss.subscription_id = sub.id
       WHERE sub.level_id = ? AND sub.status = 'active' AND ss.subject_id = ?`
    )
    .all(levelId, subjectId);

  const markStopped = db.prepare(
    `INSERT INTO student_subject_history (student_id, subject_id, level_id, status, ended_at, started_at)
     VALUES (?, ?, ?, 'stopped', date('now'), date('now'))
     ON CONFLICT(student_id, subject_id, level_id) DO UPDATE SET
       status = 'stopped',
       ended_at = date('now')`
  );

  for (const row of activeRows) {
    const remaining = db
      .prepare(`SELECT COUNT(*) AS c FROM subscription_subjects WHERE subscription_id = ?`)
      .get(row.subscription_id).c;
    if (remaining <= 1) continue;
    markStopped.run(row.student_id, subjectId, levelId);
    db.prepare(`DELETE FROM subscription_subjects WHERE subscription_id = ? AND subject_id = ?`).run(
      row.subscription_id,
      subjectId
    );
  }
}

function lookupRateForSlot(db, level, wanted) {
  try {
    const { getSubjectFixedRate } = require('./packPricing');
    const pack = getSubjectFixedRate(level.id, wanted.subjectRow.id);
    if (pack && Number(pack.fixed_teacher_amount) > 0) return Number(pack.fixed_teacher_amount);
  } catch {
    /* packPricing pas encore prêt au tout premier chargement */
  }
  const { resolveFixedRate } = require('./teacherRates');
  const grid = resolveFixedRate(level.name, wanted.subject);
  return grid.defined ? grid.amount : null;
}

function applyOfficialClass(db, levelName, spec, teacherIds) {
  const level = findLevel(db, levelName, spec.cycle);
  if (!level) return { skipped: levelName };

  const wanted = spec.subjects.map((s) => ({
    subject: canonSubject(s.subject),
    teacher: s.teacher,
    subjectRow: ensureSubject(db, s.subject),
    percentage: s.percentage != null ? Number(s.percentage) : null,
    fixed_amount_per_student: s.percentage != null ? null : s.fixed_amount_per_student,
    notes: s.notes || null,
  }));
  const wantedIds = new Set(wanted.map((w) => w.subjectRow.id));
  const deactivateActive = spec.deactivateUnlistedActiveSubjects === true;

  const currentLinks = db.prepare(`SELECT subject_id FROM level_subjects WHERE level_id = ?`).all(level.id);
  for (const link of currentLinks) {
    if (wantedIds.has(link.subject_id)) continue;
    const used = db
      .prepare(
        `SELECT COUNT(*) AS c FROM subscription_subjects ss
         JOIN subscriptions sub ON sub.id = ss.subscription_id
         WHERE ss.subject_id = ? AND sub.level_id = ?`
      )
      .get(link.subject_id, level.id).c;
    db.prepare(`DELETE FROM teacher_subjects WHERE level_id = ? AND subject_id = ?`).run(level.id, link.subject_id);
    db.prepare(`DELETE FROM level_subjects WHERE level_id = ? AND subject_id = ?`).run(level.id, link.subject_id);
    markSubjectStoppedOnActiveClass(db, level.id, link.subject_id);
    if (used > 0) {
      /* matière conservée en table subjects + abonnements passés — juste déliée du niveau */
    }
  }

  const insLink = db.prepare(`INSERT OR IGNORE INTO level_subjects (level_id, subject_id) VALUES (?, ?)`);
  for (const w of wanted) {
    insLink.run(level.id, w.subjectRow.id);
    const teacherId = teacherIds[w.teacher];
    if (!teacherId) continue;

    const existing = db
      .prepare(`SELECT * FROM teacher_subjects WHERE level_id = ? AND subject_id = ?`)
      .get(level.id, w.subjectRow.id);

    const usePercentage = w.percentage != null;
    let mode;
    let pct;
    let fixed;
    if (usePercentage) {
      mode = 'percentage';
      pct = w.percentage;
      fixed = null;
    } else {
      mode = 'fixed_per_student';
      pct = null;
      const lookedUp = w.fixed_amount_per_student != null ? w.fixed_amount_per_student : lookupRateForSlot(db, level, w);
      const sameTeacher = existing && existing.teacher_id === teacherId;
      const existingFixed =
        sameTeacher &&
        existing.fixed_amount_per_student != null &&
        Number(existing.fixed_amount_per_student) > 0
          ? Number(existing.fixed_amount_per_student)
          : null;
      fixed = w.fixed_amount_per_student != null ? w.fixed_amount_per_student : existingFixed != null ? existingFixed : lookedUp;
    }

    if (!ratesEqual(existing, teacherId, mode, pct, fixed, w.notes)) {
      db.prepare(`DELETE FROM teacher_subjects WHERE level_id = ? AND subject_id = ?`).run(level.id, w.subjectRow.id);
      db.prepare(
        `INSERT INTO teacher_subjects (teacher_id, level_id, subject_id, percentage_override, remuneration_mode, fixed_amount_per_student, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(teacherId, level.id, w.subjectRow.id, pct, mode, fixed, w.notes);
      try {
        const { logRemunerationChange } = require('./remunerationHistory');
        logRemunerationChange({
          level_id: level.id,
          subject_id: w.subjectRow.id,
          teacher_id: teacherId,
          remuneration_mode: mode,
          fixed_amount: fixed,
          percentage: pct,
        });
      } catch {
        /* historique optionnel */
      }
    }

    if (usePercentage) {
      db.prepare(
        `UPDATE subscription_subjects
            SET teacher_id = ?,
                remuneration_mode = 'percentage',
                teacher_percentage = ?,
                fixed_amount_per_student = NULL,
                teacher_amount = ROUND(subject_amount * ? / 100.0, 2),
                school_amount = ROUND(subject_amount - subject_amount * ? / 100.0, 2)
          WHERE subject_id = ?
            AND subscription_id IN (
              SELECT id FROM subscriptions WHERE level_id = ? AND status = 'active'
            )`
      ).run(teacherId, pct, pct, pct, w.subjectRow.id, level.id);
    } else if (fixed != null) {
      db.prepare(
        `UPDATE subscription_subjects
            SET teacher_id = ?, remuneration_mode = 'fixed_per_student', fixed_amount_per_student = ?
          WHERE subject_id = ?
            AND subscription_id IN (
              SELECT id FROM subscriptions WHERE level_id = ? AND status = 'active'
            )`
      ).run(teacherId, fixed, w.subjectRow.id, level.id);
    } else {
      db.prepare(
        `UPDATE subscription_subjects
            SET teacher_id = ?
          WHERE subject_id = ?
            AND subscription_id IN (
              SELECT id FROM subscriptions WHERE level_id = ? AND status = 'active'
            )`
      ).run(teacherId, w.subjectRow.id, level.id);
    }
  }

  if (deactivateActive && wantedIds.size) {
    const placeholders = [...wantedIds].map(() => '?').join(',');
    const leftover = db
      .prepare(
        `SELECT DISTINCT ss.subject_id
         FROM subscription_subjects ss
         JOIN subscriptions sub ON sub.id = ss.subscription_id
         WHERE sub.level_id = ? AND sub.status = 'active'
           AND ss.subject_id NOT IN (${placeholders})`
      )
      .all(level.id, ...wantedIds);
    for (const extra of leftover) {
      markSubjectStoppedOnActiveClass(db, level.id, extra.subject_id);
    }
  }

  return { level: level.name, subjects: wanted.length };
}

function applyOfficialTeacherRoster(db) {
  const teacherIds = {};
  for (const name of OFFICIAL_TEACHER_NAMES) {
    teacherIds[name] = ensureOfficialTeacher(db, name);
  }

  ensureLevel(db, 'Communication', 'independant');
  ensureLevel(db, 'Primaire', 'primaire');
  deactivateRetiredCollegeLevels(db);

  const applied = [];
  for (const [levelName, spec] of Object.entries(OFFICIAL_CLASSES)) {
    applied.push(applyOfficialClass(db, levelName, spec, teacherIds));
  }

  const chaymaeId = teacherIds.Chaymae;
  if (chaymaeId) {
    removeTeacherFromLevels(db, chaymaeId, ['1ère année collège', '2ème année collège']);
    const primaire = findLevel(db, 'Primaire', 'primaire');
    if (primaire) makeTeacherSoleOnLevel(db, chaymaeId, primaire.id);
    const communication = findLevel(db, 'Communication', 'independant');
    if (communication) makeTeacherSoleOnLevel(db, chaymaeId, communication.id);
    const commSubject = db.prepare(`SELECT id FROM subjects WHERE name = 'Communication'`).get();
    if (commSubject) makeTeacherSoleOnSubject(db, chaymaeId, commSubject.id);
  }

  const officialIds = Object.values(teacherIds);
  if (officialIds.length) {
    const placeholders = officialIds.map(() => '?').join(',');
    db.prepare(
      `UPDATE teachers SET status = 'inactive'
        WHERE status = 'active' AND id NOT IN (${placeholders})`
    ).run(...officialIds);
  }

  return { teachers: officialIds.length, classes: applied };
}

function getOfficialCatalog(db) {
  const levels = [];
  for (const [levelName, spec] of Object.entries(OFFICIAL_CLASSES)) {
    const level = findLevel(db, levelName, spec.cycle);
    if (!level) continue;
    const subjects = spec.subjects
      .map((s) => {
        const row = db.prepare(`SELECT id, name FROM subjects WHERE name = ?`).get(canonSubject(s.subject));
        return row ? { id: row.id, name: row.name } : null;
      })
      .filter(Boolean);
    levels.push({
      id: level.id,
      name: level.name,
      cycle: displayCycle(level),
      subjects,
    });
  }
  return {
    teachers: OFFICIAL_TEACHER_NAMES,
    levels,
  };
}

function officialSubjectsForLevel(db, levelId) {
  const level = db.prepare(`SELECT * FROM levels WHERE id = ?`).get(levelId);
  if (!level) return null;
  const spec = OFFICIAL_CLASSES[level.name];
  if (!spec) return null;
  return spec.subjects.map((s) => canonSubject(s.subject));
}

module.exports = {
  OFFICIAL_TEACHER_NAMES,
  OFFICIAL_CLASSES,
  SUBJECT_CANON,
  normalizeTeacherKey,
  canonSubject,
  applyOfficialTeacherRoster,
  getOfficialCatalog,
  officialSubjectsForLevel,
  ensureOfficialTeacher,
  RETIRED_LEVEL_NAMES,
  deactivateRetiredCollegeLevels,
};
