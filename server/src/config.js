const port = Number(process.env.PORT || process.env.GSM_API_PORT || 6828);
const web = process.env.GSM_WEB === '1';
const appMode = process.env.APP_MODE || process.env.GSM_APP_MODE || 'local';
const remote =
  appMode === 'remote' || Boolean(process.env.DATABASE_URL || process.env.GSM_DATABASE_URL);

function jwtSecret() {
  if (process.env.GSM_JWT_SECRET) return process.env.GSM_JWT_SECRET;
  if (remote) {
    throw new Error('GSM_JWT_SECRET est requis en production / PostgreSQL.');
  }
  return 'gsm-dev-secret-change-in-production';
}

module.exports = {
  port,
  web,
  bindHost: process.env.GSM_BIND || (web || remote ? '0.0.0.0' : '127.0.0.1'),
  serveClient: process.env.GSM_SERVE_CLIENT === '1',
  jwtSecret: jwtSecret(),
  tokenExpiresIn: process.env.GSM_TOKEN_EXPIRES_IN || '7d',
  appMode,
  remote,
  corsOrigin: process.env.CORS_ORIGIN || true,
  apiUrl: process.env.API_URL || process.env.GSM_API_URL || `http://127.0.0.1:${port}`,
};
