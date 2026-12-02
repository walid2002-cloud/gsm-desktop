const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { isPostgres, getDatabaseUrl, createPgDatabase } = require('./pgBridge');

/**
 * GSM_DB_PATH : défini par Electron (production / dev) → `…/userData/gsm.sqlite` (persistant).
 * Sans variable (tests / outils) : dossier local `gsm-data-dev` du projet uniquement.
 * DATABASE_URL / GSM_DATABASE_URL : PostgreSQL (web / Vercel / hébergement distant).
 */
const defaultDbPath = path.join(
  process.env.GSM_USER_DATA || path.join(__dirname, '..', '..', '..', 'gsm-data-dev'),
  'gsm.sqlite'
);

function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function isRemoteMode() {
  return (
    isPostgres() ||
    process.env.APP_MODE === 'remote' ||
    process.env.GSM_APP_MODE === 'remote'
  );
}

function localOrRequiredSecret(envName, localFallback) {
  if (process.env[envName]) return process.env[envName];
  if (isRemoteMode()) {
    throw new Error(`${envName} est requis en production / PostgreSQL.`);
  }
  return localFallback;
}

let db;
let dbPath;
const engine = isPostgres() ? 'postgres' : 'sqlite';

if (engine === 'postgres') {
  dbPath = 'postgres';
  db = createPgDatabase(getDatabaseUrl());
  const pgSchema = fs.readFileSync(path.join(__dirname, 'schema.pg.sql'), 'utf8');
  db.exec(pgSchema);
} else {
  const Database = require('better-sqlite3');
  dbPath = process.env.GSM_DB_PATH || defaultDbPath;
  ensureDir(dbPath);
  db = new Database(dbPath);
  db.engine = 'sqlite';
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
}

function runMigrations() {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  db.exec(schema);
}

