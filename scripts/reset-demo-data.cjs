#!/usr/bin/env node
/**
 * Reset complet des données métier + seed réaliste pour démonstration GSM.
 * Ne touche pas : users, levels, subjects, level_subjects, settings, pricing_packs.
 */
const { db } = require('../server/src/db/database');
const { insertSubscriptionTx } = require('../server/src/services/subscriptionInsert');
const { getSuggestedPackPrice, getSubjectFixedRate } = require('../server/src/services/packPricing');
const { ensureReceiptForPayment } = require('../server/src/services/receiptService');
const { computeFirstPayment, addMonthsToDateStr, formatDate } = require('../server/src/services/firstPaymentSchedule');
const { roundMoney } = require('../server/src/services/money');
const { computePaymentStatusWithPartial } = require('../server/src/services/paymentStatus');
const { logRemunerationChange } = require('../server/src/services/remunerationHistory');
const { isUsableLevel } = require('../server/src/services/activeLevels');
const { refuseDemoSeed } = require('./refuse-demo-seed.cjs');

const stats = {
  students: 0,
  subscriptions: 0,
  teachers: 0,
  assignments: 0,
  payments: 0,
  receipts: 0,
  retargeting_cases: 0,
  teacher_payments: 0,
};

const FIRST_NAMES = [
  'Amine', 'Sara', 'Yassine', 'Salma', 'Hamza', 'Lina', 'Adam', 'Aya', 'Mehdi', 'Yasmine',
  'Karim', 'Fatima', 'Omar', 'Nadia', 'Bilal', 'Imane', 'Rachid', 'Khadija', 'Anas', 'Zineb',
  'Tarik', 'Nour', 'Reda', 'Samira', 'Hassan', 'Leila', 'Issam', 'Meryem', 'Adil', 'Houda',
];

const LAST_NAMES = [
  'Benali', 'Alaoui', 'El Amrani', 'Idrissi', 'Berrada', 'Bennani', 'El Fassi', 'Mansouri',
  'Tazi', 'Ouazzani', 'Cherkaoui', 'Lahlou', 'Saadi', 'Ziani', 'Kettani', 'Lamrani', 'Naciri',
  'Filali', 'Ghazi', 'Jabri',
];

const TEACHER_DEFS = [
  { name: 'Prof Ahmed El Mansouri', phone: '0661000001', email: 'ahmed.mansouri@gsm-demo.ma', subjects: ['Mathématiques'] },
  { name: 'Prof Youssef Amrani', phone: '0661000002', email: 'youssef.amrani@gsm-demo.ma', subjects: ['Physique-Chimie'] },
  { name: 'Prof Karim Berrada', phone: '0661000003', email: 'karim.berrada@gsm-demo.ma', subjects: ['Philosophie', 'Français'] },
  { name: 'Prof Sara El Idrissi', phone: '0661000004', email: 'sara.idrissi@gsm-demo.ma', subjects: ['Anglais'] },
  { name: 'Prof Mehdi Alaoui', phone: '0661000005', email: 'mehdi.alaoui@gsm-demo.ma', subjects: ['Français'] },
  { name: 'Prof Nabil Tazi', phone: '0661000006', email: 'nabil.tazi@gsm-demo.ma', subjects: ['Organisation des Entreprises', 'Économie générale et statistiques'] },
  { name: 'Prof Salma Benjelloun', phone: '0661000007', email: 'salma.benjelloun@gsm-demo.ma', subjects: ['SVT'] },
  { name: 'Prof Othmane Fassi', phone: '0661000008', email: 'othmane.fassi@gsm-demo.ma', subjects: ['Comptabilité', 'Économie générale et statistiques'] },
  { name: 'Prof Rachid Bennani', phone: '0661000009', email: 'rachid.bennani@gsm-demo.ma', subjects: ['Comptabilité'] },
  { name: 'Prof Lina Mansouri', phone: '0661000010', email: 'lina.mansouri@gsm-demo.ma', subjects: ['Arabe', 'Histoire-Géographie'] },
  { name: 'Prof Hicham Ouazzani', phone: '0661000011', email: 'hicham.ouazzani@gsm-demo.ma', subjects: ['Éducation Islamique'] },
  { name: 'Prof Imane Berrada', phone: '0661000012', email: 'imane.berrada@gsm-demo.ma', subjects: ['SVT', 'Physique-Chimie'] },
];

