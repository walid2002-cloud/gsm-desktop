const { db } = require('../db/database');
const { roundMoney } = require('./money');

function ensureSubject(name) {
  db.prepare(`INSERT OR IGNORE INTO subjects (name) VALUES (?)`).run(name);
  return db.prepare(`SELECT id FROM subjects WHERE name = ?`).get(name).id;
}

function linkSubjectToLevel(levelId, subjectId) {
  db.prepare(`INSERT OR IGNORE INTO level_subjects (level_id, subject_id) VALUES (?, ?)`).run(
    levelId,
    subjectId
  );
}

function getLevelId(cycle, name) {
  const row = db.prepare(`SELECT id FROM levels WHERE cycle = ? AND name = ?`).get(cycle, name);
  return row?.id || null;
}

function upsertPack(name, packPrice, packType, levelIds, subjectRates) {
  let pack = db.prepare(`SELECT id FROM pricing_packs WHERE name = ?`).get(name);
  if (!pack) {
    const r = db
      .prepare(
        `INSERT INTO pricing_packs (name, pack_price, pack_type, is_active) VALUES (?, ?, ?, 1)`
      )
      .run(name, packPrice, packType);
    pack = { id: r.lastInsertRowid };
  } else {
    db.prepare(`UPDATE pricing_packs SET pack_price = ?, pack_type = ?, is_active = 1 WHERE id = ?`).run(
      packPrice,
      packType,
      pack.id
    );
    db.prepare(`DELETE FROM pricing_pack_subjects WHERE pack_id = ?`).run(pack.id);
    db.prepare(`DELETE FROM pricing_pack_levels WHERE pack_id = ?`).run(pack.id);
  }

  for (const lid of levelIds) {
    if (lid) db.prepare(`INSERT OR IGNORE INTO pricing_pack_levels (pack_id, level_id) VALUES (?, ?)`).run(pack.id, lid);
  }

  for (const [subjectName, fixedAmount] of subjectRates) {
    const sid = ensureSubject(subjectName);
    for (const lid of levelIds) {
      if (lid) linkSubjectToLevel(lid, sid);
    }
    db.prepare(
      `INSERT INTO pricing_pack_subjects (pack_id, subject_id, fixed_teacher_amount) VALUES (?, ?, ?)`
    ).run(pack.id, sid, fixedAmount);
  }

  return pack.id;
}

function seedDefaultPacks() {
  const migKey = 'gsm.pricing_packs_v1';
  if (db.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(migKey)) return;

  const bac1Levels = ['1ère Bac']
    .map((n) => getLevelId('lycee', n))
    .filter(Boolean);

  const bac2Eco = getLevelId('lycee', '2ème Bac Sciences Économiques');
  const bac2ExpLevels = [
    getLevelId('lycee', '2ème Bac Sciences Expérimentales'),
  ].filter(Boolean);
  const tronc = getLevelId('lycee', 'Tronc commun');
  const ac3 = getLevelId('college', '3ème année collège');
  const ac1 = getLevelId('college', '1ère année collège');
  const ac2 = getLevelId('college', '2ème année collège');

  ensureSubject('Organisation des Entreprises');

  upsertPack('1BAC Complet', 700, 'full', bac1Levels, [
    ['Français', 140],
    ['Mathématiques', 90],
    ['Physique-Chimie', 90],
    ['Arabe', 70],
    ['Histoire-Géographie', 70],
    ['Éducation Islamique', 70],
  ]);

  upsertPack('1BAC Sciences essentiel', 500, 'full', bac1Levels, [
    ['Français', 140],
    ['Mathématiques', 90],
    ['Physique-Chimie', 90],
  ]);

  upsertPack('1BAC REG', 500, 'full', bac1Levels, [
    ['Français', 140],
    ['Arabe', 70],
    ['Éducation Islamique', 70],
    ['Histoire-Géographie', 70],
  ]);

  upsertPack('1BAC — Matière unique', 250, 'single_subject', bac1Levels, [
    ['Français', 140],
    ['Mathématiques', 90],
    ['Physique-Chimie', 90],
    ['Arabe', 70],
    ['Histoire-Géographie', 70],
    ['Éducation Islamique', 70],
  ]);

  if (tronc) {
    upsertPack('Tronc Commun', 350, 'full', [tronc], [
      ['Mathématiques', 80],
      ['Physique-Chimie', 80],
      ['SVT', 50],
      ['Français', 45],
    ]);
  }

  if (ac3) {
    upsertPack('3AC', 350, 'full', [ac3], [
      ['Mathématiques', 80],
      ['Physique-Chimie', 45],
      ['Français', 45],
      ['SVT', 45],
    ]);
  }

  if (bac2Eco) {
    upsertPack('2BAC ECO', 600, 'full', [bac2Eco], [
      ['Comptabilité', 100],
      ['Économie générale et statistiques', 100],
      ['Organisation des Entreprises', 100],
      ['Mathématiques', 90],
    ]);
  }

  if (bac2ExpLevels.length) {
    upsertPack('2BAC Sciences Expérimentales', 500, 'full', bac2ExpLevels, [
      ['Mathématiques', 105],
      ['SVT', 110],
      ['Physique-Chimie', 100],
    ]);
  }

  const flexLevels = [ac1, ac2].filter(Boolean);
  if (flexLevels.length) {
    upsertPack('1AC / 2AC — Rémunérations', null, 'flexible', flexLevels, [
      ['Mathématiques', 60],
      ['Physique-Chimie', 45],
      ['SVT', 35],
      ['Français', 45],
    ]);
  }

  db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')`).run(migKey);
}