function migrateColumns() {
  const studentCols = db.prepare(`PRAGMA table_info(students)`).all();
  const studentNames = new Set(studentCols.map((c) => c.name));
  if (!studentNames.has('enrollment_date')) {
    db.exec(`ALTER TABLE students ADD COLUMN enrollment_date TEXT;`);
  }
  if (!studentNames.has('updated_at')) {
    db.exec(`ALTER TABLE students ADD COLUMN updated_at TEXT;`);
  }

  const subCols = db.prepare(`PRAGMA table_info(subscriptions)`).all();
  const subNames = new Set(subCols.map((c) => c.name));
  if (!subNames.has('billing_rule')) {
    db.exec(`ALTER TABLE subscriptions ADD COLUMN billing_rule TEXT;`);
  }
  if (!subNames.has('first_payment_override')) {
    db.exec(`ALTER TABLE subscriptions ADD COLUMN first_payment_override REAL;`);
  }
  if (!subNames.has('billing_period_start')) {
    db.exec(`ALTER TABLE subscriptions ADD COLUMN billing_period_start TEXT;`);
  }

  const levelCols = db.prepare(`PRAGMA table_info(levels)`).all();
  const levelNames = new Set(levelCols.map((c) => c.name));
  if (!levelNames.has('is_active')) {
    db.exec(`ALTER TABLE levels ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS pricing_packs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      pack_price REAL,
      pack_type TEXT NOT NULL DEFAULT 'full' CHECK(pack_type IN ('full','single_subject','flexible')),
      is_active INTEGER NOT NULL DEFAULT 1,
      valid_from TEXT NOT NULL DEFAULT (date('now')),
      valid_to TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS pricing_pack_levels (
      pack_id INTEGER NOT NULL REFERENCES pricing_packs(id) ON DELETE CASCADE,
      level_id INTEGER NOT NULL REFERENCES levels(id) ON DELETE CASCADE,
      PRIMARY KEY (pack_id, level_id)
    );
    CREATE TABLE IF NOT EXISTS pricing_pack_subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pack_id INTEGER NOT NULL REFERENCES pricing_packs(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      fixed_teacher_amount REAL NOT NULL DEFAULT 0,
      UNIQUE(pack_id, subject_id)
    );
    CREATE TABLE IF NOT EXISTS teacher_remuneration_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level_id INTEGER NOT NULL REFERENCES levels(id),
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      teacher_id INTEGER NOT NULL REFERENCES teachers(id),
      remuneration_mode TEXT NOT NULL CHECK(remuneration_mode IN ('percentage','fixed_per_student')),
      fixed_amount REAL,
      percentage REAL,
      valid_from TEXT NOT NULL,
      valid_to TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const tsCols = db.prepare(`PRAGMA table_info(teacher_subjects)`).all();
  const tsNames = new Set(tsCols.map((c) => c.name));
  if (!tsNames.has('remuneration_mode')) {
    db.exec(`ALTER TABLE teacher_subjects ADD COLUMN remuneration_mode TEXT DEFAULT 'percentage';`);
  }
  if (!tsNames.has('fixed_amount_per_student')) {
    db.exec(`ALTER TABLE teacher_subjects ADD COLUMN fixed_amount_per_student REAL;`);
  }
  if (!tsNames.has('notes')) {
    db.exec(`ALTER TABLE teacher_subjects ADD COLUMN notes TEXT;`);
  }
  if (!tsNames.has('valid_from')) {
    db.exec(`ALTER TABLE teacher_subjects ADD COLUMN valid_from TEXT;`);
    db.exec(`UPDATE teacher_subjects SET valid_from = date('now') WHERE valid_from IS NULL;`);
  }
  if (!tsNames.has('valid_to')) {
    db.exec(`ALTER TABLE teacher_subjects ADD COLUMN valid_to TEXT;`);
  }

  const ssCols = db.prepare(`PRAGMA table_info(subscription_subjects)`).all();
  const ssNames = new Set(ssCols.map((c) => c.name));
  if (!ssNames.has('remuneration_mode')) {
    db.exec(`ALTER TABLE subscription_subjects ADD COLUMN remuneration_mode TEXT DEFAULT 'percentage';`);
  }
  if (!ssNames.has('fixed_amount_per_student')) {
    db.exec(`ALTER TABLE subscription_subjects ADD COLUMN fixed_amount_per_student REAL;`);
  }
}

/** Niveaux lycée avec filières exactes (non destructif). */
/**
 * 2ème Bac PC et SVT sont fusionnés en « 2ème Bac Sciences Expérimentales »,
 * et les 1ères Bac SM/Éco/Exp en « 1ère Bac » (voir `db/levelMerge.js`) :
 * ne jamais les réinsérer ici, sinon la fusion recréerait des niveaux vides
 * à chaque démarrage.
 */
const NEW_LYCEE_LEVELS = [
  'Tronc commun',
  '1ère Bac',
  '2ème Bac Sciences Économiques',
  '2ème Bac Sciences Expérimentales',
];

const LEGACY_LEVEL_RENAMES = [
  ['2ème Bac', '2ème Bac Sciences Expérimentales'],
];

const EXTRA_SUBJECTS = [
  'Économie générale et statistiques',
  'Comptabilité',
  'Organisation des Entreprises',
  'SI',
];

/** Matières de référence lycée (seed + liaisons niveaux vides). */
const DEFAULT_LYCEE_SUBJECT_NAMES = [
  'Mathématiques',
  'Physique-Chimie',
  'Français',
  'Arabe',
  'Histoire-Géographie',
  'Éducation Islamique',
  'SVT',
  'Anglais',
  'Philosophie',
];

/** Matières par filière pour liaison automatique des niveaux vides. */
const FILIERE_SUBJECTS = {
  '2ème Bac Sciences Économiques': [
    'Comptabilité',
    'Économie générale et statistiques',
    'Organisation des Entreprises',
    'Mathématiques',
  ],
  '2ème Bac Sciences Expérimentales': [
    'SVT',
    'Mathématiques',
    'Physique-Chimie',
    'Philosophie',
  ],
  '2ème Bac Sciences Mathématiques': [
    'Mathématiques',
    'Physique-Chimie',
    'SVT',
    'Français',
    'Anglais',
    'Philosophie',
    'Éducation Islamique',
  ],
  '1ère Bac': [
    'Français',
    'Mathématiques',
    'Physique-Chimie',
    'Éducation Islamique',
    'Histoire-Géographie',
    'Arabe',
    'SI',
  ],
  'Tronc commun': ['Physique-Chimie', 'SVT', 'Français', 'Mathématiques'],
};

function migrateLevelsAndSubjects() {
  const migKey = 'gsm.levels_filiere_v1';
  const done = db.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(migKey);

  const insSub = db.prepare('INSERT OR IGNORE INTO subjects (name) VALUES (?)');
  for (const s of EXTRA_SUBJECTS) insSub.run(s);

  const insLevel = db.prepare('INSERT OR IGNORE INTO levels (cycle, name) VALUES (?, ?)');
  for (const name of NEW_LYCEE_LEVELS) insLevel.run('lycee', name);

  if (!done) {
    for (const [oldName, newName] of LEGACY_LEVEL_RENAMES) {
      const row = db.prepare(`SELECT id FROM levels WHERE cycle = 'lycee' AND name = ?`).get(oldName);
      if (row) {
        const exists = db.prepare(`SELECT id FROM levels WHERE cycle = 'lycee' AND name = ?`).get(newName);
        if (!exists) {
          db.prepare(`UPDATE levels SET name = ? WHERE id = ?`).run(newName, row.id);
        }
      }
    }
    db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')`).run(migKey);
  }

  const ins = db.prepare('INSERT OR IGNORE INTO level_subjects (level_id, subject_id) VALUES (?, ?)');
  for (const [levelName, subjectNames] of Object.entries(FILIERE_SUBJECTS)) {
    const lev = db.prepare(`SELECT id FROM levels WHERE cycle = 'lycee' AND name = ?`).get(levelName);
    if (!lev) continue;
    const { c } = db.prepare(`SELECT COUNT(*) AS c FROM level_subjects WHERE level_id = ?`).get(lev.id);
    if (c > 0) continue;
    for (const name of subjectNames) {
      const s = db.prepare(`SELECT id FROM subjects WHERE name = ?`).get(name);
      if (s) ins.run(lev.id, s.id);
    }
  }
}

