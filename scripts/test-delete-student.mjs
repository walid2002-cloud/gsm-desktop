// Suppression d'un élève (bouton « Supprimer ») sur la base de production, avec des élèves de test.
// Lancer : node --import ./scripts/lib/resolve-ext.mjs scripts/test-delete-student.mjs
// Vérifie qu'aucune ligne restante ne pointe vers l'élève supprimé et que les données réelles ne changent pas.
import fs from 'node:fs';

const env = Object.fromEntries(
  fs
    .readFileSync(new URL('../.env.gsm-local-secrets', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1)];
    })
);
process.env.VITE_SUPABASE_URL = env.VITE_SUPABASE_URL || env.SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = env.VITE_SUPABASE_ANON_KEY;

const { supabase } = await import('../client/src/lib/supabase.js');
const { supabaseApi, clearApiCache } = await import('../client/src/api/supabaseApi.js');

const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const prefix = `TEST DELETE ${stamp}`;
const created = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function signIn(email, password) {
  await supabase.auth.signOut();
  clearApiCache();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`connexion : ${error.message}`);
}

async function api(path, options) {
  clearApiCache();
  return supabaseApi(path, options);
}

async function all(table, columns) {
  const { data, error } = await supabase.from(table).select(columns).order('id').range(0, 9999);
  if (error) throw new Error(`${table}: ${error.message}`);
  return data || [];
}

async function snapshotReal() {
  const ids = new Set(created.map(Number));
  const [students, payments, receipts, subscriptions] = await Promise.all([
    all('students', 'id, full_name, status, level_id'),
    all('payments', 'id, student_id, amount'),
    all('receipts', 'id, payment_id, receipt_number'),
    all('subscriptions', 'id, student_id, total_price, paid_amount, payment_status'),
  ]);
  const testPays = new Set(payments.filter((p) => ids.has(Number(p.student_id))).map((p) => Number(p.id)));
  return JSON.stringify({
    students: students.filter((s) => !ids.has(Number(s.id))),
    payments: payments.filter((p) => !testPays.has(Number(p.id))),
    receipts: receipts.filter((r) => !testPays.has(Number(r.payment_id))),
    subscriptions: subscriptions.filter((s) => !ids.has(Number(s.student_id))),
  });
}

async function leftovers(studentId, subscriptionId, paymentId) {
  const counts = {};
  const checks = [
    ['students', 'id', studentId],
    ['subscriptions', 'student_id', studentId],
    ['payments', 'student_id', studentId],
    ['receipts', 'payment_id', paymentId],
    ['subscription_subjects', 'subscription_id', subscriptionId],
    ['scheduled_subject_changes', 'subscription_id', subscriptionId],
    ['student_subject_history', 'student_id', studentId],
    ['registration_fees', 'student_id', studentId],
  ];
  for (const [table, column, value] of checks) {
    const { count, error } = await supabase.from(table).select('id', { count: 'exact', head: true }).eq(column, value);
    if (error) throw new Error(`${table}: ${error.message}`);
    if (count) counts[table] = count;
  }
  return counts;
}

async function enrollPaidPack(label) {
  const res = await api('/students/enrollment', {
    method: 'POST',
    body: {
      full_name: `${prefix} ${label}`,
      level_id: 6,
      enrollment_date: '2026-12-01',
      start_date: '2026-12-01',
      subject_ids: [255, 256],
      total_price: 400,
    },
  });
  created.push(Number(res.student_id));
  assert(res.payment_id && res.receipt_number, `${label} : pas de paiement/reçu`);
  const { data: sub } = await supabase.from('subscriptions').select('id').eq('student_id', res.student_id).single();
  return { studentId: Number(res.student_id), subscriptionId: Number(sub.id), paymentId: Number(res.payment_id), receipt: res.receipt_number };
}

const report = [];
await signIn(env.GSM_USER_ADMIN_ADMIN_EMAIL, env.GSM_USER_ADMIN_ADMIN_PASSWORD);
const before = await snapshotReal();

try {
  for (const [role, email, password] of [
    ['ADMIN', env.GSM_USER_ADMIN_ADMIN_EMAIL, env.GSM_USER_ADMIN_ADMIN_PASSWORD],
    ['SECRETAIRE', env.GSM_USER_SECRETAIRE_WAFAE_EMAIL, env.GSM_USER_SECRETAIRE_WAFAE_PASSWORD],
  ]) {
    await signIn(email, password);
    const me = await api('/auth/me');
    assert(me?.user?.role === role, `rôle ${me?.user?.role}`);
    const t = await enrollPaidPack(role.toLowerCase());
    const res = await api(`/students/${t.studentId}`, { method: 'DELETE' });
    assert(res?.ok, `${role} : suppression refusée`);
    await signIn(env.GSM_USER_ADMIN_ADMIN_EMAIL, env.GSM_USER_ADMIN_ADMIN_PASSWORD);
    const left = await leftovers(t.studentId, t.subscriptionId, t.paymentId);
    assert(!Object.keys(left).length, `${role} : restes ${JSON.stringify(left)}${res.archived ? ' (archivé au lieu de supprimé)' : ''}`);
    report.push(`${role} : élève payé (reçu ${t.receipt}) supprimé avec inscription, matières, paiement et reçu, sans reste`);
  }
  const after = await snapshotReal();
  assert(after === before, 'des données réelles ont changé');
  report.push('données réelles identiques avant et après');
  console.log(report.join('\n'));
} finally {
  await signIn(env.GSM_USER_ADMIN_ADMIN_EMAIL, env.GSM_USER_ADMIN_ADMIN_PASSWORD);
  for (const id of created) {
    const { data: pays } = await supabase.from('payments').select('id').eq('student_id', id);
    const payIds = (pays || []).map((row) => row.id);
    if (payIds.length) await supabase.from('receipts').delete().in('payment_id', payIds);
    await supabase.from('payments').delete().eq('student_id', id);
    const { data: subs } = await supabase.from('subscriptions').select('id').eq('student_id', id);
    for (const sub of subs || []) {
      await supabase.from('subscription_subjects').delete().eq('subscription_id', sub.id);
      await supabase.from('scheduled_subject_changes').delete().eq('subscription_id', sub.id);
      await supabase.from('payment_call_logs').delete().eq('subscription_id', sub.id);
    }
    await supabase.from('registration_fees').delete().eq('student_id', id);
    await supabase.from('student_subject_history').delete().eq('student_id', id);
    await supabase.from('subscriptions').delete().eq('student_id', id);
    await supabase.from('students').delete().eq('id', id);
  }
  const { data: left } = await supabase.from('students').select('id').like('full_name', `${prefix}%`);
  console.log(left?.length ? `nettoyage incomplet ${left.map((row) => row.id)}` : 'nettoyage ok');
}
