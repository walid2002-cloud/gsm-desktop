const { db } = require('../db/database');

function logActivity(userId, action, details) {
  try {
    let detailsText = null;
    if (details != null) {
      detailsText = typeof details === 'string' ? details : JSON.stringify(details);
    }
    db.prepare(
      `INSERT INTO activity_logs (user_id, action, details) VALUES (?, ?, ?)`
    ).run(userId || null, action, detailsText);
  } catch (e) {
    console.error('activity_logs', e.message);
  }
}

module.exports = { logActivity };
