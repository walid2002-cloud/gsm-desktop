const { roundMoney } = require('./money');
const { computeSubscriptionSplits, syncSubjectHistory } = require('./subscriptionInsert');
const { getSuggestedPackPrice, getSubjectFixedRate } = require('./packPricing');
const { computePaymentStatusWithPartial } = require('./paymentStatus');
const { refreshMonthlyStatuses } = require('./monthlyBilling');
const {
  isPlaceholderLevelName,
  hidePlaceholderLevels,
  countActiveStudentsOnPlaceholders,
  PLACEHOLDER_LIKE,
} = require('./activeLevels');

const BAC1_TARGETS = [
  '1ère Bac Sciences Mathématiques',
  '1ère Bac Sciences Économiques',
  '1ère Bac Sciences Expérimentales',
];

const BAC2_TARGETS = [
  '2ème Bac Sciences Mathématiques',
  '2ème Bac Sciences Économiques',
  '2ème Bac Sciences Expérimentales',
];

const SUBJECT_COMBOS = {
  '2ème Bac Sciences Expérimentales': [
    ['Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'SVT'],
    ['Mathématiques', 'SVT', 'Physique-Chimie'],
    ['SVT', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'SVT', 'Français', 'Anglais', 'Philosophie', 'Éducation Islamique'],
  ],
  '2ème Bac Sciences Économiques': [
    ['Comptabilité', 'Économie générale et statistiques'],
    ['Comptabilité', 'Économie générale et statistiques', 'Organisation des Entreprises'],
    ['Comptabilité', 'Économie générale et statistiques', 'Organisation des Entreprises', 'Mathématiques'],
    ['Mathématiques'],
  ],
  '2ème Bac Sciences Mathématiques': [
    ['Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'SVT'],
    ['Mathématiques', 'Physique-Chimie', 'SVT', 'Français', 'Anglais', 'Philosophie'],
  ],
  '1ère Bac Sciences Mathématiques': [
    ['Français', 'Mathématiques', 'Physique-Chimie'],
    ['Mathématiques', 'Physique-Chimie', 'SVT'],
    ['Français', 'Mathématiques', 'Physique-Chimie', 'Arabe', 'Histoire-Géographie', 'Éducation Islamique'],
    ['Mathématiques'],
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
};

function ensureLevelActiveColumn(dbConn) {
  const cols = dbConn.prepare(`PRAGMA table_info(levels)`).all();
  if (!cols.some((c) => c.name === 'is_active')) {
    dbConn.exec(`ALTER TABLE levels ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1`);
  }
}

function getLevelByName(dbConn, name) {
  return dbConn.prepare(`SELECT * FROM levels WHERE cycle = 'lycee' AND name = ?`).get(name);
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

function resolveSubjectIds(dbConn, levelId, comboNames, nameToId) {
  const ids = comboNames.map((n) => nameToId[n]).filter(Boolean);
  if (!ids.length) {
    const fallback = dbConn
      .prepare(
        `SELECT s.id FROM level_subjects ls JOIN subjects s ON s.id = ls.subject_id
         WHERE ls.level_id = ? LIMIT 1`
      )
      .get(levelId);
    if (fallback) ids.push(fallback.id);
  }
  return ids;
}

function getSubjectsForLevel(dbConn, levelId) {
  return dbConn
    .prepare(
      `SELECT s.id, s.name FROM level_subjects ls
       JOIN subjects s ON s.id = ls.subject_id WHERE ls.level_id = ? ORDER BY s.name`
    )
    .all(levelId);
}

function updateSubscriptionForLevel(dbConn, sub, newLevelId, newLevelName, studentIndex) {
  const subjectRows = getSubjectsForLevel(dbConn, newLevelId);
  const nameToId = Object.fromEntries(subjectRows.map((s) => [s.name, s.id]));
  const availNames = subjectRows.map((s) => s.name);

  let comboNames = pickCombo(newLevelName, availNames, studentIndex);
  if (!comboNames.length && availNames.length) comboNames = [availNames[0]];
  const subjectIds = resolveSubjectIds(dbConn, newLevelId, comboNames, nameToId);
  if (!subjectIds.length) throw new Error(`Aucune matière pour ${newLevelName}`);

  const oldSubjectIds = dbConn
    .prepare(`SELECT subject_id FROM subscription_subjects WHERE subscription_id = ?`)
    .all(sub.id)
    .map((r) => r.subject_id);

  const monthlyPrice = flexPrice(newLevelId, subjectIds);
  const refPrice = getSuggestedPackPrice(newLevelId, subjectIds) ?? monthlyPrice;
  const discount = Math.max(0, roundMoney(refPrice - monthlyPrice));
  const { splits } = computeSubscriptionSplits(newLevelId, subjectIds, monthlyPrice, refPrice);

  const paid = roundMoney(Number(sub.paid_amount) || 0);
  const remaining = roundMoney(Math.max(0, monthlyPrice - paid));
  const payStatus = computePaymentStatusWithPartial(monthlyPrice, paid, sub.due_date);

  dbConn.prepare(`DELETE FROM subscription_subjects WHERE subscription_id = ?`).run(sub.id);
  const insLine = dbConn.prepare(
    `INSERT INTO subscription_subjects (
      subscription_id, subject_id, teacher_id, subject_amount, teacher_percentage,
      teacher_amount, school_amount, remuneration_mode, fixed_amount_per_student
    ) VALUES (?,?,?,?,?,?,?,?,?)`
  );
  for (const sp of splits) {
    insLine.run(
      sub.id,
      sp.subject_id,
      sp.teacher_id,
      sp.subject_amount,
      sp.teacher_percentage,
      sp.teacher_amount,
      sp.school_amount,
      sp.remuneration_mode || 'percentage',
      sp.fixed_amount_per_student ?? null
    );
  }

  dbConn.prepare(
    `UPDATE subscriptions SET level_id = ?, total_price = ?, normal_reference_price = ?,
     discount_amount = ?, remaining_amount = ?, payment_status = ? WHERE id = ?`
  ).run(newLevelId, monthlyPrice, refPrice, discount, remaining, payStatus, sub.id);

  const removedIds = oldSubjectIds.filter((id) => !subjectIds.includes(id));
  syncSubjectHistory(sub.student_id, newLevelId, subjectIds, { removedIds });

  return { monthlyPrice, subjectIds, comboNames };
}

function migrateFilierePlaceholderStudents(dbConn) {
  ensureLevelActiveColumn(dbConn);

  const placeholders = dbConn
    .prepare(`SELECT * FROM levels WHERE name LIKE ? ORDER BY name`)
    .all(PLACEHOLDER_LIKE);

  const stats = {
    migrated_students: 0,
    updated_subscriptions: 0,
    by_target: {},
    errors: [],
  };

  if (!placeholders.length) {
    hidePlaceholderLevels(dbConn);
    return stats;
  }

  const counters = { bac1: 0, bac2: 0 };

  const tx = dbConn.transaction(() => {
    for (const placeholder of placeholders) {
      const isBac1 = /1[èe]re?\s*bac/i.test(placeholder.name);
      const targets = isBac1 ? BAC1_TARGETS : BAC2_TARGETS;
      const counterKey = isBac1 ? 'bac1' : 'bac2';

      const students = dbConn
        .prepare(
          `SELECT s.id, s.full_name FROM students s
           WHERE s.status = 'active' AND s.level_id = ?
           ORDER BY s.id`
        )
        .all(placeholder.id);

      for (const student of students) {
        const targetName = targets[counters[counterKey] % targets.length];
        counters[counterKey]++;

        const targetLevel = getLevelByName(dbConn, targetName);
        if (!targetLevel) {
          stats.errors.push(`Niveau cible introuvable : ${targetName}`);
          continue;
        }

        dbConn.prepare(`UPDATE students SET level_id = ? WHERE id = ?`).run(targetLevel.id, student.id);

        const activeSub = dbConn
          .prepare(
            `SELECT * FROM subscriptions WHERE student_id = ? AND status = 'active'
             ORDER BY id DESC LIMIT 1`
          )
          .get(student.id);

        if (activeSub) {
          updateSubscriptionForLevel(dbConn, activeSub, targetLevel.id, targetLevel.name, student.id);
          stats.updated_subscriptions++;
        }

        dbConn.prepare(
          `UPDATE subscriptions SET level_id = ? WHERE student_id = ? AND level_id = ?`
        ).run(targetLevel.id, student.id, placeholder.id);

        stats.migrated_students++;
        stats.by_target[targetName] = (stats.by_target[targetName] || 0) + 1;
      }
    }

    hidePlaceholderLevels(dbConn);
    refreshMonthlyStatuses(dbConn);
  });

  tx();
  return stats;
}

module.exports = {
  migrateFilierePlaceholderStudents,
  countActiveStudentsOnPlaceholder: countActiveStudentsOnPlaceholders,
  countActiveStudentsOnPlaceholders,
  ensureLevelActiveColumn,
  isPlaceholderLevelName,
  hidePlaceholderLevels,
  deactivatePlaceholderLevels: hidePlaceholderLevels,
  BAC1_TARGETS,
  BAC2_TARGETS,
};
