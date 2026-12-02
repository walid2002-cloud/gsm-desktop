const { db } = require('../db/database');

/**
 * Reconstruit l'évolution des effectifs à partir des dates d'inscription
 * et de désactivation — pas uniquement le stock actuel.
 */

function monthEnd(year, monthIndex) {
  const last = new Date(year, monthIndex + 1, 0).getDate();
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

function monthStart(year, monthIndex) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;
}

function addMonths(year, monthIndex, n) {
  const d = new Date(year, monthIndex + n, 1);
  return { year: d.getFullYear(), monthIndex: d.getMonth() };
}

const RANGE_MONTHS = {
  month: 1,
  quarter: 3,
  '6m': 6,
  year: 12,
};

function countActiveOn(dateStr, filters = {}) {
  const params = [dateStr, dateStr];
  let sql = `
    SELECT COUNT(*) AS c FROM students s
    WHERE date(COALESCE(s.enrollment_date, s.created_at)) <= date(?)
      AND (
        s.deactivated_at IS NULL
        OR date(s.deactivated_at) > date(?)
      )
  `;
  if (filters.level_id) {
    sql += ` AND s.level_id = ?`;
    params.push(Number(filters.level_id));
  }
  if (filters.cycle) {
    sql += ` AND EXISTS (SELECT 1 FROM levels l WHERE l.id = s.level_id AND l.cycle = ?)`;
    params.push(filters.cycle);
  }
  if (filters.subject_id) {
    sql += ` AND EXISTS (
      SELECT 1 FROM subscriptions sub
      JOIN subscription_subjects ss ON ss.subscription_id = sub.id
      WHERE sub.student_id = s.id AND ss.subject_id = ?
    )`;
    params.push(Number(filters.subject_id));
  }
  return db.prepare(sql).get(...params).c;
}

function getStudentEvolution({ range = '6m', level_id, cycle, subject_id } = {}) {
  const months = RANGE_MONTHS[range] || RANGE_MONTHS['6m'];
  const now = new Date();
  const points = [];
  const filters = { level_id, cycle, subject_id };

  for (let i = months - 1; i >= 0; i -= 1) {
    const { year, monthIndex } = addMonths(now.getFullYear(), now.getMonth(), -i);
    const start = monthStart(year, monthIndex);
    const end = i === 0 ? now.toISOString().slice(0, 10) : monthEnd(year, monthIndex);
    const count = countActiveOn(end, filters);
    const extra = [];
    let extraSql = '';
    if (level_id) {
      extraSql += ` AND level_id = ?`;
      extra.push(Number(level_id));
    }
    if (cycle) {
      extraSql += ` AND EXISTS (SELECT 1 FROM levels l WHERE l.id = students.level_id AND l.cycle = ?)`;
      extra.push(cycle);
    }
    const enrolled = db
      .prepare(
        `SELECT COUNT(*) AS c FROM students
         WHERE date(COALESCE(enrollment_date, created_at)) BETWEEN date(?) AND date(?)${extraSql}`
      )
      .get(start, end, ...extra).c;
    const departed = db
      .prepare(
        `SELECT COUNT(*) AS c FROM students
         WHERE deactivated_at IS NOT NULL
           AND date(deactivated_at) BETWEEN date(?) AND date(?)${extraSql}`
      )
      .get(start, end, ...extra).c;

    points.push({
      period: `${year}-${String(monthIndex + 1).padStart(2, '0')}`,
      count,
      enrolled,
      departed,
    });
  }

  const first = points[0]?.count || 0;
  const last = points[points.length - 1]?.count || 0;
  const delta = last - first;
  const delta_pct = first > 0 ? Math.round((delta / first) * 1000) / 10 : last > 0 ? 100 : 0;

  return {
    range,
    points,
    current: last,
    delta,
    delta_pct,
    enrolled_this_month: points[points.length - 1]?.enrolled || 0,
    departed_this_month: points[points.length - 1]?.departed || 0,
  };
}

module.exports = { getStudentEvolution, countActiveOn };
