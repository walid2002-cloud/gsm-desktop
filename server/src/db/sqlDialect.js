/**
 * Traduit le SQL SQLite de GSM vers PostgreSQL, sans changer les appels métier.
 */

function findMatchingParen(sql, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelArgs(inner) {
  const parts = [];
  let buf = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      buf += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf);
  return parts;
}

function intervalSql(mod) {
  const m = String(mod || '')
    .trim()
    .replace(/^'|'$/g, '');
  const hit = m.match(/^([+-])?\s*(\d+)\s+(days?|months?|years?|hours?)$/i);
  if (!hit) return null;
  const sign = hit[1] === '-' ? '-' : '+';
  const n = hit[2];
  const unit = hit[3].replace(/s$/i, '');
  return { sign, sql: `INTERVAL '${n} ${unit}s'` };
}

function rewriteDateInner(inner) {
  const parts = splitTopLevelArgs(inner).map((p) => p.trim());
  if (!parts.length) return "to_char(CURRENT_DATE, 'YYYY-MM-DD')";

  const toBase = (arg) => {
    if (/^'now'$/i.test(arg)) return 'CURRENT_DATE';
    if (arg === '?') return '(?::text)::date';
    return `(${arg})::timestamp`;
  };

  if (parts.length === 1) {
    const arg = parts[0];
    if (/^'now'$/i.test(arg)) return "to_char(CURRENT_DATE, 'YYYY-MM-DD')";
    if (arg === '?') return "to_char((?::text)::date, 'YYYY-MM-DD')";
    return `to_char((${arg})::timestamp, 'YYYY-MM-DD')`;
  }

  const base = toBase(parts[0]);
  const mod = parts[1].replace(/^'|'$/g, '');
  const iv = intervalSql(mod);
  if (!iv) return `to_char(${base}, 'YYYY-MM-DD')`;
  return `to_char((${base}) ${iv.sign} ${iv.sql}, 'YYYY-MM-DD')`;
}

function rewriteDatetimeInner(inner) {
  const parts = splitTopLevelArgs(inner).map((p) => p.trim());
  if (!parts.length || (parts.length === 1 && /^'now'$/i.test(parts[0]))) {
    return "to_char(NOW(), 'YYYY-MM-DD HH24:MI:SS')";
  }
  const toBase = (arg) => {
    if (/^'now'$/i.test(arg)) return 'NOW()';
    if (arg === '?') return '(?::text)::timestamp';
    return `(${arg})::timestamp`;
  };
  if (parts.length === 1) {
    return `to_char(${toBase(parts[0])}, 'YYYY-MM-DD HH24:MI:SS')`;
  }
  const iv = intervalSql(parts[1].replace(/^'|'$/g, ''));
  if (!iv) return `to_char(${toBase(parts[0])}, 'YYYY-MM-DD HH24:MI:SS')`;
  return `to_char((${toBase(parts[0])}) ${iv.sign} ${iv.sql}, 'YYYY-MM-DD HH24:MI:SS')`;
}

function rewriteGroupConcat(inner) {
  const parts = splitTopLevelArgs(inner).map((p) => p.trim());
  const expr = parts[0] || "''";
  const sep = parts[1] || "','";
  const distinct = /^\s*DISTINCT\s+/i.test(expr);
  const core = expr.replace(/^\s*DISTINCT\s+/i, '');
  if (distinct) return `string_agg(DISTINCT (${core})::text, ${sep})`;
  return `string_agg((${core})::text, ${sep})`;
}

function rewriteStrftime(inner) {
  const parts = splitTopLevelArgs(inner).map((p) => p.trim());
  const fmtRaw = (parts[0] || "'%Y-%m-%d'").replace(/^'|'$/g, '');
  const src = parts[1] || 'CURRENT_TIMESTAMP';
  const map = {
    '%Y-%m-%d': 'YYYY-MM-DD',
    '%Y-%m': 'YYYY-MM',
    '%Y': 'YYYY',
    '%m': 'MM',
    '%d': 'DD',
    '%H:%M:%S': 'HH24:MI:SS',
  };
  const pgFmt = map[fmtRaw] || 'YYYY-MM-DD';
  if (src === '?') return `to_char((?::text)::timestamp, '${pgFmt}')`;
  return `to_char((${src})::timestamp, '${pgFmt}')`;
}

