const express = require('express');
const { db } = require('../db/database');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware);

router.get('/', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ students: [], teachers: [], receipts: [], classes: [] });
  const like = `%${q}%`;

  const students = db
    .prepare(
      `SELECT s.id, s.full_name, s.student_phone, s.parent_phone, l.name AS level_name, s.status
       FROM students s
       LEFT JOIN levels l ON l.id = s.level_id
       WHERE s.full_name LIKE ? OR s.student_phone LIKE ? OR s.parent_phone LIKE ?
       ORDER BY s.status = 'active' DESC, s.full_name
       LIMIT 8`
    )
    .all(like, like, like);

  const teachers =
    req.user.role === 'ADMIN'
      ? db
          .prepare(
            `SELECT id, full_name, phone FROM teachers
             WHERE full_name LIKE ? OR IFNULL(phone,'') LIKE ?
             ORDER BY full_name LIMIT 6`
          )
          .all(like, like)
      : [];

  const receipts = db
    .prepare(
      `SELECT r.receipt_number, r.payment_id, p.student_id, s.full_name AS student_name, p.amount
       FROM receipts r
       JOIN payments p ON p.id = r.payment_id
       JOIN students s ON s.id = p.student_id
       WHERE r.receipt_number LIKE ?
       LIMIT 6`
    )
    .all(like);

  const classes = db
    .prepare(
      `SELECT id, name, cycle FROM levels
       WHERE COALESCE(is_active, 1) = 1 AND name LIKE ?
       ORDER BY name LIMIT 6`
    )
    .all(like);

  res.json({ students, teachers, receipts, classes });
});

module.exports = router;
