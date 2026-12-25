import { reportHeaderHtml, reportStyles } from './reportHtml.js';
/**
 * Moteur de l'onglet « Profs » — accessible à la Secrétaire, la Direction et l'Associé.
 *
 * Règles strictes :
 * - Un élève inscrit à 2+ matières avec le même prof compte UNE SEULE FOIS pour ce prof
 *   (et une seule fois par niveau).
 * - Les inscriptions retirées / archivées / stoppées sont exclues.
 * - Statut basé sur les paiements de COURS du mois sélectionné (frais d'inscription exclus).
 * - Pour le rôle SECRETAIRE : AUCUN montant dans les données renvoyées, ni dans les PDF,
 *   ni dans la liste copiée, ni dans le message WhatsApp.
 */

export function formatMonthFr(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return String(ym || '');
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

export function prevMonthOf(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return '';
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function buildProfsOverview({
  month,
  prevMonth,
  teachers = [],
  teacherSubjects = [],
  levelSubjects = [],
  levels = [],
  subjects = [],
  students = [],
  subscriptions = [],
  subscriptionSubjects = [],
  payments = [],
  role = 'SECRETAIRE',
}) {
  const hideMoney = role === 'SECRETAIRE';
  const m = String(month || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const pm = prevMonth || prevMonthOf(m);

  const teacherById = Object.fromEntries(teachers.map((t) => [Number(t.id), t]));
  const levelById = Object.fromEntries(levels.map((l) => [Number(l.id), l]));
  const subjectById = Object.fromEntries(subjects.map((s) => [Number(s.id), s]));

  // Affectations niveau + matière -> prof
  const assignedTeacherMap = new Map();
  for (const ts of teacherSubjects) {
    const key = `${Number(ts.level_id)}:${Number(ts.subject_id)}`;
    if (!assignedTeacherMap.has(key)) assignedTeacherMap.set(key, Number(ts.teacher_id));
  }

  // Matières actives sans professeur affecté
  const unassignedSubjects = [];
  for (const ls of levelSubjects) {
    const lid = Number(ls.level_id);
    const sid = Number(ls.subject_id);
    if (!levelById[lid] || !subjectById[sid]) continue;
    if (!assignedTeacherMap.has(`${lid}:${sid}`)) {
      unassignedSubjects.push({
        level_id: lid,
        level_name: levelById[lid].name,
        subject_id: sid,
        subject_name: subjectById[sid].name,
      });
    }
  }

  // Élèves actifs non retirés
  const activeStudents = new Map();
  for (const s of students) {
    if (s.status !== 'active') continue;
    if (String(s.continuation_status || 'continuing') === 'stopped') continue;
    activeStudents.set(Number(s.id), s);
  }

  // Paiements par élève sur le mois courant et le mois précédent (cours uniquement)
  const paidThisMonthByStudent = new Set();
  const paidPrevMonthByStudent = new Set();
  for (const p of payments) {
    const pMonth = String(p.payment_date || '').slice(0, 7);
    const sid = Number(p.student_id);
    if (pMonth === m) paidThisMonthByStudent.add(sid);
    if (pMonth === pm) paidPrevMonthByStudent.add(sid);
  }

  // Inscriptions actives par élève
  const subByStudent = new Map();
  for (const sub of subscriptions) {
    if (sub.status !== 'active') continue;
    const sid = Number(sub.student_id);
    if (!activeStudents.has(sid)) continue;
    if (!subByStudent.has(sid)) subByStudent.set(sid, sub);
  }

  // Matières par inscription
  const linesBySub = new Map();
  for (const ss of subscriptionSubjects) {
    const subId = Number(ss.subscription_id);
    if (!linesBySub.has(subId)) linesBySub.set(subId, []);
    linesBySub.get(subId).push(ss);
  }

  // Construire les cartes par prof avec déduplication stricte des élèves
  const cardsMap = new Map();
  for (const t of teachers) {
    if (t.status && t.status !== 'active') continue;
    cardsMap.set(Number(t.id), {
      teacher_id: Number(t.id),
      teacher_name: t.full_name,
      studentSet: new Set(),
      paidSet: new Set(),
      byLevel: new Map(), // level_id -> { level_id, level_name, studentSet, paidSet }
      unpaidByStudent: new Map(), // student_id -> detail
      allByStudent: new Map(), // student_id -> élève (payé ou non) pour « Voir ses élèves »
    });
  }

  for (const [studentId, sub] of subByStudent.entries()) {
    const student = activeStudents.get(studentId);
    const lines = linesBySub.get(Number(sub.id)) || [];
    if (!lines.length) continue;

    // Déterminer si l'élève est payé pour ce mois (paiement de cours encaissé ce mois OU due_date > fin du mois)
    // Mois déjà réglé à l'avance (ex. inscription du 26 au 31 : fin du mois + mois suivant)
    const coveredInAdvance = !!sub.due_date && String(sub.due_date).slice(0, 7) > m;
    const isPaidThisMonth = paidThisMonthByStudent.has(studentId) || coveredInAdvance;
    const paidPrev = paidPrevMonthByStudent.has(studentId);
    const enrollMonth = String(student.enrollment_date || sub.start_date || '').slice(0, 7);
    let prevStatus = 'unpaid_prev';
    let prevStatusLabel = `Pas payé en ${formatMonthFr(pm)}`;
    if (paidPrev) {
      prevStatus = 'paid_prev';
      prevStatusLabel = `Payé en ${formatMonthFr(pm)}`;
    } else if (enrollMonth >= m) {
      prevStatus = 'new';
      prevStatusLabel = 'Nouveau';
    }

    const levelId = Number(sub.level_id || student.level_id);
    const levelName = levelById[levelId]?.name || '—';

    // Résoudre toutes les matières + profs de cet élève
    const resolvedLines = lines.map((ln) => {
      const subjId = Number(ln.subject_id);
      const tId = Number(ln.teacher_id || assignedTeacherMap.get(`${levelId}:${subjId}`) || 0);
      return {
        subject_id: subjId,
        subject_name: subjectById[subjId]?.name || `Matière #${subjId}`,
        teacher_id: tId || null,
        teacher_name: tId ? teacherById[tId]?.full_name || null : null,
      };
    });

    // Regrouper par professeur pour cet élève (un élève = 1 seule entrée par prof !)
    const subjectsByTeacher = new Map();
    for (const rl of resolvedLines) {
      if (!rl.teacher_id) continue;
      if (!subjectsByTeacher.has(rl.teacher_id)) subjectsByTeacher.set(rl.teacher_id, []);
      subjectsByTeacher.get(rl.teacher_id).push(rl);
    }

    for (const [tId, teacherLines] of subjectsByTeacher.entries()) {
      if (!cardsMap.has(tId)) {
        const t = teacherById[tId];
        cardsMap.set(tId, {
          teacher_id: tId,
          teacher_name: t?.full_name || `Prof #${tId}`,
          studentSet: new Set(),
          paidSet: new Set(),
          byLevel: new Map(),
          unpaidByStudent: new Map(),
          allByStudent: new Map(),
        });
      }
      const card = cardsMap.get(tId);
      card.allByStudent.set(studentId, {
        student_id: studentId,
        full_name: student.full_name,
        level_id: levelId,
        level_name: levelName,
        subjects: teacherLines.map((x) => x.subject_name),
        paid: isPaidThisMonth,
      });
      card.studentSet.add(studentId);
      if (isPaidThisMonth) card.paidSet.add(studentId);

      if (!card.byLevel.has(levelId)) {
        card.byLevel.set(levelId, {
          level_id: levelId,
          level_name: levelName,
          studentSet: new Set(),
          paidSet: new Set(),
        });
      }
      const lvl = card.byLevel.get(levelId);
      lvl.studentSet.add(studentId);
      if (isPaidThisMonth) lvl.paidSet.add(studentId);

      if (!isPaidThisMonth) {
        const otherSubjects = resolvedLines
          .filter((rl) => rl.teacher_id !== tId)
          .map((rl) => ({
            subject_name: rl.subject_name,
            teacher_name: rl.teacher_name,
          }));

        const item = {
          student_id: studentId,
          full_name: student.full_name,
          level_id: levelId,
          level_name: levelName,
          student_phone: student.student_phone || null,
          parent_phone: student.parent_phone || null,
          subjects_with_teacher: teacherLines.map((x) => x.subject_name),
          other_subjects: otherSubjects,
          prev_status: prevStatus,
          prev_status_label: prevStatusLabel,
        };
        // IMPORTANT : aucun montant pour la secrétaire
        if (!hideMoney) {
          item.amount_due = Number(sub.remaining_amount ?? sub.total_price ?? 0);
        }
        card.unpaidByStudent.set(studentId, item);
      }
    }
  }

  const cards = [...cardsMap.values()]
    .filter((c) => c.studentSet.size > 0)
    .map((c) => {
      const enrolled = c.studentSet.size;
      const paid = c.paidSet.size;
      const remaining = Math.max(enrolled - paid, 0);
      const pct = enrolled ? Math.round((paid / enrolled) * 100) : 0;
      const levelsArr = [...c.byLevel.values()]
        .map((lv) => {
          const lEnrolled = lv.studentSet.size;
          const lPaid = lv.paidSet.size;
          const lRem = Math.max(lEnrolled - lPaid, 0);
          return {
            level_id: lv.level_id,
            level_name: lv.level_name,
            enrolled: lEnrolled,
            paid: lPaid,
            remaining: lRem,
            pct: lEnrolled ? Math.round((lPaid / lEnrolled) * 100) : 0,
          };
        })
        .sort((a, b) => a.level_name.localeCompare(b.level_name, 'fr'));

      const unpaid = [...c.unpaidByStudent.values()].sort(
        (a, b) =>
          a.level_name.localeCompare(b.level_name, 'fr') ||
          a.full_name.localeCompare(b.full_name, 'fr')
      );

      return {
        teacher_id: c.teacher_id,
        teacher_name: c.teacher_name,
        enrolled,
        paid,
        remaining,
        pct,
        levels: levelsArr,
        unpaid,
        students: [...c.allByStudent.values()].sort(
          (a, b) => a.level_name.localeCompare(b.level_name, 'fr') || a.full_name.localeCompare(b.full_name, 'fr')
        ),
        unpaid_summary: {
          total: unpaid.length,
          with_other_subjects: unpaid.filter((u) => u.other_subjects.length > 0).length,
          paid_last_month: unpaid.filter((u) => u.prev_status === 'paid_prev').length,
        },
      };
    })
    .sort((a, b) => b.enrolled - a.enrolled || a.teacher_name.localeCompare(b.teacher_name, 'fr'));

  return {
    month: m,
    prev_month: pm,
    hide_money: hideMoney,
    cards,
    unassigned_subjects: unassignedSubjects,
  };
}

/**
 * Message WhatsApp de relance depuis l'onglet Profs.
 * Pour la secrétaire (`hideMoney = true`), AUCUN montant n'est inclus.
 */
export function buildProfsWhatsAppReminder({ student, month, hideMoney = true }) {
  const mLabel = formatMonthFr(month);
  if (hideMoney || !student?.amount_due) {
    return `Salam, Centre GSM Mohammedia. Rappel : le règlement du mois de ${mLabel} pour ${student.full_name} (${student.level_name}) n’a pas encore été effectué. Merci de passer au centre. Chokran.`;
  }
  return `Salam, Centre GSM Mohammedia. Rappel : le règlement de ${mLabel} pour ${student.full_name} (${student.level_name}) est de ${Math.round(Number(student.amount_due))} DH. Merci de passer au centre. Chokran.`;
}

/**
 * Texte à copier pour WhatsApp — sans montant pour la secrétaire.
 */
export function buildProfsUnpaidCopyText({ teacherName, month, unpaid = [], hideMoney = true }) {
  const mLabel = formatMonthFr(month);
  const lines = [`GSM Mohammedia — Élèves non payés · ${teacherName} (${mLabel})`, ''];
  const byLevel = new Map();
  for (const st of unpaid) {
    if (!byLevel.has(st.level_name)) byLevel.set(st.level_name, []);
    byLevel.get(st.level_name).push(st);
  }
  for (const [lvl, list] of byLevel.entries()) {
    lines.push(`▸ ${lvl} (${list.length})`);
    for (const st of list) {
      const phone = st.parent_phone || st.student_phone || 'Sans numéro';
      const subj = (st.subjects_with_teacher || []).join(', ');
      const extra =
        !hideMoney && st.amount_due != null ? ` · ${Math.round(Number(st.amount_due))} DH` : '';
      lines.push(`- ${st.full_name} (${subj}) · ${phone} · ${st.prev_status_label}${extra}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

/**
 * HTML imprimable / PDF pour la liste des non payés d'un prof (aucun montant si hideMoney).
 */
export function buildProfsUnpaidPdfHtml({ teacherName, month, unpaid = [], hideMoney = true }) {
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mLabel = formatMonthFr(month);
  const rows = unpaid
    .map(
      (st) => `<tr>
      <td>${esc(st.level_name)}</td>
      <td><strong>${esc(st.full_name)}</strong></td>
      <td>${esc((st.subjects_with_teacher || []).join(', '))}</td>
      <td>${esc((st.other_subjects || []).map((o) => `${o.subject_name}${o.teacher_name ? ` (${o.teacher_name})` : ''}`).join(', ') || '—')}</td>
      <td>${esc(st.prev_status_label)}</td>
      <td>${esc(st.parent_phone || st.student_phone || '—')}</td>
      ${!hideMoney ? `<td style="text-align:right">${st.amount_due != null ? `${Math.round(Number(st.amount_due))} DH` : '—'}</td>` : ''}
    </tr>`
    )
    .join('');

  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<title>Non payés — ${esc(teacherName)} (${esc(mLabel)})</title>
<style>${reportStyles(true)}</style></head><body>
${reportHeaderHtml(`Non payés · ${teacherName}`, `GSM Mohammedia — ${mLabel} · ${unpaid.length} élève${unpaid.length > 1 ? 's' : ''}`)}
<table class="report-table"><thead><tr>
  <th>Niveau</th><th>Élève</th><th>Matières (${esc(teacherName)})</th><th>Autres matières</th><th>Mois précédent</th><th>Téléphone</th>
  ${!hideMoney ? '<th style="text-align:right">Reste</th>' : ''}
</tr></thead><tbody>${rows || `<tr><td colspan="${hideMoney ? 6 : 7}">Aucun élève non payé.</td></tr>`}</tbody></table>
</body></html>`;
}
