#!/usr/bin/env node
/**
 * Crée un élève + paiement fictifs (secrétaire), vérifie lecture admin,
 * optionnellement clôture/reopen, puis purge UNIQUEMENT ces données.
 *
 *   source .env.gsm-local-secrets
 *   node scripts/supabase/e2e-fictif-cleanup.mjs
 *   node scripts/supabase/e2e-fictif-cleanup.mjs --cleanup-only
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const anon = process.env.VITE_SUPABASE_ANON_KEY;
const secEmail = process.env.GSM_USER_SECRETAIRE_WAFAE_EMAIL || 'wafae@gmail.com';
const secPass = process.env.GSM_USER_SECRETAIRE_WAFAE_PASSWORD;
const admEmail = process.env.GSM_USER_ADMIN_ADMIN_EMAIL || 'admin@gmail.com';
const admPass = process.env.GSM_USER_ADMIN_ADMIN_PASSWORD;
if (!url || !anon || !secPass || !admPass) {
  console.error('Env Supabase + mots de passe comptes requis (fichier local secrets)');
  process.exit(2);
}

const MARKER = 'TEST_FICTIF_GSM_E2E';
const cleanupOnly = process.argv.includes('--cleanup-only');

async function clientAs(email, password) {
  const sb = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return sb;
}

async function cleanup(admin) {
  const { data: students } = await admin.from('students').select('id').ilike('full_name', `%${MARKER}%`);
  const ids = (students || []).map((s) => s.id);
  if (!ids.length) {
    console.log('cleanup: rien à supprimer');
    return;
  }
  for (const id of ids) {
    const { data: subs } = await admin.from('subscriptions').select('id').eq('student_id', id);
    const subIds = (subs || []).map((s) => s.id);
    if (subIds.length) {
      await admin.from('payments').delete().in('subscription_id', subIds);
      await admin.from('subscription_subjects').delete().in('subscription_id', subIds);
      await admin.from('subscriptions').delete().in('id', subIds);
    }
    await admin.from('payments').delete().eq('student_id', id);
    await admin.from('student_subject_history').delete().eq('student_id', id);
    await admin.from('student_status_history').delete().eq('student_id', id);
    await admin.from('students').delete().eq('id', id);
  }
  console.log('cleanup: supprimé students', ids);
}

const admin = await clientAs(admEmail, admPass);
if (cleanupOnly) {
  await cleanup(admin);
  process.exit(0);
}

await cleanup(admin); // start clean

const sec = await clientAs(secEmail, secPass);
const { data: levels } = await sec.from('levels').select('id,name').eq('is_active', 1).limit(1);
if (!levels?.length) throw new Error('Aucun niveau');
const levelId = levels[0].id;
const { data: subjects } = await sec.from('level_subjects').select('subject_id').eq('level_id', levelId);
const subjectIds = (subjects || []).map((s) => s.subject_id).slice(0, 2);
if (!subjectIds.length) throw new Error('Aucune matière sur le niveau');

const enrollPayload = {
  full_name: `Eleve ${MARKER}`,
  student_phone: '0611223344',
  level_id: levelId,
  subject_ids: subjectIds,
  total_price: 400,
  enrollment_date: new Date().toISOString().slice(0, 10),
  collect_payment: true,
  payment_method: 'especes',
};
const { data: enrolled, error: enrErr } = await sec.rpc('gsm_enroll_student', { payload: enrollPayload });
if (enrErr) throw enrErr;
console.log('enroll_ok', enrolled);

const studentId = enrolled.student_id;
const { data: asAdmin } = await admin.from('students').select('id, full_name, status').eq('id', studentId).single();
if (!asAdmin || !String(asAdmin.full_name).includes(MARKER)) throw new Error('Admin ne voit pas l’élève');
console.log('admin_sees_student', asAdmin);

const { data: pays } = await admin.from('payments').select('id, amount, student_id').eq('student_id', studentId);
console.log('admin_sees_payments', pays);

// payroll context admin
const month = new Date().toISOString().slice(0, 7);
const { data: fin, error: finErr } = await admin.rpc('gsm_admin_finance_context', { p_month: month });
if (finErr) throw finErr;
console.log('admin_finance_ok', {
  payments: (fin.payments || fin.all_payments || []).length,
  teachers: (fin.teachers || []).length,
});

// month state
const { data: st, error: stErr } = await admin.rpc('gsm_month_state', { p_month: month });
if (stErr) console.log('month_state_warn', stErr.message);
else console.log('month_state', st);

await cleanup(admin);
const { data: left } = await admin.from('students').select('id').ilike('full_name', `%${MARKER}%`);
if (left?.length) throw new Error('Cleanup incomplet');
console.log('E2E_FICTIF_OK');
