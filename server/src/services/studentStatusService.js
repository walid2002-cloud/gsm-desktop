const { canDeactivateForLateness, daysLate, todayStr } = require('./paymentScheduleService');

/**
 * Cycle de vie d'un élève.
 *
 * Un élève n'est jamais supprimé physiquement : on bascule son statut sur
 * `inactive`, ce qui préserve paiements, reçus, historiques, rattachements
 * professeur et pistes d'audit. Chaque changement est daté dans
 * `student_status_history`, ce qui permet de reconstituer l'évolution des
 * effectifs mois par mois.
 */

/** Aligné sur le CHECK SQLite de `students.status` : active | suspendu | archive. */
const STATUS = {
  ACTIVE: 'active',
  INACTIVE: 'archive',
};

const CONTINUATION = {
  CONTINUING: 'continuing',
  STOPPED: 'stopped',
};

function recordStatusChange(dbConn, { studentId, oldStatus, newStatus, reason, effectiveDate, userId }) {
  dbConn
    .prepare(
      `INSERT INTO student_status_history (student_id, old_status, new_status, reason, effective_date, user_id)
       VALUES (?,?,?,?,?,?)`
    )
    .run(studentId, oldStatus || null, newStatus, reason || null, effectiveDate, userId || null);
}

/**
 * Désactive un élève et suspend ses abonnements actifs.
 *
 * @throws {Error} avec `code = 'NOT_FOUND'` ou `'ALREADY_INACTIVE'`
 */
function deactivateStudent(dbConn, { studentId, reason, userId, effectiveDate = todayStr() }) {
  const student = dbConn.prepare(`SELECT id, full_name, status FROM students WHERE id = ?`).get(studentId);
  if (!student) {
    const e = new Error('Élève introuvable');
    e.code = 'NOT_FOUND';
    throw e;
  }
  if (student.status !== STATUS.ACTIVE) {
    const e = new Error('Cet élève est déjà désactivé');
    e.code = 'ALREADY_INACTIVE';
    throw e;
  }

  const tx = dbConn.transaction(() => {
    dbConn
      .prepare(
        `UPDATE students SET status = ?, deactivated_at = ?, deactivation_reason = ? WHERE id = ?`
      )
      .run(STATUS.INACTIVE, effectiveDate, reason || null, studentId);

    dbConn
      .prepare(`UPDATE subscriptions SET status = 'cancelled' WHERE student_id = ? AND status = 'active'`)
      .run(studentId);

    recordStatusChange(dbConn, {
      studentId,
      oldStatus: student.status,
      newStatus: STATUS.INACTIVE,
      reason,
      effectiveDate,
      userId,
    });
  });
  tx();

  return { student_id: studentId, full_name: student.full_name, status: STATUS.INACTIVE };
}

/** Réactive un élève. Les abonnements restent suspendus : ils sont réinscrits explicitement. */
function reactivateStudent(dbConn, { studentId, reason, userId, effectiveDate = todayStr() }) {
  const student = dbConn.prepare(`SELECT id, full_name, status FROM students WHERE id = ?`).get(studentId);
  if (!student) {
    const e = new Error('Élève introuvable');
    e.code = 'NOT_FOUND';
    throw e;
  }
  if (student.status === STATUS.ACTIVE) {
    const e = new Error('Cet élève est déjà actif');
    e.code = 'ALREADY_ACTIVE';
    throw e;
  }

  const tx = dbConn.transaction(() => {
    dbConn
      .prepare(`UPDATE students SET status = ?, deactivated_at = NULL, deactivation_reason = NULL WHERE id = ?`)
      .run(STATUS.ACTIVE, studentId);

    recordStatusChange(dbConn, {
      studentId,
      oldStatus: student.status,
      newStatus: STATUS.ACTIVE,
      reason,
      effectiveDate,
      userId,
    });
  });
  tx();

  return { student_id: studentId, full_name: student.full_name, status: STATUS.ACTIVE };
}

/**
 * Vérifie côté serveur que la désactivation pour impayé est légitime.
 * L'interface masque le bouton, mais c'est bien ce contrôle qui fait foi.
 *
 * @returns {{allowed: boolean, days_late: number, reason?: string}}
 */
