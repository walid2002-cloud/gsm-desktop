const { db } = require('../db/database');

function logRemunerationChange({ level_id, subject_id, teacher_id, remuneration_mode, fixed_amount, percentage, userId }) {
  db.prepare(
    `UPDATE teacher_remuneration_history SET valid_to = date('now')
     WHERE level_id = ? AND subject_id = ? AND teacher_id = ? AND valid_to IS NULL`
  ).run(level_id, subject_id, teacher_id);

  db.prepare(
    `INSERT INTO teacher_remuneration_history
     (level_id, subject_id, teacher_id, remuneration_mode, fixed_amount, percentage, valid_from, created_by)
     VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)`
  ).run(
    level_id,
    subject_id,
    teacher_id,
    remuneration_mode,
    fixed_amount ?? null,
    percentage ?? null,
    userId || null
  );
}

function getRateAtDate(levelId, subjectId, teacherId, dateStr) {
  const row = db
    .prepare(
      `SELECT * FROM teacher_remuneration_history
       WHERE level_id = ? AND subject_id = ? AND teacher_id = ?
         AND date(valid_from) <= date(?)
         AND (valid_to IS NULL OR date(valid_to) >= date(?))
       ORDER BY valid_from DESC LIMIT 1`
    )
    .get(levelId, subjectId, teacherId, dateStr, dateStr);
  return row;
}

module.exports = { logRemunerationChange, getRateAtDate };