const DEFAULT_LYCEE_LEVEL_NAMES = NEW_LYCEE_LEVELS;
const DEFAULT_COLLEGE_LEVEL_NAMES = ['3ème année collège'];
/** Le primaire est une classe unique (fusion des 6 années) — voir `db/levelMerge.js`. */
const DEFAULT_PRIMAIRE_LEVEL_NAMES = ['Primaire'];

function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (count > 0) return;

  const defaultPass = localOrRequiredSecret('GSM_DEFAULT_ADMIN_PASSWORD', 'AdminGSM2026!');
  const hash = bcrypt.hashSync(defaultPass, 10);
  db.prepare(
    `INSERT INTO users (name, username, password_hash, role, status) VALUES (?, ?, ?, 'ADMIN', 'active')`
  ).run('Administrateur GSM', 'admin', hash);

  const levels = [
    ...DEFAULT_PRIMAIRE_LEVEL_NAMES.map((n) => ['primaire', n]),
    ...DEFAULT_COLLEGE_LEVEL_NAMES.map((n) => ['college', n]),
    ...NEW_LYCEE_LEVELS.map((n) => ['lycee', n]),
  ];
  const insLevel = db.prepare('INSERT OR IGNORE INTO levels (cycle, name) VALUES (?, ?)');
  for (const [c, n] of levels) insLevel.run(c, n);

  const insSub = db.prepare('INSERT OR IGNORE INTO subjects (name) VALUES (?)');
  for (const s of DEFAULT_LYCEE_SUBJECT_NAMES) insSub.run(s);

  const settings = [
    ['pricing.pack1', '400'],
    ['pricing.pack2', '600'],
    ['pricing.pack3', '800'],
    ['receipt.prefix', 'GSM'],
  ];
  const insSet = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of settings) insSet.run(k, v);

  db.prepare(
    `INSERT INTO activity_logs (user_id, action, details) VALUES (NULL, 'bootstrap', ?)`
  ).run(
    JSON.stringify({
      message: 'Premier lancement : comptes admin et secrétaire par défaut (voir README).',
      defaultPasswordNote: 'Mot de passe par défaut défini (changer après connexion).',
    })
  );
}

/**
 * Pour chaque niveau encore sans aucune matière dans `level_subjects`, lie un jeu de matières par défaut.
 * N’écrase pas un niveau déjà configuré par l’admin (au moins une liaison existante).
 */
function ensureDefaultLevelSubjectLinks() {
  const ins = db.prepare('INSERT OR IGNORE INTO level_subjects (level_id, subject_id) VALUES (?, ?)');
  const collegeNames = ['Mathématiques', 'Physique-Chimie', 'SVT', 'Français'];
  const primaireNames = ['Français', 'Arabe', 'Mathématiques'];

  function linkIfLevelEmpty(cycle, levelName, subjectNames) {
    const lev = db.prepare(`SELECT id FROM levels WHERE cycle = ? AND name = ?`).get(cycle, levelName);
    if (!lev) return;
    const { c } = db.prepare(`SELECT COUNT(*) AS c FROM level_subjects WHERE level_id = ?`).get(lev.id);
    if (c > 0) return;
    for (const name of subjectNames) {
      const s = db.prepare(`SELECT id FROM subjects WHERE name = ?`).get(name);
      if (s) ins.run(lev.id, s.id);
    }
  }

  for (const name of DEFAULT_LYCEE_LEVEL_NAMES) {
    linkIfLevelEmpty('lycee', name, FILIERE_SUBJECTS[name] || DEFAULT_LYCEE_SUBJECT_NAMES);
  }
  for (const name of DEFAULT_COLLEGE_LEVEL_NAMES) linkIfLevelEmpty('college', name, collegeNames);
  for (const name of DEFAULT_PRIMAIRE_LEVEL_NAMES) linkIfLevelEmpty('primaire', name, primaireNames);
}

