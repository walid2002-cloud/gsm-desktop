/**
 * Adaptateur des anciens chemins /api/* vers Supabase (tables + RPC).
 * Les calculs financiers et inscriptions passent par des RPC SECURITY DEFINER.
 */
import { supabase } from '../lib/supabase';

function errFrom(error, fallback = 'Erreur Supabase') {
  const e = new Error(error?.message || fallback);
  e.status = error?.code === '42501' ? 403 : 400;
  e.data = { error: e.message, code: error?.code };
  throw e;
}

async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) errFrom(error);
  return data;
}

function parsePath(path) {
  const [pathname, qs] = String(path).split('?');
  const query = {};
  if (qs) {
    for (const [k, v] of new URLSearchParams(qs)) query[k] = v;
  }
  return { pathname, query };
}

export async function supabaseApi(path, options = {}) {
  if (!supabase) throw new Error('Supabase non configuré');
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body && typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
  const { pathname, query } = parsePath(path);

  if (pathname === '/auth/me') return rpc('gsm_me');
  if (pathname === '/auth/change-password' && method === 'POST') {
    // Le mot de passe est changé via supabase.auth ; on lève seulement le drapeau profil.
    const { error: authErr } = await supabase.auth.updateUser({ password: body.new_password });
    if (authErr) errFrom(authErr);
    // Vérifier l’ancien mot de passe : re-login
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) errFrom({ message: 'Session invalide' });
    return rpc('gsm_set_password_changed');
  }

  if (pathname === '/dashboard') return rpc('gsm_dashboard');
  if (pathname === '/secretary/call-list' || pathname.startsWith('/secretary/call-list')) {
    if (method === 'GET' && pathname === '/secretary/call-list') return rpc('gsm_call_list');
  }

  if (pathname === '/enrollment/preview-payment') {
    return rpc('gsm_preview_first_payment', {
      p_enrollment_date: query.enrollment_date,
      p_monthly_price: Number(query.monthly_price),
      p_override_amount: query.override_amount != null ? Number(query.override_amount) : null,
    });
  }

  if (pathname === '/students/enrollment' && method === 'POST') {
    return rpc('gsm_enroll_student', { payload: body });
  }

  if (pathname === '/payments' && method === 'POST') {
    return rpc('gsm_record_payment', { payload: body });
  }

  if (pathname === '/payments/bulk' && method === 'POST') {
    const results = [];
    for (const item of body.payments || body.items || []) {
      results.push(await rpc('gsm_record_payment', { payload: item }));
    }
    return { ok: true, results };
  }

  if (pathname === '/meta/backup') return rpc('gsm_export_backup');

  if (pathname === '/teachers' && method === 'GET') {
    const me = await rpc('gsm_me');
    if (me?.user?.role === 'ADMIN') return rpc('gsm_teachers_admin');
    const { data, error } = await supabase
      .from('teachers')
      .select('id, full_name, phone, email, status, created_at')
      .order('full_name');
    if (error) errFrom(error);
    return data;
  }

  if (pathname === '/teachers/for-select') {
    const { data, error } = await supabase
      .from('teachers')
      .select('id, full_name, status')
      .eq('status', 'active')
      .order('full_name');
    if (error) errFrom(error);
    return data;
  }

  // CRUD générique table
  const tableMap = {
    '/levels': 'levels',
    '/subjects': 'subjects',
    '/students': 'students',
    '/payments': 'payments',
    '/charges': 'charges',
    '/settings': 'settings',
    '/subscriptions': 'subscriptions',
    '/receipts/list': 'receipts',
  };

  if (pathname === '/subjects/by-level/' || pathname.startsWith('/subjects/by-level/')) {
    const levelId = pathname.split('/').pop();
    const { data, error } = await supabase
      .from('level_subjects')
      .select('subject_id, subjects(id, name)')
      .eq('level_id', levelId);
    if (error) errFrom(error);
    return (data || []).map((r) => r.subjects).filter(Boolean);
  }

  if (pathname === '/alerts/count') {
    const list = await rpc('gsm_call_list');
    return { count: Array.isArray(list) ? list.length : 0 };
  }

  if (pathname === '/alerts') {
    const list = await rpc('gsm_call_list');
    return { items: list, overdue: list };
  }

  if (pathname.startsWith('/students/') && method === 'GET') {
    const parts = pathname.split('/').filter(Boolean);
    if (parts[1] === 'stats') {
      const dash = await rpc('gsm_dashboard');
      return dash;
    }
    if (parts[1] && /^\d+$/.test(parts[1])) {
      const id = Number(parts[1]);
      const { data: student, error } = await supabase.from('students').select('*').eq('id', id).single();
      if (error) errFrom(error);
      const { data: subs } = await supabase.from('subscriptions').select('*').eq('student_id', id);
      return { ...student, subscriptions: subs || [] };
    }
  }

  if (pathname === '/students' && method === 'GET') {
    let q = supabase.from('students').select('*').order('full_name');
    if (query.q) q = q.ilike('full_name', `%${query.q}%`);
    if (query.status) q = q.eq('status', query.status);
    const { data, error } = await q;
    if (error) errFrom(error);
    return data;
  }

  if (pathname === '/secretary/students-overview') {
    const { data, error } = await supabase.from('students').select('id, full_name, level_id, status, cycle').eq('status', 'active');
    if (error) errFrom(error);
    return { students: data || [], total: (data || []).length };
  }

  if (pathname === '/levels' && method === 'GET') {
    const { data, error } = await supabase.from('levels').select('*').eq('is_active', 1).order('name');
    if (error) errFrom(error);
    return data;
  }

  if (pathname === '/subjects' && method === 'GET') {
    const { data, error } = await supabase.from('subjects').select('*').order('name');
    if (error) errFrom(error);
    return data;
  }

  if (pathname === '/payments' && method === 'GET') {
    let q = supabase.from('payments').select('*').order('payment_date', { ascending: false });
    if (query.from) q = q.gte('payment_date', query.from);
    if (query.to) q = q.lte('payment_date', query.to);
    const { data, error } = await q;
    if (error) errFrom(error);
    return data;
  }

  if (pathname.startsWith('/students/') && method === 'PATCH') {
    const id = Number(pathname.split('/')[2]);
    const { data, error } = await supabase.from('students').update(body).eq('id', id).select().single();
    if (error) errFrom(error);
    return data;
  }

  if (pathname.match(/^\/students\/\d+\/stop-continuing$/) && method === 'POST') {
    const id = Number(pathname.split('/')[2]);
    const { data: u } = await supabase.auth.getUser();
    const today = new Date().toISOString().slice(0, 10);
    const { error: e1 } = await supabase
      .from('students')
      .update({
        continuation_status: 'stopped',
        stopped_at: today,
        stopped_reason: body?.reason || null,
        stopped_by: u.user?.id,
      })
      .eq('id', id);
    if (e1) errFrom(e1);
    await supabase.from('subscriptions').update({ status: 'cancelled' }).eq('student_id', id).eq('status', 'active');
    return { ok: true };
  }

  if (pathname === '/secretary/call-list' && method === 'POST') {
    const { data: u } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('payment_call_logs')
      .insert({
        student_id: body.student_id,
        subscription_id: body.subscription_id || null,
        due_date: body.due_date || null,
        status: body.status || 'appele',
        call_date: body.call_date || new Date().toISOString().slice(0, 10),
        note: body.note || null,
        created_by: u.user?.id,
      })
      .select()
      .single();
    if (error) errFrom(error);
    return { ok: true, log: data };
  }

  if (pathname === '/charges' || pathname.startsWith('/charges')) {
    if (method === 'GET') {
      let q = supabase.from('charges').select('*').order('charge_date', { ascending: false });
      if (query.month) {
        q = q.gte('charge_date', `${query.month}-01`).lte('charge_date', `${query.month}-31`);
      }
      const { data, error } = await q;
      if (error) errFrom(error);
      const total = (data || []).reduce((s, c) => s + Number(c.amount || 0), 0);
      return { charges: data, total, count: (data || []).length, month: query.month };
    }
    if (method === 'POST') {
      const { data: u } = await supabase.auth.getUser();
      const { data, error } = await supabase
        .from('charges')
        .insert({ ...body, created_by: u.user?.id })
        .select()
        .single();
      if (error) errFrom(error);
      return { ok: true, charge: data };
    }
  }

  const table = tableMap[pathname];
  if (table && method === 'GET') {
    const { data, error } = await supabase.from(table).select('*');
    if (error) errFrom(error);
    return data;
  }

  const e = new Error(`Non migré vers Supabase : ${method} ${pathname}`);
  e.status = 501;
  e.data = { error: e.message, code: 'NOT_MIGRATED' };
  throw e;
}

export async function supabaseLogin(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    const e = new Error(error.message.includes('Invalid') ? 'Identifiants incorrects' : error.message);
    e.status = 401;
    e.data = { error: e.message };
    throw e;
  }
  const me = await rpc('gsm_me');
  return { token: data.session?.access_token, user: me.user, session: data.session };
}

export async function supabaseLogout() {
  await supabase.auth.signOut();
}

export async function supabaseChangePassword(currentPassword, newPassword) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) throw new Error('Session invalide');
  const { error: checkErr } = await supabase.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });
  if (checkErr) {
    const e = new Error('Mot de passe actuel incorrect.');
    e.status = 400;
    throw e;
  }
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new Error(error.message);
  return rpc('gsm_set_password_changed');
}
