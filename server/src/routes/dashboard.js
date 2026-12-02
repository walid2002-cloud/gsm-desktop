const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { schoolShareForPeriod } = require('../services/revenue');
const { buildAlertsSnapshot, todayStr } = require('../services/alertService');
const { roundMoney } = require('../services/money');
const { getOverdueStudents, lateStudentsSummary } = require('../services/lateStudents');

const router = express.Router();
router.use(authMiddleware);

router.get('/', (req, res) => {
  const today = todayStr();
  const alertSnapshot = buildAlertsSnapshot(db, today);
  const startOfMonth = today.slice(0, 7) + '-01';
  const activeStudents = db.prepare(`SELECT COUNT(*) AS c FROM students WHERE status = 'active'`).get().c;
  const overdueStudents = getOverdueStudents(db, today, alertSnapshot);
  const late = overdueStudents.length;
  const expiring = db
    .prepare(
      `SELECT COUNT(*) AS c FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       WHERE sub.status = 'active' AND s.status = 'active'
         AND date(sub.due_date) BETWEEN date(?) AND date(?, '+3 days')`
    )
    .get(today, today).c;

  const recentStudents = db
    .prepare(
      `SELECT id, full_name, created_at FROM students WHERE status = 'active' ORDER BY created_at DESC LIMIT 5`
    )
    .all();

  const enrolledThisMonth = db
    .prepare(
      `SELECT COUNT(*) AS c FROM students
       WHERE status = 'active'
         AND date(COALESCE(enrollment_date, created_at)) >= date(?)`
    )
    .get(startOfMonth).c;
  const paymentsTodayCount = db
    .prepare(`SELECT COUNT(*) AS c FROM payments WHERE date(payment_date) = date(?)`)
    .get(today).c;
  const paymentsTodayAmount = roundMoney(
    db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE date(payment_date) = date(?)`).get(today).s || 0
  );
  const dueTodayCount = alertSnapshot.summary.dueToday;

  const expectedThisMonth = db
    .prepare(
      `SELECT COALESCE(SUM(total_price),0) AS s FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       WHERE sub.status = 'active' AND s.status = 'active'`
    )
    .get().s;

  const base = {
    activeStudents,
    lateCount: late,
    expiringSoon: expiring,
    dueTodayCount,
    recentStudents,
    enrolledThisMonth,
    paymentsTodayCount,
    paymentsTodayAmount,
    expectedThisMonth: roundMoney(expectedThisMonth),
  };

  if (req.user.role === 'SECRETAIRE') {
    return res.json({ role: 'SECRETAIRE', ...base });
  }

  const paymentsToday = db
    .prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE date(payment_date) = date(?)`)
    .get(today).s;
  const monthPay = db
    .prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE date(payment_date) >= date(?)`)
    .get(startOfMonth).s;
  const rev = schoolShareForPeriod(startOfMonth, today);
  const { getTeacherPaymentSummary } = require('../services/teacherStats');
  const { getMonthlyFinanceOverview } = require('../services/financeOverview');
  const teacherSummary = getTeacherPaymentSummary(today.slice(0, 7));
  const teacherPayroll = teacherSummary.stats;
  const monthFinance = getMonthlyFinanceOverview(today.slice(0, 7));

  const departedThisMonth = db
    .prepare(
      `SELECT COUNT(*) AS c FROM students
       WHERE deactivated_at IS NOT NULL AND date(deactivated_at) >= date(?)`
    )
    .get(startOfMonth).c;

  const remainingToCollect = monthFinance.summary.remaining_total;

  const byLevelStudents = db
    .prepare(
      `SELECT l.name AS level_name, COUNT(DISTINCT s.id) AS count
       FROM students s JOIN levels l ON l.id = s.level_id
       WHERE s.status = 'active' GROUP BY l.id ORDER BY count DESC LIMIT 8`
    )
    .all();

  const dailyCollections = db
    .prepare(
      `SELECT date(payment_date) AS day, COALESCE(SUM(amount),0) AS total
       FROM payments WHERE date(payment_date) >= date(?, '-14 days')
       GROUP BY date(payment_date) ORDER BY day`
    )
    .all(today);

  res.json({
    role: 'ADMIN',
    ...base,
    paymentsToday,
    monthCollected: monthPay,
    estimatedSchoolShareMonth: rev.school,
    estimatedTeacherShareMonth: rev.teachers,
    outstandingTeacherPayments: teacherSummary.summary.remaining_total,
    teacherPayroll,
    benefitEstimateMonth: rev.school,
    remainingToCollect: roundMoney(remainingToCollect),
    byLevelStudents,
    dailyCollections,
    departedThisMonth,
    enrolledThisMonth,
  });
});

router.get('/student-evolution', requireRole('ADMIN'), (req, res) => {
  const { getStudentEvolution } = require('../services/studentEvolution');
  res.json(
    getStudentEvolution({
      range: req.query.range || '6m',
      level_id: req.query.level_id,
      cycle: req.query.cycle,
      subject_id: req.query.subject_id,
    })
  );
});

router.get('/by-level', requireRole('ADMIN'), (req, res) => {
  const { from, to } = req.query;
  const f = from || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const t = to || new Date().toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT l.name AS level_name, COALESCE(SUM(p.amount),0) AS total
       FROM payments p
       JOIN subscriptions sub ON sub.id = p.subscription_id
       JOIN levels l ON l.id = sub.level_id
       WHERE date(p.payment_date) BETWEEN date(?) AND date(?)
       GROUP BY l.id
       ORDER BY total DESC`
    )
    .all(f, t);
  res.json({ from: f, to: t, byLevel: rows });
});

// Consultable par la secrétaire : relancer les retardataires fait partie de ses tâches.
router.get('/late-students', (req, res) => {
  const today = todayStr();
  const students = getOverdueStudents(db, today);
  res.json({ today, summary: lateStudentsSummary(students), students });
});

module.exports = router;
