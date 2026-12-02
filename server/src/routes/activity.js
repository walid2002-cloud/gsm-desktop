const express = require('express');
const { db } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware, requireRole('ADMIN'));

router.get('/', (req, res) => {
  const rows = db
    .prepare(
      `SELECT a.*, u.name AS user_name, u.username
       FROM activity_logs a
       LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC
       LIMIT 1000`
    )
    .all();
  res.json({ logs: rows });
});

module.exports = router;