/**
 * Compte secrétaire par défaut + migration unique : si un utilisateur `secretaire` existe déjà avec un hash
 * qui ne correspond pas au mot de passe documenté (bases de test / anciennes versions), on le réaligne une fois.
 */
function ensureDefaultSecretaryUser() {
  const pass = process.env.GSM_DEFAULT_SECRETARY_PASSWORD
    || (isRemoteMode() ? null : 'SecretaireGSM2026!');
  if (!pass) return;
  const hash = bcrypt.hashSync(pass, 10);

  let row = db.prepare(`SELECT id, password_hash FROM users WHERE lower(trim(username)) = 'secretaire'`).get();
  if (!row) {
    db.prepare(
      `INSERT INTO users (name, username, password_hash, role, status) VALUES (?, ?, ?, 'SECRETAIRE', 'active')`
    ).run('Secrétaire GSM', 'secretaire', hash);
    row = db.prepare(`SELECT id, password_hash FROM users WHERE lower(trim(username)) = 'secretaire'`).get();
    try {
      db.prepare(`INSERT INTO activity_logs (user_id, action, details) VALUES (NULL, 'bootstrap_secretary', ?)`).run(
        'Compte secrétaire par défaut créé (username: secretaire).'
      );
    } catch {
      /* ignore */
    }
  }

  const migKey = 'gsm.secretary_default_password_sync_v1';
  const migrated = db.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(migKey);
  if (!migrated && row && !bcrypt.compareSync(pass, row.password_hash)) {
    db.prepare(`UPDATE users SET password_hash = ?, status = 'active' WHERE id = ?`).run(hash, row.id);
    try {
      db.prepare(`INSERT INTO activity_logs (user_id, action, details) VALUES (NULL, 'bootstrap_secretary', ?)`).run(
        'Mot de passe du compte secretaire réaligné sur le mot de passe par défaut (migration unique).'
      );
    } catch {
      /* ignore */
    }
  }
  db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')`).run(migKey);
}

const { applyV2Migrations } = require('./migrationsV2');
const { applyLevelMerges, applyBac1Merge } = require('./levelMerge');

if (engine !== 'postgres') {
  runMigrations();
  migrateColumns();
}
applyV2Migrations(db);
seedIfEmpty();
migrateLevelsAndSubjects();
ensureDefaultLevelSubjectLinks();
ensureDefaultSecretaryUser();

// Primaire en classe unique + fusion 2Bac PC/SVT. Idempotent (verrou en `settings`).
const levelMergeReport = applyLevelMerges(db);
if (levelMergeReport) {
  console.log('[gsm] Fusion des niveaux appliquée :', JSON.stringify(levelMergeReport));
}

const bac1MergeReport = applyBac1Merge(db);
if (bac1MergeReport) {
  console.log('[gsm] Fusion 1ère Bac appliquée :', JSON.stringify(bac1MergeReport));
}

module.exports = { db, dbPath, engine, isRemoteMode };

const { seedDefaultPacks, syncTeacherSubjectsFromPacks } = require('../services/packPricing');
seedDefaultPacks();
syncTeacherSubjectsFromPacks();

const { applyOfficialTeacherRoster } = require('../services/officialTeacherRoster');
try {
  const rosterReport = applyOfficialTeacherRoster(db);
  if (rosterReport) {
    console.log('[gsm] Configuration professeurs officielle appliquée :', JSON.stringify(rosterReport));
  }
} catch (e) {
  console.error('[gsm] Configuration professeurs officielle :', e.message);
}

const { applyKnownRatesToAssignments } = require('../services/packPricing');
try {
  applyKnownRatesToAssignments();
} catch (e) {
  console.error('[gsm] Application des tarifs :', e.message);
}

const { backfillSubjectHistoryFromSubscriptions } = require('../services/studentSubjectAnalysis');
backfillSubjectHistoryFromSubscriptions();

const {
  migrateFilierePlaceholderStudents,
  countActiveStudentsOnPlaceholders,
  ensureLevelActiveColumn,
} = require('../services/filiereMigration');
const { hidePlaceholderLevels } = require('../services/activeLevels');

ensureLevelActiveColumn(db);
hidePlaceholderLevels(db);

const filiereMigKey = 'gsm.filiere_students_migrated_v2';
if (!db.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(filiereMigKey)) {
  if (countActiveStudentsOnPlaceholders(db) > 0) {
    migrateFilierePlaceholderStudents(db);
  } else {
    hidePlaceholderLevels(db);
  }
  db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')`).run(filiereMigKey);
}

const placeholderHiddenKey = 'gsm.placeholder_levels_hidden_v3';
if (!db.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(placeholderHiddenKey)) {
  hidePlaceholderLevels(db);
  db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')`).run(placeholderHiddenKey);
}
