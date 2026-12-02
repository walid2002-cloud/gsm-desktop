/**
 * Point d’entrée /api sur Vercel.
 * Sans GSM_API_URL / API_URL : 503 JSON (le front Vercel n’embarque pas Express).
 * Avec une URL d’API persistante : reverse-proxy same-origin, sans mot de passe ni corps dans les logs.
 */
const API_MISSING =
  'Le serveur GSM n’est pas connecté à ce site. Utilisez l’application locale (npm run web) tant que l’API n’est pas hébergée.';

function upstreamBase() {
  return String(process.env.GSM_API_URL || process.env.API_URL || '')
    .trim()
    .replace(/\/$/, '');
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

  const pathAndQuery = req.url && req.url.startsWith('/') ? req.url : `/${req.url || ''}`;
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
