/**
 * Export JSON complet de la base PostgreSQL (sauvegarde téléchargeable).
 * La restauration se fait hors ligne : scripts/restore-pg-from-json.cjs
 */
const FORMAT = 'gsm-pg-json-backup';
const FORMAT_VERSION = 1;

function listTablesInDependencyOrder(conn) {
  const tables = conn
    .prepare(
      `SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        ORDER BY table_name`
    )
    .all()
    .map((r) => r.name);
  const deps = conn
    .prepare(
      `SELECT tc.table_name AS child, ccu.table_name AS parent
         FROM information_schema.table_constraints tc
         JOIN information_schema.constraint_column_usage ccu
           ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
        WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`
    )
    .all();
  const parents = new Map(tables.map((t) => [t, new Set()]));
  for (const { child, parent } of deps) {
    if (child !== parent && parents.has(child) && parents.has(parent)) parents.get(child).add(parent);
  }
  const ordered = [];
  const done = new Set();
  const visit = (t, stack = new Set()) => {
    if (done.has(t) || stack.has(t)) return;
    stack.add(t);
    for (const p of parents.get(t)) visit(p, stack);
    done.add(t);
    ordered.push(t);
  };
  tables.forEach((t) => visit(t));
  return ordered;
}

function exportDatabase(conn) {
  const order = listTablesInDependencyOrder(conn);
  const tables = {};
  const counts = {};
  for (const name of order) {
    const rows = conn.prepare(`SELECT * FROM "${name}"`).all();
    tables[name] = rows;
    counts[name] = rows.length;
  }
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    exported_at: new Date().toISOString(),
    order,
    counts,
    tables,
  };
}

module.exports = { FORMAT, FORMAT_VERSION, exportDatabase };