function rewriteRound(inner) {
  const parts = splitTopLevelArgs(inner).map((p) => p.trim());
  if (parts.length < 2) return `ROUND(${inner})`;
  return `ROUND((${parts[0]})::numeric, ${parts[1]})::float8`;
}

function replaceFunctionCalls(sql, name, rewriter) {
  const re = new RegExp(`\\b${name}\\s*\\(`, 'gi');
  let out = '';
  let last = 0;
  let m = re.exec(sql);
  while (m) {
    const open = m.index + m[0].length - 1;
    const close = findMatchingParen(sql, open);
    if (close < 0) break;
    const inner = sql.slice(open + 1, close);
    out += sql.slice(last, m.index) + rewriter(inner);
    last = close + 1;
    re.lastIndex = last;
    m = re.exec(sql);
  }
  return out + sql.slice(last);
}

function quoteReservedColumns(sql) {
  let s = sql.replace(/\bsettings\.key\b/gi, 'settings."key"');
  if (/\bsettings\b/i.test(s) && !/^\s*(CREATE|ALTER|DROP)\b/i.test(s)) {
    s = s.replace(/(?<!(?:PRIMARY|FOREIGN)\s+)(?<![\w."])key(?![\w"])/gi, '"key"');
  }
  return s;
}

function placeholdersToPg(sql) {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

function shouldReturningId(sql) {
  if (!/^\s*INSERT\b/i.test(sql)) return false;
  if (/\bRETURNING\b/i.test(sql)) return false;
  if (/pricing_pack_levels/i.test(sql)) return false;
  return true;
}

function translateSql(sql) {
  let s = String(sql || '').trim();
  if (!s) return s;

  if (/^\s*PRAGMA\s+table_info\s*\(\s*([A-Za-z_][\w]*)\s*\)/i.test(s)) {
    const table = s.match(/PRAGMA\s+table_info\s*\(\s*([A-Za-z_][\w]*)\s*\)/i)[1];
    return `SELECT column_name AS name, data_type AS type,
      CASE WHEN is_nullable = 'NO' THEN 1 ELSE 0 END AS notnull,
      column_default AS dflt_value,
      CASE WHEN column_name = 'id' THEN 1 ELSE 0 END AS pk
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = '${table}'
      ORDER BY ordinal_position`;
  }

  if (/sqlite_master/i.test(s)) {
    if (/type\s*=\s*'table'/i.test(s) && /name\s*=/i.test(s)) {
      return placeholdersToPg(
        `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ?`
      );
    }
    if (/type\s*=\s*'index'/i.test(s)) {
      return `SELECT indexname AS name, indexdef AS sql FROM pg_indexes WHERE tablename = $1 AND indexdef IS NOT NULL`;
    }
    return `SELECT NULL AS sql WHERE FALSE`;
  }

  const ignore = /\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(s);
  s = s.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, 'INSERT INTO');
  s = s.replace(/\bINSERT\s+OR\s+REPLACE\s+INTO\b/gi, 'INSERT INTO');
  s = s.replace(/\bIFNULL\s*\(/gi, 'COALESCE(');
  s = s.replace(/\s+COLLATE\s+NOCASE\b/gi, '');
  s = s.replace(/\bON CONFLICT\s*\(/gi, 'ON CONFLICT (');

  s = replaceFunctionCalls(s, 'ROUND', rewriteRound);
  s = replaceFunctionCalls(s, 'GROUP_CONCAT', rewriteGroupConcat);
  s = replaceFunctionCalls(s, 'strftime', rewriteStrftime);
  s = replaceFunctionCalls(s, 'datetime', rewriteDatetimeInner);
  s = replaceFunctionCalls(s, 'date', rewriteDateInner);
  s = quoteReservedColumns(s);

  if (ignore && !/\bON CONFLICT\b/i.test(s)) {
    s = s.replace(/;?\s*$/, ' ON CONFLICT DO NOTHING');
  }

  if (shouldReturningId(s)) {
    s = s.replace(/;?\s*$/, ' RETURNING id');
  }

  s = placeholdersToPg(s);
  return s;
}

module.exports = {
  translateSql,
  replaceFunctionCalls,
  rewriteDateInner,
};
