/**
 * Reverse-proxy /api vers l’API Node persistante (Render, etc.).
 * Variable serveur uniquement : GSM_API_URL ou API_URL — jamais VITE_*.
 * Sans URL : 503 JSON. Ne journalise ni corps ni secrets.
 */
const API_MISSING =
  'Le serveur GSM n’est pas connecté à ce site. Utilisez l’application locale (npm run web) tant que l’API n’est pas hébergée.';

function upstreamBase() {
  return String(process.env.GSM_API_URL || process.env.API_URL || '')
    .trim()
    .replace(/\/$/, '');
}

function gsmApiPath(req) {
  try {
    const u = new URL(req.url, 'http://gsm.local');
    const fromQuery = u.searchParams.get('gsmApiPath');
    if (fromQuery && fromQuery.startsWith('/api')) {
      u.searchParams.delete('gsmApiPath');
      const rest = u.searchParams.toString();
      return rest ? `${fromQuery}?${rest}` : fromQuery;
    }
  } catch {
    /* ignore */
  }
  const url = String(req.url || '');
  if (url.startsWith('/api/') && !url.startsWith('/api/proxy')) return url;
  const invoke = String(req.headers['x-invoke-path'] || '');
  if (invoke.startsWith('/api/') && !invoke.startsWith('/api/proxy')) return invoke;
  return url.startsWith('/') ? url : `/${url}`;
}

async function readBody(req) {
  if (req.body == null) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  return Buffer.from(JSON.stringify(req.body));
}

function hopByHop() {
  return new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailers',
    'transfer-encoding',
    'upgrade',
    'host',
    'content-length',
  ]);
}

module.exports = async function handler(req, res) {
  const upstream = upstreamBase();
  if (!upstream) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: API_MISSING, code: 'API_NOT_CONFIGURED' }));
    return;
  }

  const pathAndQuery = gsmApiPath(req);
  const target = `${upstream}${pathAndQuery}`;
  const skip = hopByHop();
  const headers = {};
  for (const [key, value] of Object.entries(req.headers || {})) {
    if (value && !skip.has(String(key).toLowerCase())) headers[key] = value;
  }

  try {
    const method = String(req.method || 'GET').toUpperCase();
    const init = { method, headers };
    if (method !== 'GET' && method !== 'HEAD') {
      init.body = await readBody(req);
    }
    const proxied = await fetch(target, init);
    const buf = Buffer.from(await proxied.arrayBuffer());
    res.statusCode = proxied.status;
    proxied.headers.forEach((value, key) => {
      if (!skip.has(key.toLowerCase())) res.setHeader(key, value);
    });
    res.end(buf);
  } catch {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: 'Impossible de joindre le serveur GSM. Vérifiez que l’API hébergée est démarrée.',
        code: 'API_UNREACHABLE',
      })
    );
  }
};
