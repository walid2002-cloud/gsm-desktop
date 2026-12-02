const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { getTeacherAssignment } = require('../services/subscriptionInsert');

const router = express.Router();
router.use(authMiddleware);

function upsertAssignment(teacherId, a) {
  const levelId = Number(a.level_id);
  const subjectId = Number(a.subject_id);
  const mode = a.remuneration_mode === 'percentage' ? 'percentage' : 'fixed_per_student';
  const pct =
    a.percentage_override !== undefined && a.percentage_override !== '' && a.percentage_override != null
      ? Number(a.percentage_override)
      : null;
  const fixed =
    a.fixed_amount_per_student !== undefined && a.fixed_amount_per_student !== '' && a.fixed_amount_per_student != null
      ? Number(a.fixed_amount_per_student)
      : null;
  db.prepare(`DELETE FROM teacher_subjects WHERE level_id = ? AND subject_id = ?`).run(levelId, subjectId);
  db.prepare(
    `INSERT INTO teacher_subjects (teacher_id, level_id, subject_id, percentage_override, remuneration_mode, fixed_amount_per_student)
     VALUES (?,?,?,?,?,?)`
  ).run(teacherId, levelId, subjectId, pct, mode, fixed);
}

router.get('/for-select', (req, res) => {
  const teachers = db
    .prepare(`SELECT id, full_name FROM teachers WHERE status = 'active' ORDER BY full_name`)
    .all();
  res.json({ teachers });
});

router.get('/preview-assign', (req, res) => {
  const { level_id, subject_id } = req.query;
  if (!level_id || !subject_id) {
    return res.status(400).json({ error: 'Niveau et matière requis' });
  }
  const isAdmin = req.user.role === 'ADMIN';
  const ta = getTeacherAssignment(Number(level_id), Number(subject_id));
  let teacher_name = null;
  if (ta.teacher_id) {
    const t = db.prepare(`SELECT full_name FROM teachers WHERE id = ?`).get(ta.teacher_id);
    teacher_name = t?.full_name || null;
  }
  res.json({
    assigned: !!ta.teacher_id,
    teacher_id: ta.teacher_id,
    teacher_name,
    teacher_percentage: isAdmin ? ta.percentage : undefined,
  });
});

router.get('/catalog', requireRole('ADMIN'), (_req, res) => {
  const { getOfficialCatalog } = require('../services/officialTeacherRoster');
  res.json(getOfficialCatalog(db));
});

router.get('/', requireRole('ADMIN'), (req, res) => {
  const { enrichTeacherListRow } = require('../services/teacherStats');
  const { q } = req.query;
  let sql = `SELECT * FROM teachers WHERE 1=1`;
  const params = [];
  if (q) {
    sql += ` AND full_name LIKE ?`;
    params.push(`%${q}%`);
  }
  sql += ` ORDER BY full_name`;
  const teachers = db
    .prepare(sql)
    .all(...params)
    .map(enrichTeacherListRow);
  res.json({ teachers });
});

router.post('/', requireRole('ADMIN'), (req, res) => {
  const {
    full_name,
    phone,
    email,
    remuneration_type,
    fixed_amount_per_student,
    default_percentage,
    status,
    level_id,
    subject_id,
    assignment_percentage,
    assignments,
  } = req.body || {};
  if (!full_name) return res.status(400).json({ error: 'Nom requis' });

  const assignList = Array.isArray(assignments) && assignments.length
    ? assignments
    : level_id && subject_id
      ? [{ level_id, subject_id, percentage_override: assignment_percentage }]
      : [];

  if (!assignList.length && !req.body.identity_only) {
    return res.status(400).json({ error: 'Au moins une affectation niveau + matière est requise.' });
  }

  let id;
  try {
    const tx = db.transaction(() => {
      const r = db
        .prepare(
          `INSERT INTO teachers (full_name, phone, email, remuneration_type, fixed_amount_per_student, default_percentage, status)
           VALUES (?,?,?,?,?,?,?)`
        )
        .run(
          full_name.trim(),
          phone || null,
          email || null,
          remuneration_type || 'percentage',
          fixed_amount_per_student || 0,
          default_percentage != null ? default_percentage : 30,
          status || 'active'
        );
      id = r.lastInsertRowid;
      if (assignList.length) {
        for (const a of assignList) {
          if (!a.level_id || !a.subject_id) continue;
          upsertAssignment(id, a);
        }
      }
    });
    tx();
  } catch (e) {
    console.error(e);
    const { humanizeError } = require('../utils/humanizeError');
    return res.status(400).json({ error: humanizeError(e, 'Impossible de créer ce professeur.') });
  }
  logActivity(req.user.id, 'teacher_created', `Professeur créé : ${full_name.trim()}.`);
  res.status(201).json({ id });
});

