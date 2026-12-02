/**
 * Crée ou met à jour des comptes GSM à partir de variables d’environnement.
 * N’écrit jamais le mot de passe en clair (uniquement un hash bcrypt).
 *
 * GSM_CENTER_USERS = JSON
 *   [{ "username":"email", "aliases":["ancien"], "name":"...", "role":"ADMIN"|"SECRETAIRE", "password":"..." }]
 */
const bcrypt = require('bcryptjs');
const { db } = require('../server/src/db/database');

function loadSpecs() {
  const raw = process.env.GSM_CENTER_USERS;
  if (!raw) {
    console.error('GSM_CENTER_USERS (JSON) est requis.');
    process.exit(2);
  }
  let specs;
  try {
    specs = JSON.parse(raw);
  } catch {
    console.error('GSM_CENTER_USERS n’est pas un JSON valide.');
    process.exit(2);
  }
  if (!Array.isArray(specs) || !specs.length) {
    console.error('GSM_CENTER_USERS doit être un tableau non vide.');
    process.exit(2);
  }
  return specs;
}

function findExisting(username, aliases) {
  const keys = [username, ...(aliases || [])]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  const unique = [...new Set(keys)];
  const placeholders = unique.map(() => '?').join(', ');
  return db
    .prepare(`SELECT * FROM users WHERE lower(trim(username)) IN (${placeholders})`)
    .all(...unique);
}

function upsertSpec(spec) {
  const username = String(spec.username || '').trim().toLowerCase();
  const name = String(spec.name || '').trim();
  const role = spec.role;
  const password = spec.password;
  if (!username || !name || !password || (role !== 'ADMIN' && role !== 'SECRETAIRE')) {
    throw new Error('Spécification invalide (username, name, role, password).');
  }
  const hash = bcrypt.hashSync(password, 10);
  const rows = findExisting(username, spec.aliases);
  const preferred = rows.find((r) => String(r.username).toLowerCase() === username) || rows[0];
  if (preferred) {
    db.prepare(
      `UPDATE users
          SET name = ?, username = ?, role = ?, password_hash = ?, status = 'active', must_change_password = 1
        WHERE id = ?`
    ).run(name, username, role, hash, preferred.id);
    for (const extra of rows.filter((r) => r.id !== preferred.id)) {
      db.prepare(`UPDATE users SET status = 'disabled' WHERE id = ?`).run(extra.id);
    }
    return { action: 'updated', id: preferred.id, username, role };
  }
  const r = db
    .prepare(
      `INSERT INTO users (name, username, password_hash, role, status, must_change_password)
       VALUES (?, ?, ?, ?, 'active', 1)`
    )
    .run(name, username, hash, role);
  return { action: 'created', id: Number(r.lastInsertRowid), username, role };
}

const specs = loadSpecs();
const report = db.transaction(() => specs.map(upsertSpec))();

for (const row of report) {
  const stored = db
    .prepare(`SELECT username, role, status, must_change_password, password_hash FROM users WHERE id = ?`)
    .get(row.id);
  const bcryptOk = typeof stored.password_hash === 'string' && stored.password_hash.startsWith('$2');
  console.log(
    `${row.action} ${stored.username} ${stored.role} status=${stored.status} must_change=${stored.must_change_password} bcrypt=${bcryptOk ? 'yes' : 'NO'}`
  );
}

const all = db
  .prepare(`SELECT username, role, status FROM users WHERE status = 'active' ORDER BY role, username`)
  .all();
console.log('actifs :', all.map((u) => `${u.username}/${u.role}`).join(', '));
