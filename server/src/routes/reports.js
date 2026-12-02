const express = require('express');
const XLSX = require('xlsx');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware, requireRole('ADMIN'));

router.get('/payments', (req, res) => {
  const { from, to } = req.query;
  const f = from || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const t = to || new Date().toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT p.*, s.full_name AS eleve
       FROM payments p
       JOIN students s ON s.id = p.student_id
       WHERE date(p.payment_date) BETWEEN date(?) AND date(?)
       ORDER BY p.payment_date`
    )
    .all(f, t);
  const sheet = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Paiements');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename=gsm-paiements-${f}_${t}.xlsx`);
  res.send(buf);
});

router.get('/students-by-level', (req, res) => {
  const rows = db
    .prepare(
      `SELECT s.full_name, s.student_phone, s.parent_phone, s.status, l.name AS niveau
       FROM students s
       JOIN levels l ON l.id = s.level_id
       ORDER BY l.name, s.full_name`
    )
    .all();
  const sheet = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Eleves');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=gsm-eleves-niveaux.xlsx');
  res.send(buf);
});

router.get('/late', (req, res) => {
  const { getOverdueStudents } = require('../services/lateStudents');
  const overdue = getOverdueStudents(db);
  const rows = overdue.map((s) => ({
    full_name: s.full_name,
    student_phone: s.student_phone || s.phone_display,
    remaining_amount: s.remaining_amount,
    due_date: s.due_date,
    payment_status: s.pay_category === 'partial' ? 'partiel' : 'en_retard',
  }));
  const sheet = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Retards');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=gsm-retards.xlsx');
  res.send(buf);
});

module.exports = router;
