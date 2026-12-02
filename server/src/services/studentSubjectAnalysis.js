const { db } = require('../db/database');

/** Statuts métier exposés à l'interface admin. */
const STATUS = {
  ACTIVE: 'active',
  STOPPED: 'stopped',
  CANCELLED: 'cancelled',
  PREVIOUS: 'previous',
  NEVER: 'never',
};

const STATUS_LABEL = {
  active: 'En cours',
  stopped: 'Arrêtée',
  cancelled: 'Annulée',
  previous: 'Déjà suivie',
  never: 'Jamais suivie',
};

function formatMonthFr(iso) {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 7);
  return d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

function normalizePhone(phone) {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0')) return '212' + digits.slice(1);
  if (!digits.startsWith('212') && digits.length === 9) return '212' + digits;
  return digits;
}

/**
 * Historique d'une matière reconstruit depuis les abonnements (sans inventer de données).
 */
function getSubjectTimeline(studentId, subjectId, levelId) {
  const rows = db
    .prepare(
      `SELECT sub.id AS subscription_id, sub.status, sub.start_date, sub.created_at, sub.total_price
       FROM subscriptions sub
       JOIN subscription_subjects ss ON ss.subscription_id = sub.id
       WHERE sub.student_id = ? AND sub.level_id = ? AND ss.subject_id = ?
       ORDER BY sub.start_date ASC, sub.created_at ASC, sub.id ASC`
    )
    .all(studentId, levelId, subjectId);

  const events = [];
  for (const row of rows) {
    events.push({
      date: row.start_date,
      type: 'start',
      subscription_id: row.subscription_id,
      subscription_status: row.status,
      monthly_price: row.total_price,
    });
    if (row.status !== 'active') {
      events.push({
        date: row.created_at?.slice(0, 10) || row.start_date,
        type: row.status === 'cancelled' ? 'cancelled' : 'ended',
        subscription_id: row.subscription_id,
        subscription_status: row.status,
        monthly_price: row.total_price,
      });
    }
  }

  const hist = db
    .prepare(
      `SELECT * FROM student_subject_history
       WHERE student_id = ? AND subject_id = ? AND level_id = ?`
    )
    .get(studentId, subjectId, levelId);

  if (hist?.ended_at && !events.some((e) => e.type === 'stopped' || e.type === 'cancelled')) {
    events.push({
      date: hist.ended_at,
      type: hist.status === 'cancelled' ? 'cancelled' : 'stopped',
      source: 'history',
    });
  }

  events.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const firstStart = rows[0]?.start_date || hist?.started_at || null;
  const lastEnd = hist?.ended_at || null;
  const lastSub = rows[rows.length - 1] || null;

  return {
    events,
    first_start: firstStart,
    last_end: lastEnd,
    last_period_label:
      firstStart && (lastEnd || lastSub?.start_date)
        ? `${formatMonthFr(firstStart)} → ${formatMonthFr(lastEnd || lastSub.start_date)}`
        : firstStart
          ? formatMonthFr(firstStart)
          : null,
    last_monthly_price: lastSub?.total_price ?? null,
    history_row: hist || null,
  };
}

/**
 * Détermine si la matière a déjà été suivie via les abonnements passés (preuve réelle).
 */
function wasEverInSubscriptions(studentId, subjectId, levelId) {
  const row = db
    .prepare(
      `SELECT 1 FROM subscription_subjects ss
       JOIN subscriptions sub ON sub.id = ss.subscription_id
       WHERE sub.student_id = ? AND sub.level_id = ? AND ss.subject_id = ?
       LIMIT 1`
    )
    .get(studentId, subjectId, levelId);
  return !!row;
}