function getPackSubjectRates(packId) {
  return db
    .prepare(
      `SELECT pps.subject_id, pps.fixed_teacher_amount, s.name AS subject_name
       FROM pricing_pack_subjects pps
       JOIN subjects s ON s.id = pps.subject_id
       WHERE pps.pack_id = ?`
    )
    .all(packId);
}

function findMatchingPack(levelId, subjectIds) {
  const sorted = [...subjectIds].map(Number).sort((a, b) => a - b);
  const packs = db
    .prepare(
      `SELECT pp.* FROM pricing_packs pp
       JOIN pricing_pack_levels ppl ON ppl.pack_id = pp.id
       WHERE ppl.level_id = ? AND pp.is_active = 1
         AND (pp.valid_to IS NULL OR date(pp.valid_to) >= date('now'))`
    )
    .all(levelId);

  for (const pack of packs) {
    if (pack.pack_type === 'single_subject' && sorted.length === 1) {
      const has = db
        .prepare(`SELECT 1 FROM pricing_pack_subjects WHERE pack_id = ? AND subject_id = ?`)
        .get(pack.id, sorted[0]);
      if (has) return pack;
      continue;
    }
    if (pack.pack_type === 'flexible') {
      const allLinked = sorted.every(
        (sid) =>
          db.prepare(`SELECT 1 FROM pricing_pack_subjects WHERE pack_id = ? AND subject_id = ?`).get(pack.id, sid)
      );
      if (allLinked && sorted.length > 0) return pack;
      continue;
    }
    const packSubs = db
      .prepare(`SELECT subject_id FROM pricing_pack_subjects WHERE pack_id = ? ORDER BY subject_id`)
      .all(pack.id)
      .map((r) => r.subject_id);
    if (packSubs.length === sorted.length && packSubs.every((id, i) => id === sorted[i])) {
      return pack;
    }
  }
  return null;
}

function validatePackTotals(packPrice, subjectRates) {
  const totalTeachers = subjectRates.reduce((s, r) => s + Number(r.fixed_teacher_amount || 0), 0);
  const price = Number(packPrice);
  const schoolShare = price - totalTeachers;
  const valid = packPrice == null || totalTeachers <= price + 0.001;
  return {
    valid,
    pack_price: price,
    total_teachers: roundMoney(totalTeachers),
    school_share: roundMoney(Math.max(0, schoolShare)),
    error: valid ? null : 'La rémunération totale des professeurs dépasse le prix du pack.',
  };
}

function getPackValidationForLevel(levelId) {
  const packs = db
    .prepare(
      `SELECT pp.* FROM pricing_packs pp
       JOIN pricing_pack_levels ppl ON ppl.pack_id = pp.id
       WHERE ppl.level_id = ? AND pp.is_active = 1 AND pp.pack_price IS NOT NULL
         AND pp.pack_type != 'single_subject'`
    )
    .all(levelId);

  return packs.map((pack) => {
    const rates = getPackSubjectRates(pack.id);
    const v = validatePackTotals(pack.pack_price, rates);
    return { pack_id: pack.id, pack_name: pack.name, ...v };
  });
}

