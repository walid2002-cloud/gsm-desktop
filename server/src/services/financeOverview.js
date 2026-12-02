const { db } = require('../db/database');
const { roundMoney } = require('./money');
const { getClassSynthesis } = require('./classAnalytics');
const { listActiveLevels } = require('./activeLevels');
const { emptyCycleBuckets, displayCycle, INDEPENDENT_CYCLE } = require('./cycles');

function monthBounds(monthStr) {
  const m = monthStr.slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  const lastDay = new Date(y, mo, 0).getDate();
  return { monthStart: `${m}-01`, monthEnd: `${m}-${String(lastDay).padStart(2, '0')}` };
}

/**
 * Synthèse mensuelle globale + par classe (niveau).
 */
function getMonthlyFinanceOverview(monthStr) {
  const month = monthStr.slice(0, 7);
  const levels = listActiveLevels(db);

  const summary = {
    expected_total: 0,
    collected_total: 0,
    remaining_total: 0,
    collection_rate: 0,
    students_total: 0,
    students_paid: 0,
    students_late: 0,
    students_unpaid: 0,
    students_partial: 0,
    teacher_share_total: 0,
    school_share_total: 0,
  };

  const cycles = emptyCycleBuckets();

  for (const level of levels) {
    const synth = getClassSynthesis(level.id, month);
    const independent = displayCycle(level) === INDEPENDENT_CYCLE;
    if (!synth || (synth.summary.total_students === 0 && !independent)) continue;

    const s = synth.summary;
    summary.expected_total += s.expected_total;
    summary.collected_total += s.collected_total;
    summary.remaining_total += s.remaining_total;
    summary.students_total += s.total_students;
    summary.students_paid += s.paid_students;
    summary.students_late += s.late_students;
    summary.students_unpaid += s.unpaid_students;
    summary.students_partial += s.partial_students || 0;
    summary.teacher_share_total += s.teacher_share_total || 0;
    summary.school_share_total += s.school_share_total || 0;

    const teacherCount = db
      .prepare(
        `SELECT COUNT(DISTINCT teacher_id) AS c FROM teacher_subjects
         WHERE level_id = ? AND teacher_id IS NOT NULL`
      )
      .get(level.id).c;
    const subjectCount = db
      .prepare(`SELECT COUNT(*) AS c FROM level_subjects WHERE level_id = ?`)
      .get(level.id).c;

    const row = {
      level_id: level.id,
      level_name: level.name,
      cycle: displayCycle(level),
      subject_count: subjectCount,
      teacher_count: teacherCount,
      ...s,
    };

    const cycleKey = displayCycle(level);
    if (cycles[cycleKey]) cycles[cycleKey].push(row);
  }

  summary.expected_total = roundMoney(summary.expected_total);
  summary.collected_total = roundMoney(summary.collected_total);
  summary.remaining_total = roundMoney(summary.remaining_total);
  summary.teacher_share_total = roundMoney(summary.teacher_share_total);
  summary.school_share_total = roundMoney(summary.school_share_total);
  summary.collection_rate =
    summary.expected_total > 0
      ? roundMoney((summary.collected_total / summary.expected_total) * 100)
      : 0;

  return { month, summary, cycles };
}

/**
 * Liste des niveaux pour navigation professeurs (par cycle).
 */
function getTeachersLevelsOverview() {
  const levels = listActiveLevels(db);
  const cycles = emptyCycleBuckets();

  for (const level of levels) {
    const subjectCount = db
      .prepare(`SELECT COUNT(*) AS c FROM level_subjects WHERE level_id = ?`)
      .get(level.id).c;
    if (subjectCount === 0) continue;

    const teacherCount = db
      .prepare(
        `SELECT COUNT(DISTINCT teacher_id) AS c FROM teacher_subjects
         WHERE level_id = ? AND teacher_id IS NOT NULL`
      )
      .get(level.id).c;

    const studentCount = db
      .prepare(
        `SELECT COUNT(DISTINCT s.id) AS c FROM students s
         JOIN subscriptions sub ON sub.student_id = s.id AND sub.status = 'active'
         WHERE s.level_id = ? AND s.status = 'active'`
      )
      .get(level.id).c;

    const row = {
      level_id: level.id,
      level_name: level.name,
      cycle: displayCycle(level),
      subject_count: subjectCount,
      teacher_count: teacherCount,
      student_count: studentCount,
    };

    const cycleKey = displayCycle(level);
    if (cycles[cycleKey]) cycles[cycleKey].push(row);
  }

  return { cycles };
}

module.exports = { getMonthlyFinanceOverview, getTeachersLevelsOverview, monthBounds };
