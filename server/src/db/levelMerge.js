/**
 * Fusion de niveaux — migration non destructive.
 *
 * Aucune ligne n'est supprimée en dehors des doublons que les contraintes UNIQUE
 * rendraient impossibles : les élèves, abonnements, paiements et historiques sont
 * rattachés au niveau survivant. Les niveaux absorbés sont désactivés
 * (`is_active = 0`) et non supprimés, pour préserver les clés étrangères
 * existantes et l'auditabilité.
 */

/** Tables portant un `level_id`, avec la contrainte d'unicité à respecter. */
const LEVEL_TABLES = [
  { table: 'students', unique: null },
  { table: 'subscriptions', unique: null },
  { table: 'teacher_remuneration_history', unique: null },
  { table: 'level_subjects', unique: ['subject_id'] },
  { table: 'teacher_subjects', unique: ['teacher_id', 'subject_id'] },
  { table: 'student_subject_history', unique: ['student_id', 'subject_id'] },
  { table: 'pricing_pack_levels', unique: ['pack_id'] },
];

function tableExists(db, name) {
  return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?`).get(name);
}

/**
 * Rattache toutes les lignes de `sourceIds` vers `targetId`.
 * @returns {{moved: Object<string, number>, dropped: Object<string, number>}}
 */
function repointLevelRows(db, targetId, sourceIds) {
  const moved = {};
  const dropped = {};
  if (!sourceIds.length) return { moved, dropped };
  const placeholders = sourceIds.map(() => '?').join(',');

  for (const { table, unique } of LEVEL_TABLES) {
    if (!tableExists(db, table)) continue;

    if (unique) {
      // Supprime les lignes source qui entreraient en collision avec le niveau cible.
      const cond = unique.map((c) => `src.${c} = tgt.${c}`).join(' AND ');
      const del = db
        .prepare(
          `DELETE FROM ${table} WHERE rowid IN (
             SELECT src.rowid FROM ${table} src
             JOIN ${table} tgt ON tgt.level_id = ? AND ${cond}
             WHERE src.level_id IN (${placeholders})
           )`
        )
        .run(targetId, ...sourceIds);
      if (del.changes) dropped[table] = (dropped[table] || 0) + del.changes;

      // Deux sources peuvent porter la même clé (ex. SI sur Éco et sur 1ère Bac vide).
      const srcCond = unique.map((c) => `src.${c} = other.${c}`).join(' AND ');
      const delDup = db
        .prepare(
          `DELETE FROM ${table} WHERE rowid IN (
             SELECT src.rowid FROM ${table} src
             JOIN ${table} other ON ${srcCond} AND other.rowid < src.rowid
             WHERE src.level_id IN (${placeholders})
               AND other.level_id IN (${placeholders})
           )`
        )
        .run(...sourceIds, ...sourceIds);
      if (delDup.changes) dropped[table] = (dropped[table] || 0) + delDup.changes;
    }

    const upd = db
      .prepare(`UPDATE ${table} SET level_id = ? WHERE level_id IN (${placeholders})`)
      .run(targetId, ...sourceIds);
    if (upd.changes) moved[table] = upd.changes;
  }

  return { moved, dropped };
}

/**
 * Fusionne plusieurs niveaux en un seul.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {object} opts
 * @param {string} opts.cycle          cycle concerné (`primaire` | `college` | `lycee`)
 * @param {string[]} opts.sourceNames  niveaux à absorber (le survivant peut en faire partie)
 * @param {string} opts.targetName     nom final du niveau survivant
 * @returns {object|null} rapport de fusion, ou null si rien à faire
 */
function mergeLevels(db, { cycle, sourceNames, targetName }) {
  const levels = db
    .prepare(`SELECT id, name FROM levels WHERE cycle = ? AND name IN (${sourceNames.map(() => '?').join(',')})`)
    .all(cycle, ...sourceNames);

  const existingTarget = db.prepare(`SELECT id, name FROM levels WHERE cycle = ? AND name = ?`).get(cycle, targetName);

  const candidates = [...levels];
  if (existingTarget && !candidates.some((l) => l.id === existingTarget.id)) candidates.push(existingTarget);
  if (candidates.length === 0) return null;

  // Survivant = niveau le plus chargé, pour minimiser les lignes déplacées.
  const withCounts = candidates.map((l) => ({
    ...l,
    weight:
      db.prepare(`SELECT COUNT(*) c FROM students WHERE level_id = ?`).get(l.id).c +
      db.prepare(`SELECT COUNT(*) c FROM subscriptions WHERE level_id = ?`).get(l.id).c,
  }));
  withCounts.sort((a, b) => b.weight - a.weight || a.id - b.id);

  const target = withCounts[0];
  const sources = withCounts.slice(1);
  const sourceIds = sources.map((s) => s.id);

  if (!sourceIds.length && target.name === targetName) return null;

  const { moved, dropped } = repointLevelRows(db, target.id, sourceIds);

  // `levels` impose UNIQUE(cycle, name). Un niveau absorbé peut déjà porter le nom
  // final (créé vide par le seed) : on le renomme avant de nommer le survivant.
  for (const s of sources) {
    if (s.name === targetName) {
      db.prepare(`UPDATE levels SET name = ? WHERE id = ?`).run(`${targetName} (fusionné #${s.id})`, s.id);
    }
  }

  db.prepare(`UPDATE levels SET name = ?, is_active = 1 WHERE id = ?`).run(targetName, target.id);
  if (sourceIds.length) {
    db.prepare(
      `UPDATE levels SET is_active = 0 WHERE id IN (${sourceIds.map(() => '?').join(',')})`
    ).run(...sourceIds);
  }

  db.prepare(`UPDATE students SET cycle = ? WHERE level_id = ?`).run(cycle, target.id);

  return {
    cycle,
    target: { id: target.id, name: targetName, previous_name: target.name },
    absorbed: sources.map((s) => ({ id: s.id, name: s.name })),
    moved,
    dropped_duplicates: dropped,
  };
}

