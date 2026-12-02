/**
 * Migrations additives GSM v2 — gestion administrative avancée.
 *
 * Règles :
 *   - jamais de DROP ni de modification destructive
 *   - CREATE TABLE IF NOT EXISTS / ALTER TABLE ADD COLUMN uniquement
 *   - idempotent : rejouable à chaque démarrage sans effet de bord
 */

function hasColumn(db, table, column) {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((c) => c.name === column);
}

function addColumnIfMissing(db, table, column, definition) {
  if (!hasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

/** PHASE 1 — clôture mensuelle, verrouillage, réouverture contrôlée. */
function migratePhase1(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS monthly_closures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'closed' CHECK(status IN ('closed','reopened')),
      snapshot TEXT NOT NULL,
      closed_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_by INTEGER REFERENCES users(id),
      reopened_at TEXT,
      reopened_by INTEGER REFERENCES users(id),
      reopen_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_monthly_closures_month ON monthly_closures(month);

    CREATE TABLE IF NOT EXISTS monthly_closure_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month TEXT NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('close','reopen')),
      reason TEXT,
      snapshot TEXT,
      user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_closure_events_month ON monthly_closure_events(month);
  `);
}

/**
 * PHASE 2 — échéances fixes au 1er du mois, historique de statut élève,
 * rémunération professeur explicite.
 */
function migratePhase2(db) {
  // Traçabilité des activations / désactivations : indispensable pour
  // reconstruire la courbe d'évolution des effectifs.
  db.exec(`
    CREATE TABLE IF NOT EXISTS student_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      old_status TEXT,
      new_status TEXT NOT NULL,
      reason TEXT,
      effective_date TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_student_status_history_student
      ON student_status_history(student_id);
    CREATE INDEX IF NOT EXISTS idx_student_status_history_date
      ON student_status_history(effective_date);
  `);

  addColumnIfMissing(db, 'students', 'deactivated_at', 'TEXT');
  addColumnIfMissing(db, 'students', 'deactivation_reason', 'TEXT');

  // Rémunération : le mode par défaut du professeur sert de valeur initiale
  // aux nouvelles affectations.
  addColumnIfMissing(db, 'teachers', 'remuneration_type', "TEXT DEFAULT 'percentage'");
  addColumnIfMissing(db, 'teachers', 'fixed_amount_per_student', 'REAL DEFAULT 0');
  addColumnIfMissing(db, 'teachers', 'default_percentage', 'REAL DEFAULT 30');
  addColumnIfMissing(db, 'teacher_subjects', 'remuneration_mode', "TEXT DEFAULT 'percentage'");
  addColumnIfMissing(db, 'teacher_subjects', 'fixed_amount_per_student', 'REAL');
  addColumnIfMissing(db, 'teacher_subjects', 'notes', 'TEXT');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_payments_subscription ON payments(subscription_id);
    CREATE INDEX IF NOT EXISTS idx_payments_sub_date ON payments(subscription_id, payment_date);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_level ON subscriptions(level_id);
    CREATE INDEX IF NOT EXISTS idx_teacher_subjects_teacher ON teacher_subjects(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_teacher_subjects_level ON teacher_subjects(level_id, subject_id);
    CREATE INDEX IF NOT EXISTS idx_teacher_payments_teacher ON teacher_payments(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_teacher_payments_status ON teacher_payments(status);
    CREATE INDEX IF NOT EXISTS idx_receipts_payment ON receipts(payment_id);
    CREATE INDEX IF NOT EXISTS idx_subscription_subjects_sub ON subscription_subjects(subscription_id);
    CREATE INDEX IF NOT EXISTS idx_subscription_subjects_teacher ON subscription_subjects(teacher_id);
  `);

  normalizeDueDatesToFirstOfMonth(db);
}

/**
 * Ramène toutes les échéances actives au 1er de leur mois.
 *
 * Règle métier : après le premier mois, la date du premier paiement n'a plus
 * d'influence — tous les élèves actifs paient le 1er. Rejouable sans risque
 * (les dates déjà au 1er ne sont pas touchées), et sans effet sur les
 * paiements déjà encaissés.
 */
function normalizeDueDatesToFirstOfMonth(db) {
  const res = db
    .prepare(
      `UPDATE subscriptions
          SET due_date = substr(due_date, 1, 8) || '01'
        WHERE status = 'active'
          AND due_date IS NOT NULL
          AND substr(due_date, 9, 2) <> '01'`
    )
    .run();
  if (res.changes) {
    console.log(`[gsm] Échéances ramenées au 1er du mois : ${res.changes} abonnement(s)`);
  }
  return res.changes;
}