router.patch('/:id', requireRole('ADMIN'), (req, res) => {
  const b = req.body || {};
  const fields = [];
  const vals = [];
  for (const k of [
    'full_name',
    'phone',
    'email',
    'remuneration_type',
    'fixed_amount_per_student',
    'default_percentage',
    'status',
  ]) {
    if (b[k] !== undefined) {
      fields.push(`${k} = ?`);
      vals.push(b[k]);
    }
  }
  if (!fields.length) return res.status(400).json({ error: 'Rien à modifier' });
  vals.push(req.params.id);
  db.prepare(`UPDATE teachers SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
  logActivity(req.user.id, 'teacher_updated', `Professeur #${req.params.id} modifié.`);
  res.json({ ok: true });
});

router.delete('/:id(\\d+)', requireRole('ADMIN'), (req, res) => {
  const id = Number(req.params.id);
  const t = db.prepare(`SELECT full_name FROM teachers WHERE id = ?`).get(id);
  if (!t) return res.status(404).json({ error: 'Professeur introuvable' });

  const nSubj = db.prepare(`SELECT COUNT(*) AS c FROM subscription_subjects WHERE teacher_id = ?`).get(id).c;
  const nPay = db.prepare(`SELECT COUNT(*) AS c FROM teacher_payments WHERE teacher_id = ?`).get(id).c;
  if (nSubj > 0 || nPay > 0) {
    return res.status(400).json({
      error:
        'Impossible de supprimer ce professeur : des inscriptions (répartition matière) ou des versements existent encore. Utilisez « Désactiver » pour le retirer des nouveaux cours sans effacer l’historique.',
      code: 'TEACHER_HAS_HISTORY',
      subscription_subjects: nSubj,
      teacher_payments: nPay,
    });
  }

  try {
    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM teacher_subjects WHERE teacher_id = ?`).run(id);
      db.prepare(`DELETE FROM teachers WHERE id = ?`).run(id);
    });
    tx();
  } catch (e) {
    console.error(e);
    return res.status(400).json({
      error:
        e.message ||
        'Suppression impossible (références en base). Désactivez le professeur à la place.',
      code: 'TEACHER_DELETE_BLOCKED',
    });
  }

  logActivity(req.user.id, 'teacher_deleted', `Professeur supprimé : ${t.full_name} (#${id}).`);
  res.json({ ok: true });
});

router.post('/:id/assign', requireRole('ADMIN'), (req, res) => {
  const { level_id, subject_id } = req.body || {};
  if (!level_id || !subject_id) return res.status(400).json({ error: 'Niveau et matière requis' });
  try {
    upsertAssignment(Number(req.params.id), req.body);
  } catch (e) {
    const { humanizeError } = require('../utils/humanizeError');
    return res.status(400).json({ error: humanizeError(e) });
  }
  res.json({ ok: true });
});

router.put('/:id/assignments', requireRole('ADMIN'), (req, res) => {
  const { assignments } = req.body || {};
  if (!Array.isArray(assignments)) return res.status(400).json({ error: 'Liste d’affectations requise' });
  const teacherId = Number(req.params.id);
  const t = db.prepare(`SELECT id FROM teachers WHERE id = ?`).get(teacherId);
  if (!t) return res.status(404).json({ error: 'Professeur introuvable' });
  try {
    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM teacher_subjects WHERE teacher_id = ?`).run(teacherId);
      for (const a of assignments) {
        if (!a.level_id || !a.subject_id) continue;
        upsertAssignment(teacherId, a);
      }
    });
    tx();
  } catch (e) {
    console.error(e);
    const { humanizeError } = require('../utils/humanizeError');
    return res.status(400).json({ error: humanizeError(e, 'Impossible de mettre à jour les affectations.') });
  }
  logActivity(req.user.id, 'teacher_assignments_updated', `Affectations prof #${teacherId} mises à jour.`);
  res.json({ ok: true });
});

router.get('/:id/students', requireRole('ADMIN'), (req, res) => {
  const { listTeacherStudents, filterAndSortTeacherStudents, splitPaidUnpaid } = require('../services/teacherRoster');
  const rows = listTeacherStudents(Number(req.params.id), {
    month: req.query.month,
    period: req.query.period || 'month',
  });
  const filtered = filterAndSortTeacherStudents(rows, {
    pay_status: req.query.pay_status,
    sort: req.query.sort,
  });
  const split = splitPaidUnpaid(filtered);
  const teacher = db.prepare(`SELECT id, full_name FROM teachers WHERE id = ?`).get(req.params.id);
  if (!teacher) return res.status(404).json({ error: 'Professeur introuvable' });
  res.json({
    teacher,
    month: (req.query.month || new Date().toISOString().slice(0, 7)).slice(0, 7),
    period: req.query.period || 'month',
    students: filtered,
    paid: split.paid,
    unpaid: split.unpaid,
    summary: {
      total: filtered.length,
      paid: split.paid.length,
      unpaid: split.unpaid.length,
      partial: filtered.filter((r) => r.payment_status === 'partiel').length,
    },
  });
});

router.get('/:id/students.xlsx', requireRole('ADMIN'), (req, res) => {
  const XLSX = require('xlsx');
  const { listTeacherStudents, filterAndSortTeacherStudents, splitPaidUnpaid } = require('../services/teacherRoster');
  const teacher = db.prepare(`SELECT id, full_name FROM teachers WHERE id = ?`).get(req.params.id);
  if (!teacher) return res.status(404).json({ error: 'Professeur introuvable' });
  const rows = filterAndSortTeacherStudents(
    listTeacherStudents(Number(req.params.id), { month: req.query.month, period: req.query.period || 'month' }),
    { pay_status: req.query.pay_status, sort: req.query.sort }
  );
  const { paid, unpaid } = splitPaidUnpaid(rows);
  const PAY_FR = { paye: 'Payé', partiel: 'Partiel', non_paye: 'Non payé', en_retard: 'En retard' };
  const splitName = (full) => {
    const parts = String(full || '').trim().split(/\s+/);
    if (parts.length < 2) return { prenom: full || '', nom: '' };
    return { prenom: parts[0], nom: parts.slice(1).join(' ') };
  };
  const toSheet = (list) =>
    list.map((r) => {
      const n = splitName(r.full_name);
      return {
        Nom: n.nom,
        Prénom: n.prenom,
        Classe: r.level_name,
        Matière: r.subject_name,
        'Montant payé': r.paid_amount,
        Statut: PAY_FR[r.payment_status] || r.payment_status,
      };
    });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(toSheet(paid)), 'Eleves_payes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(toSheet(unpaid)), 'Eleves_non_payes');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const safe = String(teacher.full_name || 'prof').replace(/[^\w\-]+/g, '_').slice(0, 40);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="GSM_Eleves_${safe}.xlsx"`);
  logActivity(req.user.id, 'teacher_roster_export', { teacher_id: teacher.id });
  res.send(buf);
});

router.get('/:id/detail', requireRole('ADMIN'), (req, res) => {
  const { getTeacherFullDetail, monthToPeriod } = require('../services/teacherStats');
  const month = req.query.month;
  let ps = req.query.period_start;
  let pe = req.query.period_end;
  if (month) {
    const p = monthToPeriod(month);
    ps = p.period_start;
    pe = p.period_end;
  }
  if (!ps || !pe) {
    const now = new Date();
    ps = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
    pe = now.toISOString().slice(0, 10);
  }
  const data = getTeacherFullDetail(Number(req.params.id), ps, pe);
  if (!data) return res.status(404).json({ error: 'Professeur introuvable' });
  res.json(data);
});

module.exports = router;