/** Effectifs variés par niveau (sinon 6 par défaut). */
const STUDENTS_PER_LEVEL = {
  '1ère année primaire': 5,
  '2ème année primaire': 5,
  '3ème année primaire': 6,
  '4ème année primaire': 6,
  '5ème année primaire': 5,
  '6ème année primaire': 7,
  '1ère année collège': 8,
  '2ème année collège': 9,
  '3ème année collège': 12,
  'Tronc commun': 8,
  '1ère Bac Sciences Mathématiques': 8,
  '1ère Bac Sciences Économiques': 9,
  '1ère Bac Sciences Expérimentales': 8,
  '2ème Bac Sciences Mathématiques': 10,
  '2ème Bac Sciences Économiques': 12,
  '2ème Bac Sciences Physiques': 11,
  '2ème Bac Sciences de la Vie et de la Terre': 10,
};

const SUBJECT_COMBOS = {
  '2ème Bac Sciences Physiques': [
    ['Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'Anglais'],
    ['Physique-Chimie'],
    ['Mathématiques', 'Français', 'Philosophie'],
    ['Mathématiques', 'Physique-Chimie', 'SVT'],
    ['Mathématiques', 'Physique-Chimie', 'SVT', 'Français', 'Anglais', 'Philosophie', 'Éducation Islamique'],
  ],
  '2ème Bac Sciences de la Vie et de la Terre': [
    ['Mathématiques', 'SVT', 'Physique-Chimie'],
    ['SVT', 'Physique-Chimie'],
    ['Mathématiques', 'SVT'],
    ['Mathématiques', 'SVT', 'Physique-Chimie', 'Français', 'Anglais'],
  ],
  '2ème Bac Sciences Économiques': [
    ['Comptabilité', 'Économie générale et statistiques'],
    ['Comptabilité', 'Économie générale et statistiques', 'Organisation des Entreprises'],
    ['Mathématiques'],
    ['Comptabilité', 'Économie générale et statistiques', 'Organisation des Entreprises', 'Mathématiques'],
    ['Comptabilité'],
    ['Économie générale et statistiques', 'Mathématiques'],
  ],
  '2ème Bac Sciences Mathématiques': [
    ['Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'SVT'],
    ['Mathématiques'],
    ['Mathématiques', 'Physique-Chimie', 'SVT', 'Français', 'Anglais', 'Philosophie'],
  ],
  '1ère Bac Sciences Mathématiques': [
    ['Français', 'Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'SVT'],
    ['Français', 'Mathématiques', 'Physique-Chimie', 'Arabe', 'Histoire-Géographie', 'Éducation Islamique'],
    ['Mathématiques'],
    ['Français', 'Mathématiques'],
  ],
  '1ère Bac Sciences Économiques': [
    ['Français', 'Mathématiques'],
    ['Français', 'Arabe', 'Éducation Islamique', 'Histoire-Géographie'],
    ['Mathématiques'],
  ],
  '1ère Bac Sciences Expérimentales': [
    ['Mathématiques', 'Physique-Chimie', 'SVT'],
    ['Français', 'Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'SVT'],
  ],
  'Tronc commun': [
    ['Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'SVT', 'Français'],
    ['Mathématiques'],
    ['Français', 'SVT'],
  ],
  '3ème année collège': [
    ['Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'Français', 'SVT'],
    ['Mathématiques'],
    ['Français', 'SVT'],
  ],
};

let phoneSeq = 612340001;
const usedPhones = new Set();

function nextPhone() {
  while (usedPhones.has(phoneSeq)) phoneSeq++;
  const p = `0${phoneSeq}`;
  usedPhones.add(phoneSeq);
  phoneSeq++;
  return p;
}

function pickName(i) {
  return `${FIRST_NAMES[i % FIRST_NAMES.length]} ${LAST_NAMES[(i * 7 + 3) % LAST_NAMES.length]}`;
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function monthStart(d = new Date()) {
  return formatDate(new Date(d.getFullYear(), d.getMonth(), 1));
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return formatDate(d);
}

function getAdminUserId() {
  const row = db.prepare(`SELECT id FROM users WHERE role = 'ADMIN' AND status = 'active' LIMIT 1`).get();
  return row?.id || null;
}

function cleanBusinessData() {
  db.exec(`DELETE FROM receipts`);
  db.exec(`DELETE FROM payments`);
  db.exec(`DELETE FROM teacher_payments`);
  db.exec(`DELETE FROM retargeting_contacts`);
  db.exec(`DELETE FROM subscription_subjects`);
  db.exec(`DELETE FROM subscriptions`);
  db.exec(`DELETE FROM student_subject_history`);
  db.exec(`DELETE FROM students`);
  db.exec(`DELETE FROM teacher_remuneration_history`);
  db.exec(`DELETE FROM teacher_subjects`);
  db.exec(`DELETE FROM teachers`);
  db.exec(`DELETE FROM activity_logs WHERE action NOT IN ('bootstrap', 'bootstrap_secretary')`);
}

function teacherForSubject(subjectName) {
  for (const t of TEACHER_DEFS) {
    if (t.subjects.includes(subjectName)) return t.name;
  }
  return TEACHER_DEFS[subjectName.length % TEACHER_DEFS.length].name;
}

function createTeachers(adminId) {
  const byName = new Map();
  const ins = db.prepare(
    `INSERT INTO teachers (full_name, phone, email, remuneration_type, default_percentage, status)
     VALUES (?, ?, ?, 'percentage', 30, 'active')`
  );
  for (const t of TEACHER_DEFS) {
    const r = ins.run(t.name, t.phone, t.email);
    byName.set(t.name, Number(r.lastInsertRowid));
    stats.teachers++;
  }
  return byName;
}

function assignTeachersAllLevels(teacherByName, adminId) {
  const levels = db.prepare(`SELECT id, name, cycle FROM levels ORDER BY cycle, name`).all();
  for (const level of levels) {
    if (!isUsableLevel(level)) continue;
    const subjects = db
      .prepare(
        `SELECT s.id, s.name FROM level_subjects ls
         JOIN subjects s ON s.id = ls.subject_id WHERE ls.level_id = ? ORDER BY s.name`
      )
      .all(level.id);

    for (const sub of subjects) {
      const tName = teacherForSubject(sub.name);
      const teacherId = teacherByName.get(tName);
      if (!teacherId) continue;

      const rate = getSubjectFixedRate(level.id, sub.id);
      const mode = rate?.fixed_teacher_amount > 0 ? 'fixed_per_student' : 'percentage';
      const fixed = rate?.fixed_teacher_amount ?? null;

      db.prepare(
        `INSERT INTO teacher_subjects (teacher_id, level_id, subject_id, remuneration_mode, fixed_amount_per_student, percentage_override)
         VALUES (?, ?, ?, ?, ?, NULL)`
      ).run(teacherId, level.id, sub.id, mode, fixed);

      logRemunerationChange({
        level_id: level.id,
        subject_id: sub.id,
        teacher_id: teacherId,
        remuneration_mode: mode,
        fixed_amount: fixed,
        percentage: 30,
        userId: adminId,
      });
      stats.assignments++;
    }
  }
}

function resolveSubjectIds(levelId, comboNames, nameToId) {
  const ids = [];
  for (const n of comboNames) {
    const id = nameToId[n];
    if (id) ids.push(id);
  }
  return ids;
}

function pickCombo(levelName, availableNames, studentIndex) {
  const presets = SUBJECT_COMBOS[levelName];
  if (presets?.length) {
    const combo = presets[studentIndex % presets.length];
    return combo.filter((n) => availableNames.includes(n));
  }
  const avail = [...availableNames];
  if (!avail.length) return [];
  const count = (studentIndex % 3) + 1;
  const picked = [];
  for (let i = 0; i < Math.min(count, avail.length); i++) {
    picked.push(avail[(studentIndex + i) % avail.length]);
  }
  return [...new Set(picked)];
}

function flexPrice(levelId, subjectIds) {
  let total = 0;
  for (const sid of subjectIds) {
    const r = getSubjectFixedRate(levelId, sid);
    if (r?.fixed_teacher_amount) total += r.fixed_teacher_amount;
  }
  if (total > 0) return roundMoney(Math.max(total + 80, total * 1.35));
  const suggested = getSuggestedPackPrice(levelId, subjectIds);
  if (suggested) return suggested;
  return roundMoney(120 * subjectIds.length);
}

function createStudentsAndSubscriptions(adminId) {
  const levels = db.prepare(`SELECT id, name, cycle FROM levels ORDER BY cycle, name`).all();
  const enrollmentDates = [
    addDays(monthStart(), 4),
    addDays(monthStart(), 14),
    addDays(monthStart(), 27),
    addDays(addMonths(monthStart(), -1), 10),
  ];

  let globalIdx = 0;
  const subscriptionIds = [];

  for (const level of levels) {
    if (!isUsableLevel(level)) continue;
    const subjectRows = db
      .prepare(
        `SELECT s.id, s.name FROM level_subjects ls
         JOIN subjects s ON s.id = ls.subject_id WHERE ls.level_id = ?`
      )
      .all(level.id);
    if (!subjectRows.length) continue;

    const nameToId = Object.fromEntries(subjectRows.map((s) => [s.name, s.id]));
    const availNames = subjectRows.map((s) => s.name);
    const count = STUDENTS_PER_LEVEL[level.name] || 6;

    for (let i = 0; i < count; i++) {
      const fullName = pickName(globalIdx);
      const phone = globalIdx % 5 === 0 ? null : nextPhone();
      const enrollDate = enrollmentDates[i % enrollmentDates.length];

      const st = db
        .prepare(
          `INSERT INTO students (full_name, student_phone, cycle, level_id, status, enrollment_date, updated_at)
           VALUES (?, ?, ?, ?, 'active', ?, datetime('now'))`
        )
        .run(fullName, phone, level.cycle, level.id, enrollDate);
      const studentId = Number(st.lastInsertRowid);
      stats.students++;

      let comboNames = pickCombo(level.name, availNames, i);
      if (!comboNames.length) comboNames = [availNames[0]];
      const subjectIds = resolveSubjectIds(level.id, comboNames, nameToId);
      const monthlyPrice = flexPrice(level.id, subjectIds);
      const refPrice = getSuggestedPackPrice(level.id, subjectIds) ?? monthlyPrice;

      const subId = insertSubscriptionTx(
        {
          student_id: studentId,
          level_id: level.id,
          subject_ids: subjectIds,
          total_price: monthlyPrice,
          normal_reference_price: refPrice,
          start_date: enrollDate,
          enrollment_date: enrollDate,
          initial_paid: 0,
          payment_method: 'especes',
        },
        adminId
      ).subscriptionId;
      stats.subscriptions++;
      subscriptionIds.push({ subId, studentId, monthlyPrice, globalIdx });
      globalIdx++;
    }
  }
  return subscriptionIds;
}

function addMonths(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00');
  return formatDate(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

function applyPaymentScenarios(subscriptionIds, adminId) {
  const today = todayStr();
  const mStart = monthStart();
  const insPay = db.prepare(
    `INSERT INTO payments (
      student_id, subscription_id, amount, total_due_snapshot, paid_before, remaining_after,
      payment_method, payment_date, next_due_date, receipt_generated, notes, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const updSub = db.prepare(
    `UPDATE subscriptions SET paid_amount = ?, remaining_amount = ?, due_date = ?, payment_status = ?, billing_period_start = ? WHERE id = ?`
  );

  subscriptionIds.forEach((item, idx) => {
    const sub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(item.subId);
    const monthly = roundMoney(sub.total_price);
    const bucket = idx % 100;
    let scenario;
    if (bucket < 60) scenario = 'full';
    else if (bucket < 75) scenario = 'partial';
    else if (bucket < 90) scenario = 'unpaid';
    else scenario = 'late';

    let dueDate;
    let paidAmount = 0;
    let payDate = null;
    let payAmt = 0;

    if (scenario === 'full') {
      dueDate = addDays(today, idx % 3 === 0 ? 0 : idx % 3 === 1 ? 2 : 5);
      if (dueDate <= today) dueDate = addMonths(today, 1);
      payDate = addDays(mStart, 5 + (idx % 20));
      payAmt = monthly;
      paidAmount = monthly;
    } else if (scenario === 'partial') {
      dueDate = addDays(today, 3 + (idx % 4));
      payDate = addDays(mStart, 8 + (idx % 15));
      payAmt = roundMoney(monthly * 0.5);
      paidAmount = payAmt;
    } else if (scenario === 'unpaid') {
      dueDate = addDays(today, 2 + (idx % 6));
      paidAmount = 0;
    } else {
      dueDate = addDays(today, -(3 + (idx % 12)));
      paidAmount = 0;
    }

    if (payAmt > 0 && payDate) {
      const remaining = roundMoney(Math.max(0, monthly - payAmt));
      const r = insPay.run(
        sub.student_id,
        item.subId,
        payAmt,
        monthly,
        0,
        remaining,
        'especes',
        payDate,
        addMonths(payDate, 1),
        0,
        null,
        adminId
      );
      stats.payments++;
      if (scenario === 'full') {
        ensureReceiptForPayment(Number(r.lastInsertRowid), adminId);
        stats.receipts++;
      }
    }

    const remaining = roundMoney(Math.max(0, monthly - paidAmount));
    const status = computePaymentStatusWithPartial(monthly, paidAmount, dueDate);
    updSub.run(paidAmount, remaining, dueDate, status, mStart, item.subId);
  });
}

function seedRetargetingAndHistory(adminId) {
  const pcLevel = db.prepare(`SELECT id FROM levels WHERE name LIKE '%Physiques%' LIMIT 1`).get();
  if (!pcLevel) return;

  const student = db
    .prepare(`SELECT id FROM students WHERE level_id = ? ORDER BY id LIMIT 1`)
    .get(pcLevel.id);
  if (!student) return;

  const subj = (name) => db.prepare(`SELECT id FROM subjects WHERE name = ?`).get(name)?.id;

  const historyRows = [
    { subject: 'Français', status: 'stopped' },
    { subject: 'Anglais', status: 'never' },
    { subject: 'Philosophie', status: 'cancelled' },
  ];

  const ins = db.prepare(
    `INSERT INTO student_subject_history (student_id, subject_id, level_id, status, started_at, ended_at, notes)
     VALUES (?, ?, ?, ?, date('now','-90 days'), date('now','-30 days'), ?)
     ON CONFLICT(student_id, subject_id, level_id) DO UPDATE SET status = excluded.status, ended_at = excluded.ended_at`
  );

  for (const h of historyRows) {
    const sid = subj(h.subject);
    if (!sid) continue;
    ins.run(student.id, sid, pcLevel.id, h.status, `Démo retargeting — ${h.status}`);
    stats.retargeting_cases++;
  }

  const ecoLevel = db.prepare(`SELECT id FROM levels WHERE name LIKE '%Économiques%' AND name LIKE '2%' LIMIT 1`).get();
  if (ecoLevel) {
    const st2 = db.prepare(`SELECT id FROM students WHERE level_id = ? ORDER BY id LIMIT 1 OFFSET 1`).get(ecoLevel.id);
    if (st2) {
      const orgId = subj('Organisation des Entreprises');
      if (orgId) {
        ins.run(st2.id, orgId, ecoLevel.id, 'never', 'Matière jamais suivie — démo');
        stats.retargeting_cases++;
      }
    }
  }

  db.prepare(
    `INSERT INTO retargeting_contacts (student_id, subject_id, contacted_by, contact_date, result, notes)
     VALUES (?, ?, ?, date('now','-7 days'), 'contacted', 'Relance démo — intéressé')`
  ).run(student.id, subj('Anglais'), adminId);
}

function seedSampleTeacherPayments(adminId) {
  const today = todayStr();
  const mStart = monthStart();
  const mEnd = addDays(addMonths(mStart, 1), -1);
  const teachers = db.prepare(`SELECT id FROM teachers WHERE status = 'active' LIMIT 3`).all();
  for (const t of teachers) {
    db.prepare(
      `INSERT INTO teacher_payments (teacher_id, amount, period_start, period_end, status, paid_at, notes, created_by)
       VALUES (?, ?, ?, ?, 'paye', datetime('now'), 'Paiement démo partiel', ?)`
    ).run(t.id, 500, mStart, mEnd, adminId);
    stats.teacher_payments++;
  }
}

function seedFirstPaymentShowcase(adminId) {
  const level = db.prepare(`SELECT id, cycle FROM levels WHERE name = 'Tronc commun'`).get();
  if (!level) return;

  const mathId = db.prepare(`SELECT id FROM subjects WHERE name = 'Mathématiques'`).get()?.id;
  if (!mathId) return;

  const showcases = [
    { day: 5, label: 'mois complet (1-7)' },
    { day: 15, label: 'moitié (8-24)' },
    { day: 28, label: 'mois suivant (25+)' },
  ];

  for (let i = 0; i < showcases.length; i++) {
    const sh = showcases[i];
    const enrollDate = `${todayStr().slice(0, 7)}-${String(sh.day).padStart(2, '0')}`;
    const st = db
      .prepare(
        `INSERT INTO students (full_name, student_phone, cycle, level_id, status, enrollment_date, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, datetime('now'))`
      )
      .run(`Démo Règle ${sh.day} — ${pickName(100 + i)}`, nextPhone(), level.cycle, level.id, enrollDate);
    stats.students++;

    const price = getSuggestedPackPrice(level.id, [mathId]) || 250;
    const sched = computeFirstPayment(enrollDate, price);
    insertSubscriptionTx(
      {
        student_id: Number(st.lastInsertRowid),
        level_id: level.id,
        subject_ids: [mathId],
        total_price: price,
        normal_reference_price: price,
        start_date: enrollDate,
        enrollment_date: enrollDate,
        initial_paid: sched.amountDueToday,
        payment_method: 'especes',
        billing_rule: sched.rule,
      },
      adminId
    );
    stats.subscriptions++;
    if (sched.amountDueToday > 0) {
      stats.payments++;
      stats.receipts++;
    }
  }
}

function main() {
  refuseDemoSeed(db);
  console.log('=== Reset données démo GSM ===\n');

  const adminId = getAdminUserId();
  if (!adminId) {
    console.error('Aucun compte ADMIN actif trouvé. Abandon.');
    process.exit(1);
  }

  const tx = db.transaction(() => {
    console.log('1/6 Nettoyage des données métier…');
    cleanBusinessData();

    console.log('2/6 Création des professeurs…');
    const teacherByName = createTeachers(adminId);

    console.log('3/6 Affectations prof / matière / classe…');
    assignTeachersAllLevels(teacherByName, adminId);

    console.log('4/6 Élèves et inscriptions…');
    const subs = createStudentsAndSubscriptions(adminId);

    console.log('5/6 Paiements, échéances et reçus…');
    applyPaymentScenarios(subs, adminId);
    seedFirstPaymentShowcase(adminId);

    console.log('6/6 Retargeting et historique matières…');
    seedRetargetingAndHistory(adminId);
    seedSampleTeacherPayments(adminId);
  });

  try {
    tx();
  } catch (e) {
    console.error('\n❌ Erreur — rollback automatique :', e.message);
    console.error(e.stack);
    process.exit(1);
  }

  console.log('\n✅ Reset GSM terminé\n');
  console.log(`  ${stats.students} élèves créés`);
  console.log(`  ${stats.subscriptions} inscriptions créées`);
  console.log(`  ${stats.teachers} professeurs créés`);
  console.log(`  ${stats.assignments} affectations prof/matière`);
  console.log(`  ${stats.payments} paiements`);
  console.log(`  ${stats.receipts} reçus`);
  console.log(`  ${stats.retargeting_cases} cas retargeting/historique`);
  console.log(`  ${stats.teacher_payments} paiements profs (échantillon)`);
  console.log('\nComptes admin/secrétaire et configuration conservés.\n');
}

main();