function checkLatenessDeactivationAllowed(dbConn, studentId, today = todayStr()) {
  const sub = dbConn
    .prepare(
      `SELECT due_date FROM subscriptions
        WHERE student_id = ? AND status = 'active'
        ORDER BY date(due_date) ASC LIMIT 1`
    )
    .get(studentId);

  if (!sub || !sub.due_date) {
    return { allowed: false, days_late: 0, reason: 'Aucun abonnement actif avec échéance' };
  }

  const late = daysLate(sub.due_date, today);
  if (!canDeactivateForLateness(sub.due_date, today)) {
    return {
      allowed: false,
      days_late: late,
      reason: `Une semaine de retard est requise (actuellement ${late} jour${late > 1 ? 's' : ''})`,
    };
  }
  return { allowed: true, days_late: late };
}

/**
 * Statut distinct « Ne souhaite plus continuer » — saisi manuellement après contact.
 * Ne supprime pas l'élève ni l'historique financier. N'est jamais déduit d'un retard.
 */
function markStudentStopped(dbConn, { studentId, reason, userId, effectiveDate = todayStr() }) {
  const trimmed = String(reason || '').trim();
  if (!trimmed) {
    const e = new Error('Le motif est obligatoire.');
    e.code = 'REASON_REQUIRED';
    throw e;
  }
  const student = dbConn
    .prepare(`SELECT id, full_name, status, continuation_status FROM students WHERE id = ?`)
    .get(studentId);
  if (!student) {
    const e = new Error('Élève introuvable');
    e.code = 'NOT_FOUND';
    throw e;
  }
  if (student.continuation_status === CONTINUATION.STOPPED) {
    const e = new Error('Cet élève est déjà marqué comme ne souhaitant plus continuer');
    e.code = 'ALREADY_STOPPED';
    throw e;
  }

  const tx = dbConn.transaction(() => {
    dbConn
      .prepare(
        `UPDATE students
            SET continuation_status = ?, stopped_at = ?, stopped_reason = ?, stopped_by = ?
          WHERE id = ?`
      )
      .run(CONTINUATION.STOPPED, effectiveDate, trimmed, userId || null, studentId);

    dbConn
      .prepare(`UPDATE subscriptions SET status = 'cancelled' WHERE student_id = ? AND status = 'active'`)
      .run(studentId);

    recordStatusChange(dbConn, {
      studentId,
      oldStatus: student.status,
      newStatus: CONTINUATION.STOPPED,
      reason: trimmed,
      effectiveDate,
      userId,
    });
  });
  tx();

  return {
    student_id: studentId,
    full_name: student.full_name,
    continuation_status: CONTINUATION.STOPPED,
    stopped_at: effectiveDate,
    stopped_reason: trimmed,
  };
}

function resumeStudentContinuation(dbConn, { studentId, reason, userId, effectiveDate = todayStr() }) {
  const student = dbConn
    .prepare(`SELECT id, full_name, status, continuation_status FROM students WHERE id = ?`)
    .get(studentId);
  if (!student) {
    const e = new Error('Élève introuvable');
    e.code = 'NOT_FOUND';
    throw e;
  }
  if (student.continuation_status !== CONTINUATION.STOPPED) {
    const e = new Error('Cet élève n’est pas marqué comme arrêté');
    e.code = 'NOT_STOPPED';
    throw e;
  }

  const tx = dbConn.transaction(() => {
    dbConn
      .prepare(
        `UPDATE students
            SET continuation_status = ?, stopped_at = NULL, stopped_reason = NULL, stopped_by = NULL
          WHERE id = ?`
      )
      .run(CONTINUATION.CONTINUING, studentId);

    recordStatusChange(dbConn, {
      studentId,
      oldStatus: CONTINUATION.STOPPED,
      newStatus: student.status || STATUS.ACTIVE,
      reason: reason || 'Reprise des cours',
      effectiveDate,
      userId,
    });
  });
  tx();

  return {
    student_id: studentId,
    full_name: student.full_name,
    continuation_status: CONTINUATION.CONTINUING,
  };
}

/** Historique des changements de statut d'un élève, du plus récent au plus ancien. */
function getStatusHistory(dbConn, studentId) {
  return dbConn
    .prepare(
      `SELECT h.*, u.name AS user_name
         FROM student_status_history h
         LEFT JOIN users u ON u.id = h.user_id
        WHERE h.student_id = ?
        ORDER BY date(h.effective_date) DESC, h.id DESC`
    )
    .all(studentId);
}

module.exports = {
  STATUS,
  CONTINUATION,
  deactivateStudent,
  reactivateStudent,
  markStudentStopped,
  resumeStudentContinuation,
  checkLatenessDeactivationAllowed,
  getStatusHistory,
  recordStatusChange,
};
