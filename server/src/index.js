const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const { engine } = require('./db/database');
const config = require('./config');
const { printListenBanner } = require('./utils/listenInfo');

const authRoutes = require('./routes/auth');
const studentsRoutes = require('./routes/students');
const subscriptionsRoutes = require('./routes/subscriptions');
const paymentsRoutes = require('./routes/payments');
const levelsRoutes = require('./routes/levels');
const subjectsRoutes = require('./routes/subjects');
const teachersRoutes = require('./routes/teachers');
const dashboardRoutes = require('./routes/dashboard');
const alertsRoutes = require('./routes/alerts');
const receiptsRoutes = require('./routes/receipts');
const usersRoutes = require('./routes/users');
const settingsRoutes = require('./routes/settings');
const activityRoutes = require('./routes/activity');
const reportsRoutes = require('./routes/reports');
const teacherPaymentsRoutes = require('./routes/teacherPayments');
const metaRoutes = require('./routes/meta');
const enrollmentRoutes = require('./routes/enrollment');
const classAnalyticsRoutes = require('./routes/classAnalytics');
const retargetingRoutes = require('./routes/retargeting');
const secretaryRoutes = require('./routes/secretary');
const importRoutes = require('./routes/import');
const pricingRoutes = require('./routes/pricing');
const pdfReportsRoutes = require('./routes/pdfReports');
const monthlyClosureRoutes = require('./routes/monthlyClosure');
const debtsRoutes = require('./routes/debts');
const searchRoutes = require('./routes/search');
const chargesRoutes = require('./routes/charges');

const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
const clientIndex = path.join(clientDist, 'index.html');
const servingClient =
  fs.existsSync(clientIndex) && (config.serveClient || process.env.NODE_ENV === 'production');

const app = express();
app.disable('x-powered-by');
if (config.remote) app.set('trust proxy', 1);
app.use(
  cors({
    origin: config.corsOrigin === true || config.corsOrigin === 'true' ? true : String(config.corsOrigin).split(',').map((s) => s.trim()).filter(Boolean),
    credentials: true,
  })
);
app.use(express.json({ limit: '10mb' }));

app.get('/api/health', (_req, res) =>
  res.json({ ok: true, name: 'gsm-api', web: config.web, engine, mode: config.appMode })
);

if (config.web && !servingClient) {
  app.get('/', (_req, res) => {
    const vitePort = Number(process.env.GSM_VITE_PORT || 5174);
    res.type('html').send(`<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>GSM</title></head>
<body style="font-family:system-ui;padding:40px;line-height:1.5">
  <h1>GSM API</h1>
  <p>L’interface web est sur le port ${vitePort}.</p>
  <p><a href="http://127.0.0.1:${vitePort}/">Ouvrir GSM</a></p>
</body></html>`);
  });
}

app.use('/api/auth', authRoutes);
app.use('/api/students', studentsRoutes);
app.use('/api/subscriptions', subscriptionsRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/levels', levelsRoutes);
app.use('/api/subjects', subjectsRoutes);
app.use('/api/teachers', teachersRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/alerts', alertsRoutes);
app.use('/api/receipts', receiptsRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/activity', activityRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/teacher-payments', teacherPaymentsRoutes);
app.use('/api/meta', metaRoutes);
app.use('/api/enrollment', enrollmentRoutes);
app.use('/api/class-analytics', classAnalyticsRoutes);
app.use('/api/retargeting', retargetingRoutes);
app.use('/api/secretary', secretaryRoutes);
app.use('/api/import', importRoutes);
app.use('/api/pricing', pricingRoutes);
app.use('/api/pdf-reports', pdfReportsRoutes);
app.use('/api/monthly-closure', monthlyClosureRoutes);
app.use('/api/debts', debtsRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/charges', chargesRoutes);

const { humanizeError } = require('./utils/humanizeError');

if (servingClient) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(clientIndex);
  });
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: humanizeError(err, 'Erreur serveur') });
});

if (require.main === module) {
  app.listen(config.port, config.bindHost, () => {
    console.log(`GSM API sur http://127.0.0.1:${config.port} (${config.bindHost})`);
    printListenBanner({
      host: config.bindHost,
      port: config.port,
      servingClient,
    });
  });
}

module.exports = app;
