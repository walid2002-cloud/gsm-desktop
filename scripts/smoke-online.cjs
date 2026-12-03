/**
 * Test de bout en bout contre une instance GSM (locale ou publiée).
 *
 *   GSM_BASE_URL=https://… GSM_SMOKE_USERS='{"admin":["email","mdp"],"admin2":[…],"secretary":[…]}' \
 *     node scripts/smoke-online.cjs [create|verify|cleanup|all]
 *
 * Les identifiants viennent uniquement de l’environnement. Rien n’est écrit sur disque.
 * - create  : la secrétaire crée un élève de test + un paiement
 * - verify  : un admin (autre session) retrouve l’élève et le paiement ; contrôle des droits
 * - cleanup : vérifie que l’API refuse la suppression définitive (purge : scripts/purge-smoke-student.cjs)
 * - all     : create + verify + pages + cleanup
 */
const BASE = String(process.env.GSM_BASE_URL || '').replace(/\/$/, '');
const TEST_NAME = process.env.GSM_SMOKE_STUDENT || 'ZZ Test En Ligne GSM';
const FORBIDDEN_KEYS = [
  'teacher_percentage',
  'teacher_amount',
  'school_amount',
  'percentage_override',
  'default_percentage',
  'fixed_amount_per_student',
  'remuneration_mode',
  'remuneration_type',
  'remuneration_label',
  'estimatedTeacherShareMonth',
];

