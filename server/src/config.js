const port = Number(process.env.GSM_API_PORT || 6828);
const web = process.env.GSM_WEB === '1';

module.exports = {
  port,
  web,
  bindHost: process.env.GSM_BIND || (web ? '0.0.0.0' : '127.0.0.1'),
  serveClient: process.env.GSM_SERVE_CLIENT === '1',
  jwtSecret: process.env.GSM_JWT_SECRET || 'gsm-dev-secret-change-in-production',
  tokenExpiresIn: '7d',
  appMode: process.env.APP_MODE || process.env.GSM_APP_MODE || 'local',
  apiUrl: process.env.API_URL || process.env.GSM_API_URL || `http://127.0.0.1:${port}`,
};
