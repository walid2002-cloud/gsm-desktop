/**
 * Tests d'intégration — PHASE 1
 * Clôture mensuelle, verrouillage, réouverture contrôlée, dettes anciennes.
 *
 *   node server/src/tests/phase1.closure.test.js
 *
 * S'exécute sur une base SQLite temporaire : aucune donnée réelle n'est touchée.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsm-phase1-'));
process.env.GSM_DB_PATH = path.join(tmpDir, 'gsm.sqlite');
process.env.GSM_DEFAULT_ADMIN_PASSWORD = 'AdminTest2026!';
process.env.GSM_DEFAULT_SECRETARY_PASSWORD = 'SecretaireTest2026!';

const app = require('../index');
const { db } = require('../db/database');

let baseUrl;
let adminToken;
let secretaryToken;
const results = [];

function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => results.push({ name, ok: true }))
    .catch((e) => {
      results.push({ name, ok: false, error: e.message });
    });
}

async function call(method, urlPath, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

function monthOf(date) {
  return date.slice(0, 7);
}

function shiftMonth(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const TODAY = new Date().toISOString().slice(0, 10);
const THIS_MONTH = monthOf(TODAY);
const LAST_MONTH = shiftMonth(THIS_MONTH, -1);
const TWO_MONTHS_AGO = shiftMonth(THIS_MONTH, -2);

async function setupFixtures() {
  const login = async (username, password) => {
    const r = await call('POST', '/api/auth/login', { body: { username, password } });
    assert.strictEqual(r.status, 200, `login ${username}: ${JSON.stringify(r.data)}`);
    return r.data.token;
  };
  adminToken = await login('admin', 'AdminTest2026!');
  secretaryToken = await login('secretaire', 'SecretaireTest2026!');

  const level = db
    .prepare(
      `SELECT id FROM levels
       WHERE is_active = 1 AND (name LIKE '2%Bac Sciences Expérimentales' OR name LIKE '2%Bac Sciences Physiques')
       LIMIT 1`
    )
    .get();
  assert.ok(level, 'niveau de test introuvable');
  const subjects = db
    .prepare(`SELECT subject_id FROM level_subjects WHERE level_id = ? LIMIT 2`)
    .all(level.id)
    .map((r) => r.subject_id);
  assert.ok(subjects.length > 0, 'aucune matière liée au niveau de test');

  const teacher = db
    .prepare(
      `INSERT INTO teachers (full_name, phone, remuneration_type, default_percentage, status)
       VALUES ('Prof Test', '0600000000', 'percentage', 50, 'active')`
    )
    .run();
  for (const sid of subjects) {
    db.prepare(
      `INSERT OR IGNORE INTO teacher_subjects (teacher_id, level_id, subject_id, percentage_override, remuneration_mode)
       VALUES (?,?,?,50,'percentage')`
    ).run(teacher.lastInsertRowid, level.id, sid);
  }

  // Élève inscrit il y a 2 mois, tarif 500 DH — paiement partiel le mois dernier.
  const enroll = await call('POST', '/api/students/enrollment', {
    token: adminToken,
    body: {
      full_name: 'Amine Test',
      student_phone: '0612345678',
      level_id: level.id,
      subject_ids: subjects,
      total_price: 500,
      enrollment_date: `${TWO_MONTHS_AGO}-03`,
      start_date: `${TWO_MONTHS_AGO}-03`,
    },
  });
  assert.strictEqual(enroll.status, 201, `inscription: ${JSON.stringify(enroll.data)}`);

  const studentId = enroll.data.student?.id || enroll.data.student_id || enroll.data.id;
  const sub = db.prepare(`SELECT * FROM subscriptions WHERE student_id = ? ORDER BY id DESC LIMIT 1`).get(studentId);
  assert.ok(sub, 'abonnement de test introuvable');

  // Paiement partiel daté du mois dernier : 300 DH sur 500 attendus.
  const partial = await call('POST', '/api/payments', {
    token: secretaryToken,
    body: {
      subscription_id: sub.id,
      amount: 300,
      payment_date: `${LAST_MONTH}-05`,
      payment_method: 'especes',
    },
  });
  assert.strictEqual(partial.status, 201, `paiement partiel: ${JSON.stringify(partial.data)}`);

  return { studentId, subscriptionId: sub.id, teacherId: teacher.lastInsertRowid, levelId: level.id };
}

async function run() {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const fx = await setupFixtures();

  await check('SECRETAIRE ne peut pas consulter la clôture', async () => {
    const r = await call('GET', `/api/monthly-closure/${LAST_MONTH}`, { token: secretaryToken });
    assert.strictEqual(r.status, 403, `attendu 403, reçu ${r.status}`);
  });

  await check('ADMIN obtient la synthèse du mois avec tous les KPI', async () => {
    const r = await call('GET', `/api/monthly-closure/${LAST_MONTH}`, { token: adminToken });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.is_closed, false);
    const s = r.data.summary;
    for (const key of [
      'expected_total',
      'collected_total',
      'remaining_total',
      'students_paid',
      'students_partial',
      'students_late',
      'teacher_share_total',
      'school_share_total',
      'teachers_paid_count',
      'teachers_remaining_count',
    ]) {
      assert.ok(s[key] !== undefined, `KPI manquant : ${key}`);
    }
    assert.ok(s.collected_total >= 300, `encaissé attendu >= 300, reçu ${s.collected_total}`);
  });

  await check('Mois invalide rejeté', async () => {
    const r = await call('GET', '/api/monthly-closure/pas-un-mois', { token: adminToken });
    assert.strictEqual(r.status, 400);
  });

  await check('Dettes anciennes : détail mois par mois, sans fusion', async () => {
    const r = await call('GET', '/api/debts?scope=past', { token: adminToken });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const student = r.data.students.find((s) => s.student_id === fx.studentId);
    assert.ok(student, 'élève en dette introuvable');
    assert.ok(student.months.length >= 1, 'aucun mois détaillé');
    const lastMonthLine = student.months.find((m) => m.month === LAST_MONTH);
    assert.ok(lastMonthLine, `mois ${LAST_MONTH} absent du détail`);
    assert.strictEqual(lastMonthLine.expected, 500);
    assert.strictEqual(lastMonthLine.paid, 300);
    assert.strictEqual(lastMonthLine.remaining, 200);
    assert.strictEqual(lastMonthLine.status, 'partiel');
    const sum = student.months.reduce((a, m) => a + m.remaining, 0);
    assert.strictEqual(Math.round(sum), Math.round(student.total_debt), 'total incohérent avec le détail');
  });

  await check('Une hausse de tarif ne crée pas de dette rétroactive', async () => {
    const before = await call('GET', '/api/debts?scope=past', { token: adminToken });
    const debtBefore = before.data.students.find((s) => s.student_id === fx.studentId).total_debt;

    db.prepare(`UPDATE subscriptions SET total_price = 900 WHERE id = ?`).run(fx.subscriptionId);
    const after = await call('GET', '/api/debts?scope=past', { token: adminToken });
    const student = after.data.students.find((s) => s.student_id === fx.studentId);
    const lastMonthLine = student.months.find((m) => m.month === LAST_MONTH);

    assert.strictEqual(lastMonthLine.expected, 500, 'le mois écoulé a été réévalué au nouveau tarif');
    assert.strictEqual(student.total_debt, debtBefore, 'la dette passée a bougé après une hausse de prix');

    db.prepare(`UPDATE subscriptions SET total_price = 500 WHERE id = ?`).run(fx.subscriptionId);
  });

  await check('SECRETAIRE peut consulter les dettes (relances)', async () => {
    const r = await call('GET', '/api/debts?scope=past', { token: secretaryToken });
    assert.strictEqual(r.status, 200);
  });

  await check('SECRETAIRE ne peut pas clôturer un mois', async () => {
    const r = await call('POST', `/api/monthly-closure/${LAST_MONTH}/close`, { token: secretaryToken });
    assert.strictEqual(r.status, 403, `attendu 403, reçu ${r.status}`);
  });

  let frozen;
  await check('ADMIN clôture le mois écoulé', async () => {
    const r = await call('POST', `/api/monthly-closure/${LAST_MONTH}/close`, { token: adminToken });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.is_closed, true);
    frozen = r.data.summary;
    assert.ok(frozen.collected_total >= 300);
    const row = db.prepare(`SELECT * FROM monthly_closures WHERE month = ?`).get(LAST_MONTH);
    assert.strictEqual(row.status, 'closed');
    const ev = db.prepare(`SELECT * FROM monthly_closure_events WHERE month = ? AND action='close'`).get(LAST_MONTH);
    assert.ok(ev, 'événement de clôture non journalisé');
    const log = db.prepare(`SELECT * FROM activity_logs WHERE action = 'month_closed' ORDER BY id DESC`).get();
    assert.ok(log, 'clôture absente de activity_logs');
  });

  await check('Double clôture refusée', async () => {
    const r = await call('POST', `/api/monthly-closure/${LAST_MONTH}/close`, { token: adminToken });
    assert.strictEqual(r.status, 400);
    assert.ok(/déjà clôturé/.test(r.data.error), r.data.error);
  });

  await check('Paiement daté d’un mois clôturé refusé (423)', async () => {
    const r = await call('POST', '/api/payments', {
      token: secretaryToken,
      body: {
        subscription_id: fx.subscriptionId,
        amount: 200,
        payment_date: `${LAST_MONTH}-20`,
      },
    });
    assert.strictEqual(r.status, 423, `attendu 423, reçu ${r.status} ${JSON.stringify(r.data)}`);
    assert.strictEqual(r.data.code, 'MONTH_LOCKED');
  });

  await check('Versement professeur sur un mois clôturé refusé', async () => {
    const r = await call('POST', '/api/teacher-payments', {
      token: adminToken,
      body: {
        teacher_id: fx.teacherId,
        amount: 50,
        period_start: `${LAST_MONTH}-01`,
        period_end: `${LAST_MONTH}-28`,
        confirm_overpay: true,
      },
    });
    assert.strictEqual(r.status, 423, `attendu 423, reçu ${r.status} ${JSON.stringify(r.data)}`);
  });

  await check('Paiement sur le mois en cours toujours autorisé', async () => {
    const r = await call('POST', '/api/payments', {
      token: secretaryToken,
      body: {
        subscription_id: fx.subscriptionId,
        amount: 100,
        payment_date: TODAY,
      },
    });
    assert.strictEqual(r.status, 201, `attendu 201, reçu ${r.status} ${JSON.stringify(r.data)}`);
  });

  await check('Valeurs figées inchangées malgré un paiement postérieur', async () => {
    const r = await call('GET', `/api/monthly-closure/${LAST_MONTH}`, { token: adminToken });
    assert.strictEqual(r.data.summary.collected_total, frozen.collected_total, 'le snapshot a bougé');
  });

  await check('Réouverture sans motif refusée', async () => {
    const r = await call('POST', `/api/monthly-closure/${LAST_MONTH}/reopen`, { token: adminToken });
    assert.strictEqual(r.status, 400);
    assert.ok(/motif/i.test(r.data.error), r.data.error);
  });

  await check('Réouverture avec motif trop court refusée', async () => {
    const r = await call('POST', `/api/monthly-closure/${LAST_MONTH}/reopen`, {
      token: adminToken,
      body: { reason: 'x' },
    });
    assert.strictEqual(r.status, 400);
  });

  await check('SECRETAIRE ne peut pas réouvrir', async () => {
    const r = await call('POST', `/api/monthly-closure/${LAST_MONTH}/reopen`, {
      token: secretaryToken,
      body: { reason: "Correction d'un paiement enregistré avec un mauvais montant" },
    });
    assert.strictEqual(r.status, 403);
  });

  await check('ADMIN réouvre le mois avec motif — action journalisée', async () => {
    const reason = "Correction d'un paiement enregistré avec un mauvais montant";
    const r = await call('POST', `/api/monthly-closure/${LAST_MONTH}/reopen`, {
      token: adminToken,
      body: { reason },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.is_closed, false);
    assert.strictEqual(r.data.closure.status, 'reopened');
    assert.strictEqual(r.data.closure.reopen_reason, reason);
    const ev = db.prepare(`SELECT * FROM monthly_closure_events WHERE month = ? AND action='reopen'`).get(LAST_MONTH);
    assert.strictEqual(ev.reason, reason);
    const log = db.prepare(`SELECT * FROM activity_logs WHERE action = 'month_reopened' ORDER BY id DESC`).get();
    assert.ok(log, 'réouverture absente de activity_logs');
  });

  await check('Correction possible après réouverture', async () => {
    const r = await call('POST', '/api/payments', {
      token: secretaryToken,
      body: {
        subscription_id: fx.subscriptionId,
        amount: 200,
        payment_date: `${LAST_MONTH}-20`,
      },
    });
    assert.strictEqual(r.status, 201, `attendu 201, reçu ${r.status} ${JSON.stringify(r.data)}`);
  });

  await check('La dette du mois corrigé disparaît', async () => {
    const r = await call('GET', '/api/debts?scope=past', { token: adminToken });
    const student = r.data.students.find((s) => s.student_id === fx.studentId);
    const lastMonthLine = student?.months.find((m) => m.month === LAST_MONTH);
    assert.ok(!lastMonthLine, 'le mois soldé apparaît encore comme impayé');
  });

  await check('Re-clôture après correction met à jour le snapshot', async () => {
    const r = await call('POST', `/api/monthly-closure/${LAST_MONTH}/close`, { token: adminToken });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.ok(
      r.data.summary.collected_total > frozen.collected_total,
      `snapshot non rafraîchi : ${r.data.summary.collected_total} vs ${frozen.collected_total}`
    );
    const events = db.prepare(`SELECT COUNT(*) AS c FROM monthly_closure_events WHERE month = ?`).get(LAST_MONTH);
    assert.strictEqual(events.c, 3, `attendu 3 événements, reçu ${events.c}`);
  });

  await check('Clôture d’un mois futur refusée', async () => {
    const future = shiftMonth(THIS_MONTH, 2);
    const r = await call('POST', `/api/monthly-closure/${future}/close`, { token: adminToken });
    assert.strictEqual(r.status, 400);
  });

  await check('Liste des mois avec statuts', async () => {
    const r = await call('GET', '/api/monthly-closure/months', { token: adminToken });
    assert.strictEqual(r.status, 200);
    const entry = r.data.months.find((m) => m.month === LAST_MONTH);
    assert.strictEqual(entry.status, 'closed');
    const open = r.data.months.find((m) => m.month === THIS_MONTH);
    assert.strictEqual(open.status, 'open');
  });

  await check('Migrations rejouables sans effet de bord', async () => {
    const { applyV2Migrations } = require('../db/migrationsV2');
    const before = db.prepare(`SELECT COUNT(*) AS c FROM monthly_closures`).get().c;
    applyV2Migrations(db);
    applyV2Migrations(db);
    const after = db.prepare(`SELECT COUNT(*) AS c FROM monthly_closures`).get().c;
    assert.strictEqual(before, after);
  });

  server.close();

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? '  OK  ' : ' FAIL '} ${r.name}${r.ok ? '' : `\n         → ${r.error}`}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} tests réussis`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
}

run().catch((e) => {
  console.error(e);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
});
