const { parentPort, workerData } = require('worker_threads');
const { Pool } = require('pg');

const connectionString = workerData.connectionString;
const ssl =
  /localhost|127\.0\.0\.1/i.test(connectionString) || connectionString.includes('sslmode=disable')
    ? false
    : { rejectUnauthorized: false };

const pool = new Pool({
  connectionString,
  ssl,
  max: 8,
  idleTimeoutMillis: 30000,
});

let txClient = null;

async function query(sql, params) {
  const client = txClient || pool;
  return client.query(sql, params || []);
}

async function handle(msg) {
  const { cmd } = msg;
  if (cmd === 'query') {
    const res = await query(msg.sql, msg.params);
    return {
      rows: res.rows,
      rowCount: res.rowCount,
      id: res.rows && res.rows[0] && res.rows[0].id != null ? res.rows[0].id : undefined,
    };
  }
  if (cmd === 'begin') {
    if (txClient) await txClient.query('ROLLBACK');
    txClient = await pool.connect();
    await txClient.query('BEGIN');
    return { ok: true };
  }
  if (cmd === 'commit') {
    if (!txClient) return { ok: true };
    await txClient.query('COMMIT');
    txClient.release();
    txClient = null;
    return { ok: true };
  }
  if (cmd === 'rollback') {
    if (!txClient) return { ok: true };
    try {
      await txClient.query('ROLLBACK');
    } finally {
      txClient.release();
      txClient = null;
    }
    return { ok: true };
  }
  if (cmd === 'end') {
    if (txClient) {
      try {
        await txClient.query('ROLLBACK');
      } catch {
        /* ignore */
      }
      txClient.release();
      txClient = null;
    }
    await pool.end();
    return { ok: true };
  }
  throw new Error(`Commande PG inconnue : ${cmd}`);
}

parentPort.on('message', async (msg) => {
  const port = msg.port;
  try {
    const result = await handle(msg);
    port.postMessage({ ok: true, result });
  } catch (e) {
    port.postMessage({
      ok: false,
      error: e.message || String(e),
      code: e.code,
    });
  } finally {
    const lock = new Int32Array(msg.sab);
    Atomics.store(lock, 0, 1);
    Atomics.notify(lock, 0);
  }
});
