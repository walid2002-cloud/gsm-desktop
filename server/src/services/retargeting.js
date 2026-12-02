const { db } = require('../db/database');
const { analyzeStudentSubjects, buildSubjectWhatsApp } = require('./studentSubjectAnalysis');

/**
 * Identifie les matières disponibles pour le niveau de l'élève qu'il ne suit pas actuellement.
 * (Compatibilité avec la vue retargeting globale.)
 */
function getRetargetingOpportunities(studentId) {
  const analysis = analyzeStudentSubjects(studentId);
  if (!analysis) return null;

  const opportunities = analysis.subjects
    .filter(
      (s) =>
        (s.status === 'never' || s.status === 'stopped' || s.status === 'previous') &&
        !s.exclude_retarget
    )
    .map((s) => ({
      id: s.id,
      name: s.name,
      historyStatus: s.status === 'never' ? 'never' : s.status,
      priority: s.status === 'never' ? 'high' : 'medium',
      label: s.status_label,
    }));

  const current = analysis.current.map((s) => ({ ...s, status: 'active' }));
  const past = analysis.past.map((s) => ({
    id: s.id,
    name: s.name,
    historyStatus: s.status,
    history: s,
  }));

  const lastContact = db
    .prepare(
      `SELECT rc.*, u.name AS contacted_by_name, sub.name AS subject_name
       FROM retargeting_contacts rc
       LEFT JOIN users u ON u.id = rc.contacted_by
       LEFT JOIN subjects sub ON sub.id = rc.subject_id
       WHERE rc.student_id = ?
       ORDER BY rc.contact_date DESC LIMIT 5`
    )
    .all(studentId);

  return {
    student: analysis.student,
    currentSubjects: current,
    opportunities,
    pastSubjects: past,
    contacts: lastContact,
    subjectAnalysis: analysis,
  };
}

function listRetargetingGlobal(filters = {}) {
  const { level_id, missing_subject_id, contact_status } = filters;
  let sql = `
    SELECT s.id, s.full_name, s.student_phone, s.parent_phone, l.name AS level_name, l.id AS level_id
    FROM students s
    JOIN levels l ON l.id = s.level_id
    WHERE s.status = 'active'
  `;
  const params = [];
  if (level_id) {
    sql += ` AND s.level_id = ?`;
    params.push(level_id);
  }
  sql += ` ORDER BY s.full_name`;
  const students = db.prepare(sql).all(...params);

  const rows = [];
  for (const st of students) {
    const data = getRetargetingOpportunities(st.id);
    if (!data || data.opportunities.length === 0) continue;

    let opps = data.opportunities;
    if (missing_subject_id) {
      opps = opps.filter((o) => o.id === Number(missing_subject_id));
      if (!opps.length) continue;
    }

    const lastContact = data.contacts[0] || null;
    if (contact_status === 'never' && lastContact) continue;
    if (contact_status === 'contacted' && !lastContact) continue;

    const activeSub = db
      .prepare(
        `SELECT GROUP_CONCAT(subj.name, ', ') AS names FROM subscription_subjects ss
         JOIN subjects subj ON subj.id = ss.subject_id
         JOIN subscriptions sub ON sub.id = ss.subscription_id
         WHERE sub.student_id = ? AND sub.status = 'active'`
      )
      .get(st.id);

    rows.push({
      student_id: st.id,
      full_name: st.full_name,
      level_name: st.level_name,
      phone: st.student_phone || st.parent_phone,
      current_subjects: activeSub?.names || '',
      missing_subjects: opps.map((o) => o.name).join(', '),
      opportunity_count: opps.length,
      last_contact: lastContact?.contact_date || null,
      last_result: lastContact?.result || null,
    });
  }
  return rows;
}

function buildWhatsAppMessage(studentId, subjectIds = []) {
  if (subjectIds.length === 1) {
    return buildSubjectWhatsApp(studentId, subjectIds[0], 'propose');
  }

  const data = getRetargetingOpportunities(studentId);
  if (!data) return null;

  const phone = (data.student.student_phone || data.student.parent_phone || '').replace(/\D/g, '');
  let normalized = phone;
  if (normalized.startsWith('0')) normalized = '212' + normalized.slice(1);
  if (!normalized.startsWith('212') && normalized.length === 9) normalized = '212' + normalized;

  const opps =
    subjectIds.length > 0
      ? data.opportunities.filter((o) => subjectIds.includes(o.id))
      : data.opportunities;

  const subjectList = opps.map((o) => `- ${o.name}`).join('\n');
  const currentList = data.currentSubjects.map((s) => s.name).join(' et ') || '—';

  const text = `Bonjour ${data.student.full_name} 👋

Tu suis actuellement ${currentList} chez GSM Sidi Moumen.

Pour ton niveau ${data.student.level_name}, nous proposons également :
${subjectList}

Si tu souhaites compléter ta préparation, nous pouvons te proposer une formule adaptée.

GSM Sidi Moumen`;

  return {
    phone: normalized,
    message: text,
    waUrl: normalized ? `https://wa.me/${normalized}?text=${encodeURIComponent(text)}` : null,
  };
}

module.exports = { getRetargetingOpportunities, listRetargetingGlobal, buildWhatsAppMessage };
