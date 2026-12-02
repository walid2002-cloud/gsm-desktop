#!/usr/bin/env node
/**
 * Complète le dataset démo avec ~24 mois d'historique réaliste.
 * Conserve élèves, professeurs, inscriptions — régénère paiements, reçus, paie profs.
 *
 * Usage: npm run seed:history
 */
const { db } = require('../server/src/db/database');
const { resolveFixedRate, normalizeSubject } = require('../server/src/services/teacherRates');
const { logRemunerationChange } = require('../server/src/services/remunerationHistory');
const { roundMoney } = require('../server/src/services/money');
const { formatDate, addMonthsToDateStr } = require('../server/src/services/firstPaymentSchedule');
const { refreshMonthlyStatuses } = require('../server/src/services/monthlyBilling');
const { teacherPayrollSynthesis } = require('../server/src/services/teacherPayroll');
const { monthToPeriod, monthlyPayrollByTeacher } = require('../server/src/services/teacherStats');
const { schoolShareForPeriod } = require('../server/src/services/revenue');
const { refuseDemoSeed } = require('./refuse-demo-seed.cjs');

const HISTORY_MONTHS = 25;
const PAY_DAYS = [1, 3, 5, 8, 10, 15, 20, 25];
const METHODS = ['especes', 'especes', 'especes', 'virement', 'cheque'];

const stats = {
  payments: 0,
  receipts: 0,
  teacher_payments: 0,
  rates_defined: 0,
  rates_missing: 0,
  archived_students: 0,
  history_rows: 0,
};

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function monthKey(d = new Date()) {
  return d.toISOString().slice(0, 7);
}