function syncTeacherSubjectsFromPacks() {
  const rows = db
    .prepare(
      `SELECT ppl.level_id, pps.subject_id, pps.fixed_teacher_amount
       FROM pricing_pack_subjects pps
       JOIN pricing_pack_levels ppl ON ppl.pack_id = pps.pack_id
       JOIN pricing_packs pp ON pp.id = pps.pack_id
       WHERE pp.is_active = 1 AND pps.fixed_teacher_amount > 0`
    )
    .all();

  for (const r of rows) {
    const existing = db
      .prepare(
        `SELECT teacher_id, remuneration_mode, fixed_amount_per_student
         FROM teacher_subjects WHERE level_id = ? AND subject_id = ?`
      )
      .all(r.level_id, r.subject_id);
    for (const ex of existing) {
      if (ex.remuneration_mode === 'percentage') continue;
      const hasAmount = ex.fixed_amount_per_student != null && Number(ex.fixed_amount_per_student) > 0;
      if (ex.remuneration_mode === 'fixed_per_student' && hasAmount) continue;
      db.prepare(
        `UPDATE teacher_subjects
         SET remuneration_mode = 'fixed_per_student', fixed_amount_per_student = ?
         WHERE level_id = ? AND subject_id = ? AND teacher_id = ?`
      ).run(r.fixed_teacher_amount, r.level_id, r.subject_id, ex.teacher_id);
    }
  }
}

function getSuggestedPackPrice(levelId, subjectIds) {
  const pack = findMatchingPack(levelId, subjectIds);
  if (!pack) return null;
  if (pack.pack_type === 'flexible') return null;
  if (pack.pack_type === 'single_subject') return pack.pack_price;
  return pack.pack_price;
}

function getSubjectFixedRate(levelId, subjectId) {
  const row = db
    .prepare(
      `SELECT pps.fixed_teacher_amount, pp.name AS pack_name, pp.pack_price, pp.pack_type
       FROM pricing_pack_subjects pps
       JOIN pricing_packs pp ON pp.id = pps.pack_id
       JOIN pricing_pack_levels ppl ON ppl.pack_id = pp.id
       WHERE ppl.level_id = ? AND pps.subject_id = ? AND pp.is_active = 1
         AND pps.fixed_teacher_amount > 0
       ORDER BY CASE pp.pack_type WHEN 'full' THEN 0 WHEN 'flexible' THEN 1 ELSE 2 END,
                pp.pack_price DESC
       LIMIT 1`
    )
    .get(levelId, subjectId);
  return row || null;
}

function applyKnownRatesToAssignments() {
  const rows = db
    .prepare(
      `SELECT ts.id, ts.level_id, ts.subject_id, ts.fixed_amount_per_student, ts.remuneration_mode
       FROM teacher_subjects ts`
    )
    .all();

  const { resolveTeacherRate } = require('./teacherRates');

  for (const row of rows) {
    if (row.remuneration_mode === 'percentage') continue;
    if (row.fixed_amount_per_student != null && Number(row.fixed_amount_per_student) > 0) continue;
    const resolved = resolveTeacherRate(row.level_id, row.subject_id);
    if (!resolved.defined) continue;
    db.prepare(
      `UPDATE teacher_subjects
          SET remuneration_mode = 'fixed_per_student', fixed_amount_per_student = ?
        WHERE id = ?`
    ).run(resolved.amount, row.id);
    db.prepare(
      `UPDATE subscription_subjects
          SET remuneration_mode = 'fixed_per_student', fixed_amount_per_student = ?
        WHERE subject_id = ?
          AND (fixed_amount_per_student IS NULL OR fixed_amount_per_student <= 0)
          AND subscription_id IN (
            SELECT id FROM subscriptions WHERE level_id = ? AND status = 'active'
          )`
    ).run(resolved.amount, row.subject_id, row.level_id);
  }
}

module.exports = {
  seedDefaultPacks,
  findMatchingPack,
  getPackSubjectRates,
  validatePackTotals,
  getPackValidationForLevel,
  getSuggestedPackPrice,
  getSubjectFixedRate,
  syncTeacherSubjectsFromPacks,
  applyKnownRatesToAssignments,
  ensureSubject,
};
