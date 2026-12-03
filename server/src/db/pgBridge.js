const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');
const path = require('path');
const { translateSql } = require('./sqlDialect');

function getDatabaseUrl() {
  return process.env.DATABASE_URL || process.env.GSM_DATABASE_URL || '';
}

function isPostgres() {
  return Boolean(getDatabaseUrl());
}

function coerceValue(key, value) {
  if (typeof value !== 'string') return value;
  const k = String(key);
  if (/phone|date|month|receipt|status|notes|name|cycle|role|action|token|hash|secret/i.test(k)) {
    if (!/id$/i.test(k) && !/_count$/i.test(k) && k !== 'c' && k !== 's') return value;
  }
  if (/^-?\d+$/.test(value)) return Number(value);
  if (/^-?\d+\.\d+$/.test(value)) return Number(value);
  return value;
}

function coerceRow(row) {
  if (!row) return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) out[k] = coerceValue(k, v);
  return out;
}

function createWorker(connectionString) {
  const worker = new Worker(path.join(__dirname, 'pgWorker.js'), {
    workerData: { connectionString },
  });
  // Les appels sont synchrones (Atomics.wait) : le worker ne doit pas empêcher la fin du processus.
  worker.unref();
  return worker;
}

function callWorker(worker, cmd, extra = {}) {
  const { port1, port2 } = new MessageChannel();
  const sab = new SharedArrayBuffer(4);
  const lock = new Int32Array(sab);
  worker.postMessage({ cmd, sab, port: port2, ...extra }, [port2]);
  const wait = Atomics.wait(lock, 0, 0, 60000);
  if (wait === 'timed-out') {
    throw new Error('Délai dépassé pour PostgreSQL.');
  }
  const received = receiveMessageOnPort(port1);
  if (!received) throw new Error('Pas de réponse PostgreSQL.');
  const msg = received.message;
  if (!msg.ok) {
    const err = new Error(msg.error || 'Erreur PostgreSQL');
    err.code = msg.code;
    throw err;
  }
  return msg.result;
}

function createPgDatabase(connectionString) {
  const worker = createWorker(connectionString);

  function runQuery(sql, params) {
    const translated = translateSql(sql);
    return callWorker(worker, 'query', { sql: translated, params: params || [] });
  }

  function prepare(sql) {
    return {
      get(...params) {
        const res = runQuery(sql, params);
        const row = res.rows && res.rows[0];
        return row ? coerceRow(row) : undefined;
      },
      all(...params) {
        const res = runQuery(sql, params);
        return (res.rows || []).map(coerceRow);
      },
      run(...params) {
        const res = runQuery(sql, params);
        const lastInsertRowid =
          res.id != null ? Number(res.id) : res.rows && res.rows[0] && res.rows[0].id != null ? Number(res.rows[0].id) : 0;
        return {
          lastInsertRowid,
          changes: Number(res.rowCount || 0),
        };
      },
    };
  }

  function exec(sql) {
    const parts = String(sql)
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) {
      runQuery(part, []);
    }
  }

  function transaction(fn) {
    return (...args) => {
      callWorker(worker, 'begin');
      try {
        const result = fn(...args);
        callWorker(worker, 'commit');
        return result;
      } catch (e) {
        try {
          callWorker(worker, 'rollback');
        } catch {
          /* ignore */
        }
        throw e;
      }
    };
  }

  function pragma() {
    return 0;
  }

  function close() {
    try {
      callWorker(worker, 'end');
    } catch {
      /* ignore */
    }
  }

  return {
    engine: 'postgres',
    prepare,
    exec,
    transaction,
    pragma,
    close,
  };
}

module.exports = { isPostgres, getDatabaseUrl, createPgDatabase };