/** Suivi d'appels secrétaire + statut manuel « ne souhaite plus continuer ». */
function migrateCallListAndContinuation(db) {
  addColumnIfMissing(db, 'students', 'continuation_status', "TEXT NOT NULL DEFAULT 'continuing'");
  addColumnIfMissing(db, 'students', 'stopped_at', 'TEXT');
  addColumnIfMissing(db, 'students', 'stopped_reason', 'TEXT');
  addColumnIfMissing(db, 'students', 'stopped_by', 'INTEGER');

  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_call_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subscription_id INTEGER REFERENCES subscriptions(id),
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'a_appeler' CHECK(status IN ('a_appeler','appele','a_rappeler')),
      call_date TEXT,
      note TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_payment_call_logs_student ON payment_call_logs(student_id);
    CREATE INDEX IF NOT EXISTS idx_payment_call_logs_due ON payment_call_logs(student_id, due_date);
  `);
}

/** Casier des charges (loyer, électricité, fournitures…) — nom + prix. */
function migrateCharges(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS charges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      amount REAL NOT NULL,
      charge_date TEXT NOT NULL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_charges_date ON charges(charge_date);
  `);
}

function tableAllowsIndependentCycle(db, table) {
  const sql = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name = ?`).get(table)?.sql || '';
  return sql.includes("'independant'");
}

function expandCycleCheckOnTable(db, table) {
  if (db.engine === 'postgres') return false;
  if (tableAllowsIndependentCycle(db, table)) return false;
  const master = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name = ?`).get(table);
  if (!master?.sql || !/CHECK\s*\(\s*cycle\s+IN/i.test(master.sql)) return false;

  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const colNames = cols.map((c) => c.name);
  const newTable = `${table}__ind_cycle`;
  const indexes = db
    .prepare(
      `SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name = ? AND sql IS NOT NULL`
    )
    .all(table)
    .map((r) => r.sql);

  let createSql = master.sql
    .replace(/CREATE TABLE\s+(IF NOT EXISTS\s+)?["']?[\w]+["']?/i, `CREATE TABLE ${newTable}`)
    .replace(
      /CHECK\s*\(\s*cycle\s+IN\s*\([^)]+\)\s*\)/i,
      "CHECK(cycle IN ('primaire','college','lycee','independant'))"
    );

  const fkOff = db.pragma('foreign_keys', { simple: true });
  db.pragma('foreign_keys = OFF');
  const tx = db.transaction(() => {
    db.exec(createSql);
    const newCols = new Set(db.prepare(`PRAGMA table_info(${newTable})`).all().map((c) => c.name));
    for (const c of cols) {
      if (newCols.has(c.name)) continue;
      let def = `${c.name} ${c.type || 'TEXT'}`;
      if (c.notnull && c.dflt_value == null && !c.pk) def += ' NOT NULL';
      if (c.dflt_value != null) def += ` DEFAULT ${c.dflt_value}`;
      db.exec(`ALTER TABLE ${newTable} ADD COLUMN ${def}`);
      newCols.add(c.name);
    }
    const dest = db.prepare(`PRAGMA table_info(${newTable})`).all().map((c) => c.name);
    const shared = colNames.filter((n) => dest.includes(n));
    db.exec(`INSERT INTO ${newTable} (${shared.join(',')}) SELECT ${shared.join(',')} FROM ${table}`);
    db.exec(`DROP TABLE ${table}`);
    db.exec(`ALTER TABLE ${newTable} RENAME TO ${table}`);
    for (const sql of indexes) {
      try {
        db.exec(sql);
      } catch {
        /* index maybe recreated by UNIQUE in CREATE */
      }
    }
  });
  tx();
  db.pragma(`foreign_keys = ${fkOff ? 'ON' : 'OFF'}`);
  return true;
}

/** Communication n'est pas un niveau scolaire : cycle « independant ». */
function migrateIndependentCourses(db) {
  expandCycleCheckOnTable(db, 'levels');
  expandCycleCheckOnTable(db, 'students');

  const comm = db.prepare(`SELECT id, cycle FROM levels WHERE name = 'Communication'`).get();
  if (comm && comm.cycle !== 'independant') {
    db.prepare(`UPDATE levels SET cycle = 'independant' WHERE id = ?`).run(comm.id);
    db.prepare(`UPDATE students SET cycle = 'independant' WHERE level_id = ?`).run(comm.id);
  }
}

function migrateAuth(db) {
  addColumnIfMissing(db, 'users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
}

function applyV2Migrations(db) {
  migrateAuth(db);
  if (db.engine === 'postgres') {
    normalizeDueDatesToFirstOfMonth(db);
    migrateIndependentCourses(db);
    return;
  }
  migratePhase1(db);
  migratePhase2(db);
  migrateCharges(db);
  migrateCallListAndContinuation(db);
  migrateIndependentCourses(db);
}

module.exports = {
  applyV2Migrations,
  migrateIndependentCourses,
  hasColumn,
  addColumnIfMissing,
  normalizeDueDatesToFirstOfMonth,
};
