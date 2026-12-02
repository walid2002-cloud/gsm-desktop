const PLACEHOLDER_LIKE = '%Filière à préciser%';

function isPlaceholderLevelName(name) {
  return typeof name === 'string' && name.includes('Filière à préciser');
}

function isUsableLevel(level) {
  if (!level) return false;
  if (isPlaceholderLevelName(level.name)) return false;
  return level.is_active === undefined || level.is_active === null || Number(level.is_active) === 1;
}

function listActiveLevels(dbConn) {
  return dbConn
    .prepare(
      `SELECT * FROM levels
       WHERE COALESCE(is_active, 1) = 1 AND name NOT LIKE ?
       ORDER BY cycle, id`
    )
    .all(PLACEHOLDER_LIKE);
}

function listActiveLevelsBrief(dbConn) {
  return dbConn
    .prepare(
      `SELECT id, name, cycle FROM levels
       WHERE COALESCE(is_active, 1) = 1 AND name NOT LIKE ?
       ORDER BY name`
    )
    .all(PLACEHOLDER_LIKE);
}

function getLevelIfUsable(dbConn, levelId) {
  const row = dbConn.prepare(`SELECT * FROM levels WHERE id = ?`).get(levelId);
  return isUsableLevel(row) ? row : null;
}

/** Masque définitivement les niveaux temporaires (conservés en base pour l'historique). */
function hidePlaceholderLevels(dbConn) {
  dbConn.prepare(`UPDATE levels SET is_active = 0 WHERE name LIKE ?`).run(PLACEHOLDER_LIKE);
  const ids = dbConn.prepare(`SELECT id FROM levels WHERE name LIKE ?`).all(PLACEHOLDER_LIKE);
  for (const { id } of ids) {
    dbConn.prepare(`DELETE FROM pricing_pack_levels WHERE level_id = ?`).run(id);
  }
  return ids.length;
}

function countActiveStudentsOnPlaceholders(dbConn) {
  return dbConn
    .prepare(
      `SELECT COUNT(*) AS c FROM students s
       JOIN levels l ON l.id = s.level_id
       WHERE s.status = 'active' AND l.name LIKE ?`
    )
    .get(PLACEHOLDER_LIKE).c;
}

function countActiveSubscriptionsOnPlaceholders(dbConn) {
  return dbConn
    .prepare(
      `SELECT COUNT(*) AS c FROM subscriptions sub
       JOIN levels l ON l.id = sub.level_id
       JOIN students s ON s.id = sub.student_id
       WHERE sub.status = 'active' AND s.status = 'active' AND l.name LIKE ?`
    )
    .get(PLACEHOLDER_LIKE).c;
}

module.exports = {
  PLACEHOLDER_LIKE,
  isPlaceholderLevelName,
  isUsableLevel,
  listActiveLevels,
  listActiveLevelsBrief,
  getLevelIfUsable,
  hidePlaceholderLevels,
  countActiveStudentsOnPlaceholders,
  countActiveSubscriptionsOnPlaceholders,
};
