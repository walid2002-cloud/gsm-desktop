#!/usr/bin/env node
/**
 * Vérifie que la secrétaire ne lit pas les colonnes financières profs
 * ni n'exécute les RPC admin.
 *
 *   SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… \
 *   GSM_SECRETAIRE_EMAIL=… GSM_SECRETAIRE_PASSWORD=… \
 *   node scripts/supabase/rls-secretary-deny.mjs
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const anon = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const email = process.env.GSM_SECRETAIRE_EMAIL || 'wafae@gmail.com';
const password = process.env.GSM_SECRETAIRE_PASSWORD;
if (!url || !anon || !password) {
  console.error('SUPABASE_URL, VITE_SUPABASE_ANON_KEY, GSM_SECRETAIRE_PASSWORD requis');
  process.exit(2);
}

const sb = createClient(url, anon);
const { error: loginErr } = await sb.auth.signInWithPassword({ email, password });
if (loginErr) throw loginErr;

const fails = [];
const ok = [];

async function expectDeny(label, fn) {
  try {
    const res = await fn();
    const err = res?.error;
    const data = res?.data;
    if (err || data == null || (Array.isArray(data) && data.length === 0 && res?.status === 401)) {
      // PostgREST often returns error on revoked columns
      if (err) {
        ok.push(`${label}: denied (${err.code || err.message})`);
        return;
      }
    }
    // If select returns rows WITH financial fields, fail
    if (Array.isArray(data) && data.length) {
      const row = data[0];
      const badKeys = Object.keys(row).filter((k) =>
        /percentage|remuneration|fixed_amount|teacher_amount|school_amount|salary/i.test(k)
      );
      if (badKeys.length) {
        fails.push(`${label}: leaked fields ${badKeys.join(',')}`);
        return;
      }
    }
    // RPC that should 403
    if (res && !err && data && !Array.isArray(data)) {
      fails.push(`${label}: unexpected success`);
      return;
    }
    ok.push(`${label}: ok/empty`);
  } catch (e) {
    ok.push(`${label}: denied (${e.message})`);
  }
}

await expectDeny('teachers financial select', async () =>
  sb.from('teachers').select('id, full_name, default_percentage, remuneration_mode')
);
await expectDeny('teacher_subjects financial select', async () =>
  sb.from('teacher_subjects').select('id, teacher_id, percentage_override, fixed_amount_per_student')
);
await expectDeny('gsm_admin_finance_context', async () =>
  sb.rpc('gsm_admin_finance_context', { p_month: null })
);
await expectDeny('gsm_teachers_admin', async () => sb.rpc('gsm_teachers_admin'));
await expectDeny('gsm_month_close', async () => sb.rpc('gsm_month_close', { p_month: '2099-01' }));

// Allowed: directory without financial cols
const { data: dir, error: dirErr } = await sb.from('teachers_directory').select('*').limit(3);
if (dirErr) fails.push(`teachers_directory should work: ${dirErr.message}`);
else ok.push(`teachers_directory: ${dir?.length || 0} rows`);

console.log(JSON.stringify({ ok, fails }, null, 2));
if (fails.length) process.exit(1);
console.log('RLS_SECRETARY_DENY_OK');