function resolveSubjectStatus(subjectId, ctx) {
  const { activeIds, historyMap, studentId, levelId } = ctx;
  const hist = historyMap.get(subjectId);

  if (activeIds.has(subjectId)) {
    return {
      status: STATUS.ACTIVE,
      label: STATUS_LABEL.active,
      ended_at: null,
      exclude_retarget: !!hist?.exclude_retarget,
      history: hist || null,
    };
  }

  if (hist?.status === 'cancelled') {
    return {
      status: STATUS.CANCELLED,
      label: STATUS_LABEL.cancelled,
      ended_at: hist.ended_at,
      exclude_retarget: !!hist.exclude_retarget,
      history: hist,
    };
  }

  if (hist?.status === 'stopped') {
    return {
      status: STATUS.STOPPED,
      label: STATUS_LABEL.stopped,
      ended_at: hist.ended_at,
      exclude_retarget: !!hist.exclude_retarget,
      history: hist,
    };
  }

  const ever = wasEverInSubscriptions(studentId, subjectId, levelId);
  if (ever) {
    return {
      status: STATUS.PREVIOUS,
      label: STATUS_LABEL.previous,
      ended_at: hist?.ended_at || null,
      exclude_retarget: !!hist?.exclude_retarget,
      history: hist || null,
    };
  }

  if (hist?.status === 'active') {
    return {
      status: STATUS.STOPPED,
      label: STATUS_LABEL.stopped,
      ended_at: hist.ended_at,
      exclude_retarget: !!hist.exclude_retarget,
      history: hist,
    };
  }

  return {
    status: STATUS.NEVER,
    label: STATUS_LABEL.never,
    ended_at: null,
    exclude_retarget: !!hist?.exclude_retarget,
    history: hist || null,
  };
}

/**
 * Analyse complète matières du niveau vs historique réel de l'élève.
 */
function analyzeStudentSubjects(studentId) {
  const student = db
    .prepare(`SELECT s.*, l.name AS level_name FROM students s JOIN levels l ON l.id = s.level_id WHERE s.id = ?`)
    .get(studentId);
  if (!student) return null;

  const activeSub = db
    .prepare(
      `SELECT id FROM subscriptions WHERE student_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`
    )
    .get(studentId);

  const activeIds = new Set();
  if (activeSub) {
    db.prepare(`SELECT subject_id FROM subscription_subjects WHERE subscription_id = ?`)
      .all(activeSub.id)
      .forEach((r) => activeIds.add(r.subject_id));
  }

  const levelSubjects = db
    .prepare(
      `SELECT s.id, s.name FROM subjects s
       JOIN level_subjects ls ON ls.subject_id = s.id
       WHERE ls.level_id = ?
       ORDER BY s.name`
    )
    .all(student.level_id);

  const historyRows = db
    .prepare(
      `SELECT ssh.*, sub.name AS subject_name FROM student_subject_history ssh
       JOIN subjects sub ON sub.id = ssh.subject_id
       WHERE ssh.student_id = ? AND ssh.level_id = ?`
    )
    .all(studentId, student.level_id);

  const historyMap = new Map(historyRows.map((h) => [h.subject_id, h]));
  const ctx = {
    activeIds,
    historyMap,
    studentId,
    levelId: student.level_id,
    activeSubscriptionId: activeSub?.id || null,
  };

  const subjects = levelSubjects.map((sub) => {
    const resolved = resolveSubjectStatus(sub.id, ctx);
    const timeline = getSubjectTimeline(studentId, sub.id, student.level_id);
    return {
      id: sub.id,
      name: sub.name,
      status: resolved.status,
      status_label: resolved.label,
      ended_at: resolved.ended_at,
      exclude_retarget: resolved.exclude_retarget,
      last_period_label: timeline.last_period_label,
      can_propose: resolved.status === STATUS.NEVER && !resolved.exclude_retarget,
      can_repropose:
        (resolved.status === STATUS.STOPPED || resolved.status === STATUS.PREVIOUS) &&
        !resolved.exclude_retarget,
      can_add: [STATUS.NEVER, STATUS.STOPPED, STATUS.PREVIOUS].includes(resolved.status),
      timeline_summary: timeline.last_period_label,
    };
  });

  const summary = {
    active: subjects.filter((s) => s.status === STATUS.ACTIVE).length,
    never: subjects.filter((s) => s.status === STATUS.NEVER).length,
    stopped: subjects.filter((s) => s.status === STATUS.STOPPED).length,
    cancelled: subjects.filter((s) => s.status === STATUS.CANCELLED).length,
    previous: subjects.filter((s) => s.status === STATUS.PREVIOUS).length,
  };

  const current = subjects.filter((s) => s.status === STATUS.ACTIVE);
  const toPropose = subjects.filter((s) => s.status === STATUS.NEVER && !s.exclude_retarget);
  const past = subjects.filter(
    (s) => [STATUS.STOPPED, STATUS.CANCELLED, STATUS.PREVIOUS].includes(s.status)
  );

  return {
    student,
    level_name: student.level_name,
    active_subscription_id: activeSub?.id || null,
    summary,
    subjects,
    current,
    to_propose: toPropose,
    past,
  };
}