const PRIMAIRE_SOURCES = [
  '1ère année primaire',
  '2ème année primaire',
  '3ème année primaire',
  '4ème année primaire',
  '5ème année primaire',
  '6ème année primaire',
  'Primaire',
];

const BAC2_EXPERIMENTAL_SOURCES = [
  '2ème Bac Sciences Physiques',
  '2ème Bac Sciences de la Vie et de la Terre',
  '2ème Bac Sciences Expérimentales',
];

const PRIMAIRE_TARGET = 'Primaire';
const BAC2_EXPERIMENTAL_TARGET = '2ème Bac Sciences Expérimentales';

const BAC1_SOURCES = [
  '1ère Bac Sciences Mathématiques',
  '1ère Bac Sciences Économiques',
  '1ère Bac Sciences Expérimentales',
  '1ère Bac',
];
const BAC1_TARGET = '1ère Bac';

function runMergeOnce(db, key, buildReport) {
  if (db.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(key)) return null;
  let report = null;
  const tx = db.transaction(() => {
    report = buildReport();
    db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')`).run(key);
    try {
      db.prepare(`INSERT INTO activity_logs (user_id, action, details) VALUES (NULL, 'level_merge', ?)`).run(
        JSON.stringify(report)
      );
    } catch {
      /* le journal ne doit jamais faire échouer la migration */
    }
  });
  tx();
  return report;
}

/** Applique les fusions Primaire / 2Bac SE, une seule fois. */
function applyLevelMerges(db) {
  return runMergeOnce(db, 'gsm.level_merge_primaire_bac2_v1', () => ({
    primaire: mergeLevels(db, {
      cycle: 'primaire',
      sourceNames: PRIMAIRE_SOURCES,
      targetName: PRIMAIRE_TARGET,
    }),
    bac2: mergeLevels(db, {
      cycle: 'lycee',
      sourceNames: BAC2_EXPERIMENTAL_SOURCES,
      targetName: BAC2_EXPERIMENTAL_TARGET,
    }),
  }));
}

/** Fusionne les 1ères Bac (SM / Éco / Exp) en une classe unique « 1ère Bac ». */
function applyBac1Merge(db) {
  return runMergeOnce(db, 'gsm.level_merge_bac1_v1', () =>
    mergeLevels(db, {
      cycle: 'lycee',
      sourceNames: BAC1_SOURCES,
      targetName: BAC1_TARGET,
    })
  );
}

module.exports = {
  applyLevelMerges,
  applyBac1Merge,
  mergeLevels,
  repointLevelRows,
  PRIMAIRE_TARGET,
  BAC2_EXPERIMENTAL_TARGET,
  BAC1_TARGET,
  PRIMAIRE_SOURCES,
  BAC2_EXPERIMENTAL_SOURCES,
  BAC1_SOURCES,
};
