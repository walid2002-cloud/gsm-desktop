const { db } = require('../db/database');
const { listActiveLevels, getLevelIfUsable } = require('./activeLevels');
const { getPaymentAlertStatus, countOverdue, todayStr } = require('./alertService');

const { CYCLE_LABELS, CYCLE_ORDER, displayCycle } = require('./cycles');

function getCountsByLevel(dbConn, today) {
  const students = dbConn
    .prepare(
      `SELECT s.level_id, s.id AS student_id,
              sub.id AS subscription_id, sub.total_price, sub.due_date,
              sub.billing_period_start, sub.start_date, sub.status AS sub_status
       FROM students s
       LEFT JOIN subscriptions sub ON sub.id = (
         SELECT id FROM subscriptions
         WHERE student_id = s.id AND status = 'active'
         ORDER BY created_at DESC, id DESC
         LIMIT 1
       )
       WHERE s.status = 'active'`
    )
    .all();

  const byLevel = {};
  for (const row of students) {
    if (!byLevel[row.level_id]) {
      byLevel[row.level_id] = { student_count: 0, paid_count: 0, late_count: 0, watch_count: 0, no_sub_count: 0 };
    }
    const bucket = byLevel[row.level_id];
    bucket.student_count++;
    if (!row.subscription_id) {
      bucket.no_sub_count++;
      continue;
    }
    const st = getPaymentAlertStatus({ ...row, id: row.subscription_id }, today, dbConn);
    if (st.status === 'paid' || st.alertStatus === 'paid') bucket.paid_count++;
    else if (st.status === 'overdue' || st.alertStatus === 'late') bucket.late_count++;
    else bucket.watch_count++;
  }
  return byLevel;
}

function levelStats(countMap, level) {
  const c = countMap[level.id] || {};
  return {
    id: level.id,
    name: level.name,
    cycle: displayCycle(level),
    student_count: Number(c.student_count || 0),
    paid_count: Number(c.paid_count || 0),
    late_count: Number(c.late_count || 0),
    watch_count: Number(c.watch_count || 0),
    no_sub_count: Number(c.no_sub_count || 0),
  };
}

function getStudentsOverview(dbConn = db) {
  const today = todayStr();
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const totalActive = dbConn.prepare(`SELECT COUNT(*) AS c FROM students WHERE status = 'active'`).get().c;
  const enrolledThisMonth = dbConn
    .prepare(
      `SELECT COUNT(*) AS c FROM students
       WHERE status = 'active' AND date(COALESCE(enrollment_date, created_at)) >= date(?)`
    )
    .get(monthStart).c;
  const overdueCount = countOverdue(dbConn, today);

  const levels = listActiveLevels(dbConn);
  const countMap = getCountsByLevel(dbConn, today);

  const activeClasses = levels.filter((l) => (countMap[l.id]?.student_count || 0) > 0).length;

  const cycles = CYCLE_ORDER.map((cycleId) => {
    const cycleLevels = levels
      .filter((l) => displayCycle(l) === cycleId)
      .map((lev) => levelStats(countMap, lev));
    const studentCount = cycleLevels.reduce((sum, l) => sum + l.student_count, 0);

    return {
      id: cycleId,
      label: CYCLE_LABELS[cycleId],
      student_count: studentCount,
      level_count: cycleLevels.length,
      levels: cycleLevels,
    };
  }).filter((c) => c.level_count > 0);

  return {
    total_active: totalActive,
    enrolled_this_month: enrolledThisMonth,
    overdue_count: overdueCount,
    active_classes: activeClasses,
    cycles,
  };
}

function getLevelDetail(levelId, dbConn = db) {
  const today = todayStr();
  const level = getLevelIfUsable(dbConn, levelId);
  if (!level) return null;

  const students = dbConn
    .prepare(
      `SELECT s.*, l.name AS level_name,
        ls.id AS active_subscription_id,
        ls.total_price AS subscription_total,
        ls.payment_status AS subscription_payment_status,
        ls.due_date AS subscription_due,
        ls.billing_period_start,
        ls.start_date AS subscription_start,
        agg.subject_names
       FROM students s
       JOIN levels l ON l.id = s.level_id
       LEFT JOIN subscriptions ls ON ls.id = (
         SELECT id FROM subscriptions
         WHERE student_id = s.id AND status = 'active'
         ORDER BY created_at DESC, id DESC
         LIMIT 1
       )
       LEFT JOIN (
         SELECT ss.subscription_id,
                GROUP_CONCAT(DISTINCT subj.name) AS subject_names
         FROM subscription_subjects ss
         JOIN subjects subj ON subj.id = ss.subject_id
         GROUP BY ss.subscription_id
       ) agg ON agg.subscription_id = ls.id
       WHERE s.status = 'active' AND s.level_id = ?
       ORDER BY s.full_name COLLATE NOCASE`
    )
    .all(levelId);

  let paid = 0;
  let late = 0;
  let watch = 0;
  let noSub = 0;

  for (const s of students) {
    if (!s.active_subscription_id) noSub++;
    else {
      const st = getPaymentAlertStatus(
        {
          id: s.active_subscription_id,
          total_price: s.subscription_total,
          due_date: s.subscription_due,
          billing_period_start: s.billing_period_start,
          start_date: s.subscription_start,
        },
        today,
        dbConn
      );
      if (st.alertStatus === 'paid') paid++;
      else if (st.alertStatus === 'late' || st.status === 'overdue') late++;
      else watch++;
    }
  }

  const subjects = dbConn
    .prepare(
      `SELECT subj.name FROM level_subjects ls
       JOIN subjects subj ON subj.id = ls.subject_id
       WHERE ls.level_id = ?
       ORDER BY subj.name`
    )
    .all(levelId)
    .map((r) => r.name);

  const teachersCount =
    dbConn
      .prepare(
        `SELECT COUNT(DISTINCT teacher_id) AS c FROM teacher_subjects
         WHERE level_id = ? AND teacher_id IS NOT NULL`
      )
      .get(levelId).c || 0;

  return {
    level: {
      id: level.id,
      name: level.name,
      cycle: displayCycle(level),
    },
    summary: {
      total: students.length,
      paid,
      late,
      watch,
      no_subscription: noSub,
    },
    subjects,
    teachers_count: teachersCount,
    students,
  };
}

module.exports = { getStudentsOverview, getLevelDetail, CYCLE_LABELS };
