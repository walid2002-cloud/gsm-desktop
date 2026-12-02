/**
 * Contrôles lecture seule sur la SQLite locale (auth, rôles, volumes, retards, parts profs).
 * N’écrit rien et ne remplace pas la base.
 */
const path = require('path');
const Database = require('better-sqlite3');

const dbPath =
  process.env.GSM_DB_PATH ||
  path.join(process.env.HOME || '', 'Library/Application Support/gsm-school-desktop/gsm.sqlite');

const db = new Database(dbPath, { readonly: true, fileMustExist: true });

function count(sql, params = []) {
  return Number(db.prepare(sql).get(...params).c);
}

const report = { dbPath, ok: true, checks: [] };

function check(name, pass, detail) {
  report.checks.push({ name, pass, detail });
  if (!pass) report.ok = false;
  console.log(`${pass ? 'OK' : 'KO'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const users = db.prepare(`SELECT username, role, status, password_hash FROM users`).all();
const admin = users.find((u) => String(u.username).toLowerCase() === 'admin' && u.role === 'ADMIN');
const secretaire = users.find((u) => String(u.username).toLowerCase() === 'secretaire' && u.role === 'SECRETAIRE');
check('compte ADMIN', Boolean(admin && admin.status === 'active'), admin ? `id rôle ${admin.role}` : 'absent');
check(
  'compte SECRETAIRE',
  Boolean(secretaire && secretaire.status === 'active'),
  secretaire ? `id rôle ${secretaire.role}` : 'absent'
);
if (admin) {
  check('hash mot de passe admin', Boolean(admin.password_hash && admin.password_hash.startsWith('$2')), 'bcrypt');
}

const students = count(`SELECT COUNT(*) AS c FROM students`);
const teachers = count(`SELECT COUNT(*) AS c FROM teachers`);
const subscriptions = count(`SELECT COUNT(*) AS c FROM subscriptions`);
const payments = count(`SELECT COUNT(*) AS c FROM payments`);
check('élèves', students > 0, String(students));
check('professeurs', teachers > 0, String(teachers));
check('inscriptions', subscriptions > 0, String(subscriptions));
check('paiements', payments > 0, String(payments));

const late = count(
  `SELECT COUNT(*) AS c FROM subscriptions
    WHERE status = 'active' AND payment_status IN ('en_retard','non_paye','partiel')`
);
check('échéances / retards (abonnements ouverts)', true, `${late} à suivre`);

const teacherShares = db
  .prepare(
    `SELECT COUNT(*) AS c FROM subscription_subjects
      WHERE teacher_id IS NOT NULL AND (teacher_amount IS NOT NULL OR teacher_percentage IS NOT NULL)`
  )
  .get().c;
check('parts professeurs sur inscriptions', Number(teacherShares) > 0, String(teacherShares));

const rates = db
  .prepare(
    `SELECT COUNT(*) AS c FROM teacher_subjects
      WHERE remuneration_mode IS NOT NULL`
  )
  .get().c;
check('affectations / rémunérations professeurs', Number(rates) > 0, String(rates));

const receipts = count(`SELECT COUNT(*) AS c FROM receipts`);
check('reçus (base des PDF / impressions)', receipts >= 0, String(receipts));

const roles = db.prepare(`SELECT role, COUNT(*) AS c FROM users GROUP BY role`).all();
check(
  'rôles limités à ADMIN/SECRETAIRE',
  roles.every((r) => r.role === 'ADMIN' || r.role === 'SECRETAIRE'),
  roles.map((r) => `${r.role}=${r.c}`).join(', ')
);

db.close();
console.log(report.ok ? '\nVérifications lecture : OK' : '\nVérifications lecture : échec');
process.exit(report.ok ? 0 : 1);