function buildSubjectWhatsApp(studentId, subjectId, mode = 'propose') {
  const analysis = analyzeStudentSubjects(studentId);
  if (!analysis) return null;

  const subject = analysis.subjects.find((s) => s.id === Number(subjectId));
  if (!subject) return null;

  const phone = normalizePhone(analysis.student.student_phone || analysis.student.parent_phone);
  const currentList = analysis.current.map((s) => s.name).join(' et ') || '—';

  let text;
  if (mode === 'repropose' || subject.status === STATUS.STOPPED) {
    text = `Bonjour ${analysis.student.full_name} 👋

Tu avais suivi ${subject.name} chez GSM Sidi Moumen.

Tu suis actuellement ${currentList}.

Si tu souhaites reprendre ${subject.name}, nous pouvons te proposer une formule adaptée pour ton niveau ${analysis.level_name}.

GSM Sidi Moumen`;
  } else {
    text = `Bonjour ${analysis.student.full_name} 👋

Tu suis actuellement ${currentList} chez GSM Sidi Moumen.

Pour ton niveau ${analysis.level_name}, nous proposons également ${subject.name}.

Si tu souhaites l'ajouter à ton programme, nous pouvons te proposer une formule adaptée.

GSM Sidi Moumen`;
  }

  return {
    phone,
    message: text,
    waUrl: phone ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : null,
    subject,
  };
}

/**
 * Remplit student_subject_history depuis les abonnements existants (migration unique, non destructive).
 */
function backfillSubjectHistoryFromSubscriptions() {
  const migKey = 'gsm.subject_history_backfill_v2';
  if (db.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(migKey)) return;

  const students = db.prepare(`SELECT id, level_id FROM students`).all();
  const upsertActive = db.prepare(
    `INSERT INTO student_subject_history (student_id, subject_id, level_id, status, started_at)
     VALUES (?, ?, ?, 'active', ?)
     ON CONFLICT(student_id, subject_id, level_id) DO NOTHING`
  );
  const upsertPrevious = db.prepare(
    `INSERT INTO student_subject_history (student_id, subject_id, level_id, status, started_at, ended_at)
     VALUES (?, ?, ?, 'stopped', ?, ?)
     ON CONFLICT(student_id, subject_id, level_id) DO NOTHING`
  );

  for (const st of students) {
    const activeSub = db
      .prepare(
        `SELECT id FROM subscriptions WHERE student_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`
      )
      .get(st.id);

    const activeSubjectIds = new Set();
    if (activeSub) {
      db.prepare(`SELECT subject_id FROM subscription_subjects WHERE subscription_id = ?`)
        .all(activeSub.id)
        .forEach((r) => activeSubjectIds.add(r.subject_id));
    }

    const everRows = db
      .prepare(
        `SELECT ss.subject_id,
                MIN(sub.start_date) AS first_start,
                MAX(sub.created_at) AS last_touch
         FROM subscription_subjects ss
         JOIN subscriptions sub ON sub.id = ss.subscription_id
         WHERE sub.student_id = ? AND sub.level_id = ?
         GROUP BY ss.subject_id`
      )
      .all(st.id, st.level_id);

    for (const row of everRows) {
      if (activeSubjectIds.has(row.subject_id)) {
        upsertActive.run(st.id, row.subject_id, st.level_id, row.first_start);
      } else {
        upsertPrevious.run(
          st.id,
          row.subject_id,
          st.level_id,
          row.first_start,
          row.last_touch?.slice(0, 10) || null
        );
      }
    }
  }

  db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')`).run(migKey);
}

module.exports = {
  STATUS,
  STATUS_LABEL,
  analyzeStudentSubjects,
  getSubjectTimeline,
  buildSubjectWhatsApp,
  backfillSubjectHistoryFromSubscriptions,
};