let failures = 0;
function ok(label, cond, detail) {
  if (cond) console.log(`  OK   ${label}`);
  else {
    failures += 1;
    console.log(`  ÉCHEC ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function call(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const started = Date.now();
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: res.status, data, ms: Date.now() - started, text };
}

function findForbidden(value, path = '$', hits = []) {
  if (Array.isArray(value)) value.forEach((v, i) => findForbidden(v, `${path}[${i}]`, hits));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.includes(k) && v != null) hits.push(`${path}.${k}`);
      findForbidden(v, `${path}.${k}`, hits);
    }
  }
  return hits;
}

function users() {
  const raw = process.env.GSM_SMOKE_USERS;
  if (!raw) throw new Error('GSM_SMOKE_USERS requis (JSON).');
  return JSON.parse(raw);
}

async function login(pair, expectedRole, label) {
  const [username, password] = pair;
  const r = await call('POST', '/api/auth/login', { body: { username, password } });
  ok(`connexion ${label} (${r.ms} ms)`, r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  if (r.status !== 200) return null;
  ok(`rôle ${label} = ${expectedRole}`, r.data.user?.role === expectedRole, r.data.user?.role);
  if (r.data.user?.must_change_password) {
    console.log(`  NOTE ${label} doit changer son mot de passe : les écrans métier renverront 403 tant que ce n’est pas fait.`);
  }
  return r.data.token;
}

async function pickLevelAndSubjects(token) {
  const levels = await call('GET', '/api/levels', { token });
  const list = levels.data.levels || levels.data || [];
  for (const lvl of list) {
    const subs = await call('GET', `/api/subjects/by-level/${lvl.id}`, { token });
    const s = subs.data.subjects || subs.data || [];
    if (Array.isArray(s) && s.length) return { level: lvl, subjectIds: [s[0].id] };
  }
  return null;
}

async function findTestStudent(token) {
  const r = await call('GET', `/api/students?q=${encodeURIComponent(TEST_NAME)}`, { token });
  const rows = r.data.students || r.data || [];
  return Array.isArray(rows) ? rows.find((s) => s.full_name === TEST_NAME) : null;
}

async function stepCreate(u) {
  console.log('\n[1] Secrétaire : création élève + paiement');
  const sec = await login(u.secretary, 'SECRETAIRE', 'secrétaire');
  if (!sec) return;
  const existing = await findTestStudent(sec);
  if (existing) {
    console.log('  NOTE élève de test déjà présent (id', existing.id, ') — création ignorée.');
    return;
  }
  const pick = await pickLevelAndSubjects(sec);
  ok('niveau + matière disponibles', Boolean(pick));
  if (!pick) return;
  const today = new Date().toISOString().slice(0, 10);
  const enroll = await call('POST', '/api/students/enrollment', {
    token: sec,
    body: {
      full_name: TEST_NAME,
      level_id: pick.level.id,
      subject_ids: pick.subjectIds,
      total_price: 300,
      enrollment_date: today,
      start_date: today,
    },
  });
  ok(`inscription élève (${enroll.ms} ms)`, enroll.status === 201, `${enroll.status} ${JSON.stringify(enroll.data).slice(0, 200)}`);
  ok('réponse inscription sans part prof', findForbidden(enroll.data).length === 0, findForbidden(enroll.data).join(', '));
  const studentId = enroll.data.student?.id || enroll.data.student_id || enroll.data.id;
  const subs = await call('GET', `/api/subscriptions?student_id=${studentId}`, { token: sec });
  const subList = subs.data.subscriptions || subs.data || [];
  const sub = Array.isArray(subList) ? subList.find((s) => Number(s.student_id) === Number(studentId)) || subList[0] : null;
  ok('abonnement retrouvé', Boolean(sub), JSON.stringify(subs.data).slice(0, 160));
  if (!sub) return;
  const pay = await call('POST', '/api/payments', {
    token: sec,
    body: { subscription_id: sub.id, amount: 100, payment_date: today, payment_method: 'especes' },
  });
  ok(`paiement 100 DH (${pay.ms} ms)`, pay.status === 201, `${pay.status} ${JSON.stringify(pay.data).slice(0, 200)}`);
}

async function stepVerify(u) {
  console.log('\n[2] Autre session : un administrateur retrouve les données');
  const adm = await login(u.admin2 || u.admin, 'ADMIN', 'administrateur (2e appareil)');
  if (!adm) return;
  const st = await findTestStudent(adm);
  ok('élève visible par l’administrateur', Boolean(st));
  if (st) {
    const pays = await call('GET', `/api/payments?student_id=${st.id}`, { token: adm });
    const list = pays.data.payments || pays.data || [];
    const mine = Array.isArray(list) ? list.filter((p) => Number(p.student_id) === Number(st.id)) : [];
    ok('paiement visible par l’administrateur', mine.some((p) => Number(p.amount) === 100), JSON.stringify(pays.data).slice(0, 160));
  }

  console.log('\n[3] Droits côté serveur (appels directs à l’API)');
  const sec = await login(u.secretary, 'SECRETAIRE', 'secrétaire');
  if (sec) {
    for (const p of [
      '/api/teachers',
      '/api/teachers/catalog',
      '/api/teacher-payments/summary',
      '/api/teacher-payments/monthly',
      '/api/students/overview',
      '/api/dashboard/student-evolution',
      '/api/receipts/list',
      '/api/users',
      '/api/meta/backup',
    ]) {
      const r = await call('GET', p, { token: sec });
      ok(`secrétaire refusée sur ${p}`, r.status === 403 || r.status === 401, String(r.status));
    }
    for (const p of ['/api/dashboard', '/api/teachers/for-select', '/api/secretary/students-overview', '/api/secretary/call-list', '/api/alerts', '/api/debts?scope=past']) {
      const r = await call('GET', p, { token: sec });
      ok(`secrétaire ${p} = 200`, r.status === 200, String(r.status));
      const hits = findForbidden(r.data);
      ok(`aucune part/pourcentage prof dans ${p}`, hits.length === 0, hits.slice(0, 5).join(', '));
    }
    if (st) {
      for (const p of [`/api/students/${st.id}`, `/api/students/${st.id}/detail-full`]) {
        const r = await call('GET', p, { token: sec });
        const hits = findForbidden(r.data);
        ok(`fiche élève ${p} sans part prof`, r.status === 200 && hits.length === 0, `${r.status} ${hits.slice(0, 5).join(', ')}`);
      }
    }
  }
  const adm1 = await login(u.admin, 'ADMIN', 'administrateur 1');
  if (adm1) {
    const r = await call('GET', '/api/teachers', { token: adm1 });
    ok('administrateur 1 voit les professeurs', r.status === 200);
  }
  if (u.admin2) {
    const r = await call('GET', '/api/teachers', { token: adm });
    ok('administrateur 2 voit les professeurs (mêmes droits)', r.status === 200);
  }
}

async function stepPages(u) {
  console.log('\n[4] Écrans principaux (pas d’erreur serveur)');
  const adm = await login(u.admin, 'ADMIN', 'administrateur');
  if (!adm) return;
  const month = new Date().toISOString().slice(0, 7);
  const levels = await call('GET', '/api/levels', { token: adm });
  const lvl = (levels.data.levels || levels.data || [])[0];
  const teachers = await call('GET', '/api/teachers', { token: adm });
  const t = (teachers.data.teachers || teachers.data || [])[0];
  const paths = [
    '/api/dashboard',
    '/api/dashboard/student-evolution',
    '/api/dashboard/by-level',
    '/api/dashboard/late-students',
    '/api/students/overview',
    '/api/students/stats',
    '/api/alerts/summary',
    '/api/secretary/call-list',
    '/api/secretary/payments-overview',
    '/api/debts?scope=past',
    `/api/monthly-closure/${month}/live`,
    '/api/teacher-payments/summary',
    `/api/teacher-payments/monthly?month=${month}`,
    '/api/class-analytics/levels-overview',
    '/api/charges',
    '/api/reports/late',
    '/api/search?q=a',
    '/api/settings',
  ];
  if (lvl) paths.push(`/api/pdf-reports/class?level_id=${lvl.id}&month=${month}`);
  if (t) paths.push(`/api/pdf-reports/teacher?teacher_id=${t.id}&month=${month}`, `/api/teachers/${t.id}/detail`);
  for (const p of paths) {
    const r = await call('GET', p, { token: adm });
    ok(`${p} (${r.ms} ms)`, r.status === 200, `${r.status} ${(r.data.error || r.text || '').toString().slice(0, 160)}`);
  }
}

async function stepCleanup(u) {
  console.log('\n[5] Nettoyage de l’élève de test');
  const adm = await login(u.admin, 'ADMIN', 'administrateur');
  if (!adm) return;
  const st = await findTestStudent(adm);
  if (!st) {
    console.log('  NOTE aucun élève de test à supprimer.');
    return;
  }
  const r = await call('DELETE', `/api/students/${st.id}`, { token: adm });
  ok('suppression définitive refusée par l’API (archivage seulement)', r.status >= 400, `${r.status}`);
  console.log(
    '  NOTE retirer l’élève de test et son paiement avec :\n' +
      '       DATABASE_URL=… node scripts/purge-smoke-student.cjs --confirm'
  );
}

async function main() {
  if (!BASE) throw new Error('GSM_BASE_URL requis.');
  const mode = process.argv[2] || 'all';
  const u = users();
  const health = await call('GET', '/api/health');
  console.log('Instance :', BASE, '→', health.status, JSON.stringify(health.data));
  if (mode === 'create' || mode === 'all') await stepCreate(u);
  if (mode === 'verify' || mode === 'all') await stepVerify(u);
  if (mode === 'pages' || mode === 'all') await stepPages(u);
  if (mode === 'cleanup' || mode === 'all') await stepCleanup(u);
  console.log(failures ? `\n${failures} échec(s).` : '\nTous les contrôles sont passés.');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