function monthKeyAdd(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthRange(fromYm, toYm) {
  const out = [];
  let cur = fromYm;
  while (cur <= toYm) {
    out.push(cur);
    cur = monthKeyAdd(cur, 1);
  }
  return out;
}

function lastDayOfMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

function dateInMonth(ym, day, seed) {
  const last = lastDayOfMonth(ym);
  const d = Math.min(Math.max(1, day), last);
  return `${ym}-${String(d).padStart(2, '0')}`;
}

function hashSeed(...parts) {
  let h = 2166136261;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pick(arr, seed) {
  return arr[seed % arr.length];
}

function getAdminUserId() {
  return db.prepare(`SELECT id FROM users WHERE role = 'ADMIN' AND status = 'active' LIMIT 1`).get()?.id || null;
}

/* ── Tarifs prof (réutilise la logique seed-teachers) ── */

const TEACHER_POOL = [
  { full_name: 'Ahmed El Mansouri', phone: '0662000001', email: 'ahmed.mansouri@gsm-demo.ma', subjects: ['Mathématiques'] },
  { full_name: 'Youssef Amrani', phone: '0662000002', email: 'youssef.amrani@gsm-demo.ma', subjects: ['Physique-Chimie'] },
  { full_name: 'Karim Berrada', phone: '0662000003', email: 'karim.berrada@gsm-demo.ma', subjects: ['Philosophie'] },
  { full_name: 'Salma Idrissi', phone: '0662000004', email: 'salma.idrissi@gsm-demo.ma', subjects: ['Anglais'] },
  { full_name: 'Mehdi Alaoui', phone: '0662000005', email: 'mehdi.alaoui@gsm-demo.ma', subjects: ['Français'] },
  { full_name: 'Nabil Tazi', phone: '0662000006', email: 'nabil.tazi@gsm-demo.ma', subjects: ['Organisation des Entreprises', 'Économie générale et statistiques'] },
  { full_name: 'Imane Bennani', phone: '0662000007', email: 'imane.bennani@gsm-demo.ma', subjects: ['SVT'] },
  { full_name: 'Rachid El Fassi', phone: '0662000008', email: 'rachid.fassi@gsm-demo.ma', subjects: ['Comptabilité'] },
  { full_name: 'Othmane Benjelloun', phone: '0662000009', email: 'othmane.benjelloun@gsm-demo.ma', subjects: ['Économie générale et statistiques'] },
  { full_name: 'Sara Ouazzani', phone: '0662000010', email: 'sara.ouazzani@gsm-demo.ma', subjects: ['Anglais', 'Français'] },
  { full_name: 'Hicham Lahlou', phone: '0662000011', email: 'hicham.lahlou@gsm-demo.ma', subjects: ['Éducation Islamique'] },
  { full_name: 'Lina Chraibi', phone: '0662000012', email: 'lina.chraibi@gsm-demo.ma', subjects: ['Arabe', 'Histoire-Géographie'] },
  { full_name: 'Adil Bennis', phone: '0662000013', email: 'adil.bennis@gsm-demo.ma', subjects: ['Mathématiques', 'Physique-Chimie'] },
  { full_name: 'Kawtar Mansouri', phone: '0662000014', email: 'kawtar.mansouri@gsm-demo.ma', subjects: ['SVT', 'Français'] },
  { full_name: 'Zakaria Amrani', phone: '0662000015', email: 'zakaria.amrani@gsm-demo.ma', subjects: ['Philosophie', 'Anglais'] },
];

const teacherIdCache = new Map();

function teacherForSubject(subjectName) {
  const norm = normalizeSubject(subjectName);
  for (const t of TEACHER_POOL) {
    if (t.subjects.some((s) => normalizeSubject(s) === norm)) return t;
  }
  return TEACHER_POOL[subjectName.length % TEACHER_POOL.length];
}

function findOrCreateTeacher(def) {
  if (teacherIdCache.has(def.full_name)) return teacherIdCache.get(def.full_name);
  const byName = db
    .prepare(`SELECT id FROM teachers WHERE lower(trim(full_name)) = lower(trim(?)) AND status = 'active'`)
    .get(def.full_name);
  if (byName) {
    teacherIdCache.set(def.full_name, byName.id);
    return byName.id;
  }
  const alt = db
    .prepare(`SELECT id FROM teachers WHERE phone = ? AND status = 'active'`)
    .get(def.phone);
  if (alt) {
    teacherIdCache.set(def.full_name, alt.id);
    return alt.id;
  }
  const r = db
    .prepare(
      `INSERT INTO teachers (full_name, phone, email, remuneration_type, default_percentage, status)
       VALUES (?, ?, ?, 'percentage', 30, 'active')`
    )
    .run(def.full_name, def.phone, def.email);
  const id = Number(r.lastInsertRowid);
  teacherIdCache.set(def.full_name, id);
  return id;
}

function getRequiredLevelSubjects() {
  const used = db
    .prepare(
      `SELECT DISTINCT sub.level_id, ss.subject_id, l.name AS level_name, s.name AS subject_name
       FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id AND sub.status = 'active'
       JOIN students st ON st.id = sub.student_id AND st.status = 'active'
       JOIN levels l ON l.id = sub.level_id
       JOIN subjects s ON s.id = ss.subject_id`
    )
    .all();
  const authorized = db
    .prepare(
      `SELECT DISTINCT ls.level_id, ls.subject_id, l.name AS level_name, s.name AS subject_name
       FROM level_subjects ls
       JOIN levels l ON l.id = ls.level_id
       JOIN subjects s ON s.id = ls.subject_id
       WHERE EXISTS (SELECT 1 FROM students st WHERE st.level_id = ls.level_id AND st.status = 'active')`
    )
    .all();
  const map = new Map();
  for (const row of [...used, ...authorized]) map.set(`${row.level_id}|${row.subject_id}`, row);
  return [...map.values()];
}

function completeTeacherRates(adminId) {
  for (const row of getRequiredLevelSubjects()) {
    const { amount, defined } = resolveFixedRate(row.level_name, row.subject_name);
    const teacherId = findOrCreateTeacher(teacherForSubject(row.subject_name));
    const existing = db
      .prepare(`SELECT * FROM teacher_subjects WHERE level_id = ? AND subject_id = ? LIMIT 1`)
      .get(row.level_id, row.subject_id);
    const fixed = defined && amount != null ? amount : null;
    if (existing) {
      db.prepare(
        `UPDATE teacher_subjects SET teacher_id = ?, remuneration_mode = 'fixed_per_student',
         fixed_amount_per_student = ?, percentage_override = NULL WHERE level_id = ? AND subject_id = ?`
      ).run(teacherId, fixed, row.level_id, row.subject_id);
    } else {
      db.prepare(
        `INSERT INTO teacher_subjects (teacher_id, level_id, subject_id, remuneration_mode, fixed_amount_per_student)
         VALUES (?, ?, ?, 'fixed_per_student', ?)`
      ).run(teacherId, row.level_id, row.subject_id, fixed);
      logRemunerationChange({
        level_id: row.level_id,
        subject_id: row.subject_id,
        teacher_id: teacherId,
        remuneration_mode: 'fixed_per_student',
        fixed_amount: fixed,
        percentage: null,
        userId: adminId,
      });
    }
    if (defined && fixed > 0) stats.rates_defined++;
    else stats.rates_missing++;
  }

  const lines = db
    .prepare(
      `SELECT ss.id, ss.subscription_id, ss.subject_id, ss.subject_amount,
              sub.level_id, sub.total_price, sub.normal_reference_price
       FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id
       WHERE sub.status = 'active'`
    )
    .all();
  const upd = db.prepare(
    `UPDATE subscription_subjects SET teacher_id = ?, remuneration_mode = 'fixed_per_student',
     fixed_amount_per_student = ?, teacher_amount = ?, teacher_percentage = 0, school_amount = ? WHERE id = ?`
  );
  for (const line of lines) {
    const ts = db
      .prepare(`SELECT * FROM teacher_subjects WHERE level_id = ? AND subject_id = ? LIMIT 1`)
      .get(line.level_id, line.subject_id);
    if (!ts?.teacher_id) continue;
    const ref = Number(line.normal_reference_price) || Number(line.total_price) || 1;
    const discountRatio = ref > 0 ? Number(line.total_price) / ref : 1;
    const baseFixed = ts.fixed_amount_per_student != null ? Number(ts.fixed_amount_per_student) : 0;
    const fixedSnapshot = baseFixed > 0 ? roundMoney(baseFixed * discountRatio) : 0;
    const subjectAmount = roundMoney(Number(line.subject_amount) || 0);
    upd.run(ts.teacher_id, fixedSnapshot, fixedSnapshot, roundMoney(Math.max(0, subjectAmount - fixedSnapshot)), line.id);
  }
}

function countMissingRates() {
  const rows = db
    .prepare(
      `SELECT ts.*, l.name AS level_name, s.name AS subject_name
       FROM teacher_subjects ts
       JOIN levels l ON l.id = ts.level_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE ts.remuneration_mode = 'fixed_per_student'
         AND (ts.fixed_amount_per_student IS NULL OR ts.fixed_amount_per_student <= 0)`
    )
    .all();
  return rows.length;
}

/* ── Paiements & reçus ── */

function initReceiptCounters() {
  const counters = {};
  const rows = db
    .prepare(
      `SELECT receipt_number FROM receipts ORDER BY id`
    )
    .all();
  for (const r of rows) {
    const m = r.receipt_number.match(/^GSM-(\d{4})-(\d+)$/);
    if (m) counters[m[1]] = Math.max(counters[m[1]] || 0, parseInt(m[2], 10));
  }
  return counters;
}

function nextReceiptNumber(counters, paymentDate) {
  const year = paymentDate.slice(0, 4);
  counters[year] = (counters[year] || 0) + 1;
  return `GSM-${year}-${String(counters[year]).padStart(4, '0')}`;
}

function scenarioForMonth(subId, ym, isCurrent) {
  const h = hashSeed(subId, ym) % 100;
  if (isCurrent) return null;
  if (h < 72) return 'full';
  if (h < 82) return 'late';
  if (h < 92) return 'partial';
  return 'skip';
}

function currentMonthScenario(subId, index, total) {
  const ratio = index / total;
  if (ratio < 0.65) return 'paid';
  if (ratio < 0.75) return 'paid_today';
  if (ratio < 0.85) return 'partial';
  if (ratio < 0.93) return 'late';
  return 'upcoming';
}

function clearFinancialData() {
  db.exec(`DELETE FROM receipts`);
  db.exec(`DELETE FROM payments`);
  db.exec(`DELETE FROM teacher_payments`);
}

function staggerEnrollments(today, historyStartYm) {
  const subs = db
    .prepare(
      `SELECT sub.id, sub.student_id, sub.start_date, s.enrollment_date, s.created_at
       FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       WHERE sub.status = 'active' AND s.status = 'active'
       ORDER BY sub.id`
    )
    .all();

  const updStudent = db.prepare(`UPDATE students SET enrollment_date = ?, created_at = ? WHERE id = ?`);
  const updSub = db.prepare(`UPDATE subscriptions SET start_date = ? WHERE id = ?`);

  subs.forEach((sub, i) => {
    const monthsAgo = hashSeed(sub.id, 'enroll') % HISTORY_MONTHS;
    const enrollYm = monthKeyAdd(historyStartYm, hashSeed(sub.id, 'spread') % (HISTORY_MONTHS - 2));
    const day = (hashSeed(sub.id, 'day') % 25) + 1;
    const enrollDate = dateInMonth(enrollYm, day, sub.id);
    const createdAt = `${enrollDate}T10:00:00.000Z`;
    updStudent.run(enrollDate, createdAt, sub.student_id);
    updSub.run(enrollDate, sub.id);
  });

  const thisMonthStart = today.slice(0, 7) + '-01';
  const recentCount = Math.min(8, Math.max(3, Math.floor(subs.length * 0.06)));
  for (let i = 0; i < recentCount; i++) {
    const sub = subs[i];
    const day = Math.min(parseInt(today.slice(8, 10), 10), 28);
    const d = `${today.slice(0, 7)}-${String(Math.max(1, day - (i % 3))).padStart(2, '0')}`;
    updStudent.run(d, `${d}T10:00:00.000Z`, sub.student_id);
    updSub.run(d, sub.id);
  }
}

function insertPayment({ sub, amount, payDate, adminId, counters, note }) {
  const monthly = roundMoney(sub.total_price);
  const payAmount = roundMoney(amount);
  if (payAmount <= 0) return null;

  const nextDue = addMonthsToDateStr(payDate.slice(0, 7) + '-05', 1);
  const r = db
    .prepare(
      `INSERT INTO payments (
        student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
        payment_method, payment_date, next_due_date, receipt_generated, notes, created_by
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      sub.student_id,
      sub.id,
      payAmount,
      monthly,
      0,
      roundMoney(Math.max(0, monthly - payAmount)),
      pick(METHODS, hashSeed(sub.id, payDate)),
      payDate,
      nextDue,
      0,
      note || null,
      adminId
    );
  const paymentId = Number(r.lastInsertRowid);
  const receiptNum = nextReceiptNumber(counters, payDate);
  db.prepare(`INSERT INTO receipts (payment_id, receipt_number) VALUES (?, ?)`).run(paymentId, receiptNum);
  db.prepare(`UPDATE payments SET receipt_generated = 1 WHERE id = ?`).run(paymentId);
  stats.payments++;
  stats.receipts++;
  return paymentId;
}

function capDateToToday(dateStr, today) {
  return dateStr > today ? today : dateStr;
}

function generatePayments(today, historyStartYm, adminId) {
  const currentYm = today.slice(0, 7);
  const prevYm = monthKeyAdd(currentYm, -1);
  const months = monthRange(historyStartYm, prevYm);

  const subs = db
    .prepare(
      `SELECT sub.*, s.full_name
       FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       WHERE sub.status = 'active' AND s.status = 'active'
       ORDER BY sub.id`
    )
    .all();

  const counters = initReceiptCounters();
  const startOfMonth = currentYm + '-01';

  for (const ym of months) {
    for (const sub of subs) {
      const subStartYm = sub.start_date.slice(0, 7);
      if (ym < subStartYm) continue;

      const scenario = scenarioForMonth(sub.id, ym, false);
      if (scenario === 'skip') continue;

      const monthly = roundMoney(sub.total_price);
      let amount = monthly;
      let day = pick(PAY_DAYS, hashSeed(sub.id, ym));

      if (scenario === 'partial') amount = roundMoney(monthly * (0.4 + (hashSeed(sub.id, ym, 'p') % 30) / 100));
      if (scenario === 'late') day = Math.min(28, day + 8);

      const payDate = dateInMonth(ym, day, sub.id);
      insertPayment({ sub, amount, payDate, adminId, counters, note: `Mensualité ${ym}` });
    }
  }

  subs.forEach((sub, index) => {
    const scenario = currentMonthScenario(sub.id, index, subs.length);
    const monthly = roundMoney(sub.total_price);
    let dueDate = dateInMonth(currentYm, 5, sub.id);
    let paidThisMonth = 0;

    if (scenario === 'paid' || scenario === 'paid_today') {
      let payDate =
        scenario === 'paid_today'
          ? today
          : capDateToToday(dateInMonth(currentYm, pick(PAY_DAYS, hashSeed(sub.id, 'cur')), sub.id), today);
      insertPayment({ sub, amount: monthly, payDate, adminId, counters, note: 'Mensualité en cours' });
      paidThisMonth = monthly;
      dueDate = addMonthsToDateStr(dueDate, 1);
    } else if (scenario === 'partial') {
      const partial = roundMoney(monthly * (0.45 + (hashSeed(sub.id, 'part') % 25) / 100));
      const payDate = capDateToToday(dateInMonth(currentYm, pick(PAY_DAYS, hashSeed(sub.id, 'cp')), sub.id), today);
      insertPayment({ sub, amount: partial, payDate, adminId, counters, note: 'Paiement partiel' });
      paidThisMonth = partial;
      dueDate = dateInMonth(currentYm, 5, sub.id);
    } else if (scenario === 'late') {
      const daysLate = 3 + (hashSeed(sub.id, 'late') % 20);
      const d = new Date(today + 'T12:00:00');
      d.setDate(d.getDate() - daysLate);
      dueDate = formatDate(d);
      if (hashSeed(sub.id, 'latepay') % 3 === 0) {
        const partial = roundMoney(monthly * 0.3);
        insertPayment({ sub, amount: partial, payDate: today, adminId, counters, note: 'Régularisation partielle' });
        paidThisMonth = partial;
      }
    } else {
      const d = new Date(today + 'T12:00:00');
      d.setDate(d.getDate() + 4);
      dueDate = formatDate(d);
    }

    const remaining = roundMoney(Math.max(0, monthly - paidThisMonth));
    let status = 'non_paye';
    if (remaining <= 0.01) status = 'paye';
    else if (paidThisMonth > 0) status = dueDate < today ? 'en_retard' : 'partiel';
    else if (dueDate < today) status = 'en_retard';

    db.prepare(
      `UPDATE subscriptions SET billing_period_start = ?, due_date = ?, paid_amount = ?,
       remaining_amount = ?, payment_status = ? WHERE id = ?`
    ).run(startOfMonth, dueDate, paidThisMonth, remaining, status, sub.id);
  });

  const todayExtra = subs.filter((_, i) => i % 11 === 0 && i % 7 !== 0).slice(0, 6);
  for (const sub of todayExtra) {
    const already = db
      .prepare(
        `SELECT COALESCE(SUM(amount),0) AS s FROM payments
         WHERE subscription_id = ? AND date(payment_date) = date(?)`
      )
      .get(sub.id, today);
    if ((already?.s || 0) > 0.01) continue;
    const monthly = roundMoney(sub.total_price);
    if (monthly <= 0) continue;
    insertPayment({ sub, amount: monthly, payDate: today, adminId, counters, note: 'Encaissement du jour' });
  }
}

function generateTeacherPayments(today) {
  const currentYm = today.slice(0, 7);
  const historyStartYm = monthKeyAdd(currentYm, -(HISTORY_MONTHS - 1));
  const months = monthRange(historyStartYm, currentYm);
  const adminId = getAdminUserId();

  const ins = db.prepare(
    `INSERT INTO teacher_payments (teacher_id, amount, period_start, period_end, status, paid_at, notes, created_by)
     VALUES (?,?,?,?,?,?,?,?)`
  );

  for (const ym of months) {
    const { period_start, period_end } = monthToPeriod(ym);
    const rows = monthlyPayrollByTeacher(period_start, period_end);
    const isCurrent = ym === currentYm;

    for (const row of rows) {
      if (row.teacher_share <= 0.01) continue;
      const h = hashSeed(row.teacher_id, ym) % 100;
      let payAmount = 0;
      let status = 'non_paye';
      let paidAt = null;

      if (!isCurrent) {
        if (h < 88) {
          payAmount = row.teacher_share;
          status = 'paye';
          paidAt = dateInMonth(ym, 20 + (h % 5), row.teacher_id);
        } else if (h < 95) {
          payAmount = roundMoney(row.teacher_share * 0.65);
          status = 'partiel';
          paidAt = dateInMonth(ym, 25, row.teacher_id);
        }
      } else {
        if (h < 35) {
          payAmount = row.teacher_share;
          status = 'paye';
          paidAt = dateInMonth(ym, Math.min(parseInt(today.slice(8, 10), 10), 28), row.teacher_id);
        } else if (h < 55) {
          payAmount = roundMoney(row.teacher_share * (0.4 + (h % 40) / 100));
          status = 'partiel';
          paidAt = today;
        }
      }

      if (payAmount <= 0.01) continue;
      ins.run(
        row.teacher_id,
        payAmount,
        period_start,
        period_end,
        status,
        paidAt,
        `Paie ${ym}`,
        adminId
      );
      stats.teacher_payments++;
    }
  }
}

function inferCycle(levelName) {
  if (/primaire/i.test(levelName)) return 'primaire';
  if (/collège|college/i.test(levelName)) return 'college';
  return 'lycee';
}

function addArchivedStudentsAndHistory(today, adminId) {
  const archivedCount = db.prepare(`SELECT COUNT(*) AS c FROM students WHERE status = 'archive'`).get().c;
  if (archivedCount >= 5) return;

  const levels = db.prepare(`SELECT id, name FROM levels ORDER BY id`).all();
  const subjects = db.prepare(`SELECT id, name FROM subjects`).all();
  const subByName = Object.fromEntries(subjects.map((s) => [s.name, s.id]));
  const levelByName = Object.fromEntries(levels.map((l) => [l.name, l.id]));

  const names = [
    { name: 'Bilal Ghazi', level: '2ème Bac Sciences Physiques', ended: '2025-06' },
    { name: 'Nadia Filali', level: '3ème année collège', ended: '2025-03' },
    { name: 'Tarik Saadi', level: '1ère Bac Sciences Mathématiques', ended: '2024-12' },
    { name: 'Samira Ziani', level: 'Tronc commun', ended: '2025-09' },
    { name: 'Hassan Kettani', level: '2ème Bac Sciences Économiques', ended: '2025-07' },
  ];

  let phone = 612349900;
  for (const def of names) {
    const exists = db.prepare(`SELECT id FROM students WHERE full_name = ?`).get(def.name);
    if (exists) continue;

    const levelId = levelByName[def.level] || levels[0].id;
    const levelName = def.level;
    const cycle = inferCycle(levelName);
    const enrollDate = monthKeyAdd(def.ended, -8) + '-10';
    const r = db
      .prepare(
        `INSERT INTO students (full_name, student_phone, cycle, level_id, status, enrollment_date, updated_at)
         VALUES (?, ?, ?, ?, 'archive', ?, ?)`
      )
      .run(def.name, `0${phone++}`, cycle, levelId, enrollDate, `${enrollDate}T10:00:00.000Z`);

    const studentId = Number(r.lastInsertRowid);
    const subR = db
      .prepare(
        `INSERT INTO subscriptions (student_id, level_id, total_price, normal_reference_price, discount_amount,
         paid_amount, remaining_amount, start_date, due_date, status, payment_status, created_by)
         VALUES (?, ?, 500, 500, 0, 0, 0, ?, ?, 'cancelled', 'paye', ?)`
      )
      .run(studentId, levelId, enrollDate, def.ended + '-28', adminId);
    stats.archived_students++;

    const subId = Number(subR.lastInsertRowid);
    const subjIds = ['Mathématiques', 'Français', 'Arabe']
      .map((n) => subByName[n])
      .filter(Boolean);
    for (const sid of subjIds.slice(0, 2)) {
      db.prepare(
        `INSERT INTO subscription_subjects (subscription_id, subject_id, subject_amount, teacher_percentage, teacher_amount, school_amount)
         VALUES (?, ?, 250, 0, 45, 205)`
      ).run(subId, sid);
    }

    for (let m = 0; m < 6; m++) {
      const ym = monthKeyAdd(enrollDate.slice(0, 7), m + 1);
      if (ym > def.ended) break;
      const payDate = dateInMonth(ym, 8, studentId);
      db.prepare(
        `INSERT INTO payments (student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
         payment_method, payment_date, receipt_generated, created_by)
         VALUES (?,?,500,500,0,0,'especes',?,0,?)`
      ).run(studentId, subId, payDate, adminId);
      stats.payments++;
    }
  }
}

function enrichRetargetingHistory() {
  const bilal = db.prepare(`SELECT id, level_id FROM students WHERE full_name LIKE 'Bilal%' AND status = 'active' LIMIT 1`).get();
  if (!bilal) return;

  const subjects = db
    .prepare(
      `SELECT s.id, s.name FROM subjects s
       JOIN level_subjects ls ON ls.subject_id = s.id
       WHERE ls.level_id = ?`
    )
    .all(bilal.level_id);

  const byName = Object.fromEntries(subjects.map((s) => [s.name, s.id]));
  const entries = [
    { name: 'Mathématiques', status: 'active' },
    { name: 'Français', status: 'active' },
    { name: 'Arabe', status: 'stopped', ended: '2025-11-15' },
    { name: 'Anglais', status: 'never' },
  ];

  for (const e of entries) {
    const sid = byName[e.name];
    if (!sid) continue;
    const exists = db
      .prepare(`SELECT id FROM student_subject_history WHERE student_id = ? AND subject_id = ?`)
      .get(bilal.id, sid);
    if (exists) continue;

    db.prepare(
      `INSERT INTO student_subject_history (student_id, subject_id, level_id, status, started_at, ended_at, notes)
       VALUES (?,?,?,?,?,?,?)`
    ).run(
      bilal.id,
      sid,
      bilal.level_id,
      e.status === 'never' ? 'never' : e.status,
      e.status === 'never' ? null : '2024-09-01',
      e.ended || null,
      e.status === 'stopped' ? 'Matière arrêtée' : null
    );
    stats.history_rows++;
  }
}

function verifyDashboard(today) {
  refreshMonthlyStatuses(db);
  const startOfMonth = today.slice(0, 7) + '-01';

  const activeStudents = db.prepare(`SELECT COUNT(*) AS c FROM students WHERE status = 'active'`).get().c;
  const late = db
    .prepare(
      `SELECT COUNT(*) AS c FROM subscriptions sub JOIN students s ON s.id = sub.student_id
       WHERE sub.status = 'active' AND s.status = 'active' AND sub.payment_status = 'en_retard'`
    )
    .get().c;
  const paymentsToday = db
    .prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE date(payment_date) = date(?)`)
    .get(today).s;
  const monthPay = db
    .prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE date(payment_date) >= date(?)`)
    .get(startOfMonth).s;
  const expectedThisMonth = db
    .prepare(
      `SELECT COALESCE(SUM(total_price),0) AS s FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id WHERE sub.status = 'active' AND s.status = 'active'`
    )
    .get().s;
  const remainingToCollect = db
    .prepare(
      `SELECT COALESCE(SUM(sub.remaining_amount),0) AS s FROM subscriptions sub
       JOIN students s ON s.id = sub.student_id
       WHERE sub.status = 'active' AND s.status = 'active' AND sub.payment_status != 'paye'`
    )
    .get().s;
  const rev = schoolShareForPeriod(startOfMonth, today);
  const monthPeriod = monthToPeriod(today.slice(0, 7));
  const { teacherPayrollDashboardStats } = require('../server/src/services/teacherStats');
  const tp = teacherPayrollDashboardStats(monthPeriod.period_start, monthPeriod.period_end);
  const missingRates = countMissingRates();
  const paymentMonths = db
    .prepare(`SELECT DISTINCT substr(payment_date,1,7) AS m FROM payments ORDER BY m`)
    .all()
    .map((r) => r.m);

  return {
    activeStudents,
    lateCount: late,
    paymentsToday: roundMoney(paymentsToday),
    monthCollected: roundMoney(monthPay),
    expectedThisMonth: roundMoney(expectedThisMonth),
    remainingToCollect: roundMoney(remainingToCollect),
    schoolShare: roundMoney(rev.school),
    teacherShare: roundMoney(rev.teachers),
    teacherPayroll: tp,
    missingRates,
    paymentMonths,
  };
}

function main() {
  refuseDemoSeed(db);
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
    console.error('❌ Refusé en production (utilisez --force si nécessaire).');
    process.exit(1);
  }

  const today = todayStr();
  const currentYm = today.slice(0, 7);
  const historyStartYm = monthKeyAdd(currentYm, -(HISTORY_MONTHS - 1));

  console.log('=== Seed historique GSM (~24 mois) ===\n');
  console.log(`Date système    : ${today}`);
  console.log(`Période         : ${historyStartYm} → ${currentYm}`);
  console.log(`Base            : ${process.env.GSM_DB_PATH || '(défaut)'}\n`);

  const adminId = getAdminUserId();
  const activeBefore = db.prepare(`SELECT COUNT(*) AS c FROM students WHERE status = 'active'`).get().c;
  if (activeBefore === 0) {
    console.error('❌ Aucun élève actif. Lancez d’abord npm run reset:demo ou importez des élèves.');
    process.exit(1);
  }

  const tx = db.transaction(() => {
    console.log('1/7 Complétion tarifs prof…');
    completeTeacherRates(adminId);

    console.log('2/7 Échelonnement inscriptions…');
    staggerEnrollments(today, historyStartYm);

    console.log('3/7 Purge paiements / reçus / paie prof (données financières)…');
    clearFinancialData();

    console.log('4/7 Génération paiements (~24 mois)…');
    generatePayments(today, historyStartYm, adminId);

    console.log('5/7 Génération paie professeurs…');
    generateTeacherPayments(today);

    console.log('6/7 Élèves archivés + historique matières…');
    addArchivedStudentsAndHistory(today, adminId);
    enrichRetargetingHistory();

    console.log('7/7 Rafraîchissement statuts…');
    refreshMonthlyStatuses(db);
  });

  try {
    tx();
  } catch (e) {
    console.error('❌ Erreur (rollback) :', e.message);
    console.error(e.stack);
    process.exit(1);
  }

  stats.rates_missing = countMissingRates();
  const v = verifyDashboard(today);

  console.log('\n✅ Seed historique terminé\n');
  console.log('── Statistiques ──');
  console.log(`Élèves actifs (conservés) : ${activeBefore}`);
  console.log(`Paiements générés         : ${stats.payments}`);
  console.log(`Reçus générés             : ${stats.receipts}`);
  console.log(`Paies prof générées       : ${stats.teacher_payments}`);
  console.log(`Élèves archivés ajoutés   : ${stats.archived_students}`);
  console.log(`Historiques matières      : ${stats.history_rows}`);
  console.log(`Tarifs prof définis       : ${stats.rates_defined}`);
  console.log(`Tarifs manquants          : ${stats.rates_missing}`);
  console.log(`Mois avec paiements       : ${v.paymentMonths.length} (${v.paymentMonths[0]} … ${v.paymentMonths[v.paymentMonths.length - 1]})`);

  console.log('\n── Vérification dashboard ──');
  const checks = [
    ['Encaissements du jour', v.paymentsToday, (x) => x > 0],
    ['Encaissements du mois', v.monthCollected, (x) => x > 0],
    ['Part école (mois)', v.schoolShare, (x) => x > 0],
    ['Part profs (mois)', v.teacherShare, (x) => x > 0],
    ['Élèves actifs', v.activeStudents, (x) => x > 0],
    ['Attendu ce mois', v.expectedThisMonth, (x) => x > 0],
    ['Reste à encaisser', v.remainingToCollect, (x) => x >= 0],
    ['Élèves en retard', v.lateCount, (x) => x > 0],
    ['Professeurs actifs', v.teacherPayroll.active_teachers, (x) => x > 0],
    ['À payer aux profs', v.teacherPayroll.total_to_pay, (x) => x >= 0],
    ['Profs payés', v.teacherPayroll.teachers_paid, (x) => x >= 0],
    ['Profs à régler', v.teacherPayroll.teachers_remaining, (x) => x >= 0],
    ['Tarifs manquants', stats.rates_missing, (x) => x === 0],
  ];

  let allOk = true;
  for (const [label, val, ok] of checks) {
    const pass = ok(val);
    if (!pass) allOk = false;
    console.log(`${pass ? '✓' : '✗'} ${label.padEnd(24)} : ${val}`);
  }

  if (!allOk) {
    console.log('\n⚠️  Certaines vérifications ont échoué — consultez les logs ci-dessus.');
    process.exit(1);
  }
  console.log('\n🎉 Dataset prêt — ouvrez GSM pour la démonstration.\n');
}

main();
