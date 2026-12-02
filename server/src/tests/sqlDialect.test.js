const assert = require('assert');
const { translateSql } = require('../db/sqlDialect');

function check(sql, includes) {
  const out = translateSql(sql);
  for (const part of includes) {
    assert.ok(out.includes(part), `attendu « ${part} » dans:\n${out}\n(depuis ${sql})`);
  }
  return out;
}

check("SELECT date('now')", ["to_char(CURRENT_DATE, 'YYYY-MM-DD')"]);
check("SELECT date('now', '+3 days')", ["INTERVAL '3 days'"]);
check("SELECT date(?, '-14 days')", ["$1", "INTERVAL '14 days'"]);
check("SELECT datetime('now')", ["to_char(NOW()"]);
check("SELECT datetime('now', '-90 days')", ["INTERVAL '90 days'"]);
check("INSERT OR IGNORE INTO subjects (name) VALUES (?)", [
  'INSERT INTO subjects',
  'ON CONFLICT DO NOTHING',
  'RETURNING id',
  '$1',
]);
check("SELECT GROUP_CONCAT(subj.name, ', ') FROM subjects subj", ['string_agg']);
check('SELECT GROUP_CONCAT(DISTINCT subj.name)', ['string_agg(DISTINCT']);
check("SELECT strftime('%Y-%m', payment_date) AS month FROM payments", ["YYYY-MM"]);
check("SELECT * FROM teachers WHERE IFNULL(phone,'') LIKE ?", ['COALESCE(', '$1']);
check("SELECT 1 FROM settings WHERE key = ?", ['"key"', '$1']);
check(
  `INSERT INTO student_subject_history (student_id, subject_id, level_id, status)
   VALUES (?, ?, ?, ?)
   ON CONFLICT(student_id, subject_id, level_id) DO UPDATE SET status = excluded.status`,
  ['ON CONFLICT (student_id', '$1', '$4']
);
check('PRAGMA table_info(students)', ['information_schema.columns', 'students']);

const noId = translateSql('INSERT INTO pricing_pack_levels (pack_id, level_id) VALUES (?, ?)');
assert.ok(!/RETURNING/i.test(noId), noId);

console.log('sqlDialect.test.js OK');
