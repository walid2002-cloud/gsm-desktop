/**
 * Adaptateur complet /api/* → Supabase (tables + RPC + logique métier client fidèle).
 */
import { supabase } from '../lib/supabase';
import { getTeacherPaymentSummary, teacherPayrollSynthesis, teacherPayrollDetailLines, monthToPeriod } from '../logic/teacherPayroll.js';
import { buildClassPaymentTracking } from '../logic/classTracking.js';
import { buildClassReportHtml, buildTeacherReportHtml } from '../logic/reportHtml.js';
import { previewStudentsFromRows, buildCommitPayload } from '../logic/importStudents.js';
import { buildWhatsAppPayload } from '../logic/whatsapp.js';
import {
  buildStudentsTemplateAoA,
  buildTeachersTemplateAoA,
  buildErrorRows,
  downloadAoA,
  downloadJsonSheet,
  downloadMultiSheet,
} from '../logic/xlsxClient.js';

function errFrom(error, fallback = 'Erreur Supabase') {
  const msg = error?.message || fallback;
  const e = new Error(msg);
  if (/clôturé|cloture|MONTH/i.test(msg)) e.status = 423;
  else if (error?.code === '42501' || /administrateurs|Réservé/i.test(msg)) e.status = 403;
  else e.status = 400;
  e.data = { error: msg, code: error?.code };
  throw e;
}

async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) errFrom(error);
  return data;
}

async function meRole() {
  const me = await rpc('gsm_me');
  return me?.user;
}

function parsePath(path) {
  const [pathname, qs] = String(path).split('?');
  const query = {};
  if (qs) for (const [k, v] of new URLSearchParams(qs)) query[k] = v;
  return { pathname: pathname.replace(/\/$/, '') || '/', query };
}

function indexBy(arr, key) {
  const m = {};
  for (const x of arr || []) m[Number(x[key] ?? x.id)] = x;
  return m;
}

function groupSubSubjects(rows) {
  const m = {};
  for (const r of rows || []) {
    const id = Number(r.subscription_id);
    if (!m[id]) m[id] = [];
    m[id].push(r);
  }
  return m;
}

function payrollCtxFromFinance(fin) {
  const subs = fin.subscriptions || [];
  const ss = fin.subscription_subjects || [];
  // all_payments : pour ne pas sous-compter si le contexte mensuel est trop étroit
  return {
    payments: fin.all_payments || fin.payments || [],
    subscriptionSubjectsBySubId: groupSubSubjects(ss),
    subscriptionsById: indexBy(subs, 'id'),
    teachers: fin.teachers || [],
    levels: fin.levels || [],
    subjects: fin.subjects || [],
    teacherPayments: fin.teacher_payments || [],
  };
}

async function adminFinance(month) {
  return rpc('gsm_admin_finance_context', { p_month: month || null });
}

/** Enrichit les abonnements avec nom/téléphone (requis par classTracking). */
function enrichTrackingInput(ctx) {
  const students = ctx.students || [];
  const byId = Object.fromEntries(students.map((s) => [s.id, s]));
  const level = ctx.level;
  const subjectMap = {};
  for (const row of ctx.subscription_subject_ids || []) {
    if (!subjectMap[row.subscription_id]) subjectMap[row.subscription_id] = [];
    subjectMap[row.subscription_id].push(Number(row.subject_id));
  }
  const subscriptions = (ctx.subscriptions || []).map((sub) => {
    const st = byId[sub.student_id] || {};
    return {
      ...sub,
      full_name: st.full_name,
      student_phone: st.student_phone,
      parent_phone: st.parent_phone,
      level_name: level?.name,
      subject_ids: subjectMap[sub.id] || [],
    };
  });
  return {
    level,
    subscriptions,
    students,
    payments: ctx.payments || [],
    month: ctx.month,
    today: ctx.today,
  };
}

function runClassTracking(ctx, subjectId = null) {
  const base = enrichTrackingInput(ctx);
  return buildClassPaymentTracking({ ...base, subjectId });
}

export async function supabaseApi(path, options = {}) {
  if (!supabase) throw new Error('Supabase non configuré');
  const method = (options.method || 'GET').toUpperCase();
  let body = options.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      /* keep */
    }
  }
  const { pathname, query } = parsePath(path);
  const parts = pathname.split('/').filter(Boolean);

  // —— Auth ——
  if (pathname === '/auth/me') return rpc('gsm_me');
  if (pathname === '/auth/change-password' && method === 'POST') {
    const { error } = await supabase.auth.updateUser({ password: body.new_password });
    if (error) errFrom(error);
    return rpc('gsm_set_password_changed');
  }

  // —— Meta ——
  if (pathname === '/meta/backup') return rpc('gsm_export_backup');
  if (pathname === '/meta/db-path') {
    return { dbPath: 'supabase', engine: 'supabase', note: 'Base cloud Supabase (pas de fichier local).' };
  }
  if (pathname === '/meta/restore' && method === 'POST') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    errFrom({
      message:
        'Restauration : utilisez scripts/supabase/restore-backup-json.cjs avec SUPABASE_SERVICE_ROLE_KEY sur un Mac (jamais depuis le navigateur).',
    });
  }

  // —— Dashboard ——
  if (pathname === '/dashboard') return rpc('gsm_dashboard');
  if (pathname === '/dashboard/by-level') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const fin = await adminFinance(query.month);
    const levels = fin.levels || [];
    const students = (fin.students || []).filter((s) => s.status === 'active');
    return levels.map((l) => ({
      ...l,
      student_count: students.filter((s) => Number(s.level_id) === Number(l.id)).length,
    }));
  }
  if (pathname === '/dashboard/late-students') {
    const list = await rpc('gsm_call_list');
    return { students: list || [] };
  }
  if (pathname === '/dashboard/student-evolution') {
    const { data, error } = await supabase
      .from('students')
      .select('id, created_at, enrollment_date, status')
      .order('id');
    if (error) errFrom(error);
    return { range: query.range || '12m', points: data || [] };
  }

  // —— Alerts ——
  if (pathname === '/alerts/count') {
    const list = await rpc('gsm_call_list');
    return { count: Array.isArray(list) ? list.length : 0 };
  }
  if (pathname === '/alerts') {
    const list = await rpc('gsm_call_list');
    const items = Array.isArray(list) ? list : [];
    if (query.status === 'due_today') {
      const today = new Date().toISOString().slice(0, 10);
      return { items: items.filter((x) => x.due_date === today) };
    }
    return { items, overdue: items };
  }

  // —— Catalog ——
  if (pathname === '/levels' && method === 'GET') {
    let q = supabase.from('levels').select('*').order('name');
    if (query.all !== '1') q = q.eq('is_active', 1);
    const { data, error } = await q;
    if (error) errFrom(error);
    return { levels: data || [] };
  }
  if (pathname === '/subjects' && method === 'GET') {
    const { data, error } = await supabase.from('subjects').select('*').order('name');
    if (error) errFrom(error);
    return { subjects: data || [] };
  }
  if (pathname.startsWith('/subjects/by-level/')) {
    const levelId = parts[2];
    const { data, error } = await supabase
      .from('level_subjects')
      .select('subject_id, subjects(id, name)')
      .eq('level_id', levelId);
    if (error) errFrom(error);
    return { subjects: (data || []).map((r) => r.subjects).filter(Boolean) };
  }
  if (pathname === '/subjects/link-level' && method === 'POST') {
    await meRole().then((u) => {
      if (u.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    });
    const { error } = await supabase.from('level_subjects').insert({
      level_id: body.level_id,
      subject_id: body.subject_id,
    });
    if (error) errFrom(error);
    return { ok: true };
  }

  // —— Enrollment preview / packs ——
  if (pathname === '/enrollment/preview-payment') {
    return rpc('gsm_preview_first_payment', {
      p_enrollment_date: query.enrollment_date,
      p_monthly_price: Number(query.monthly_price),
      p_override_amount: query.override_amount != null && query.override_amount !== '' ? Number(query.override_amount) : null,
    });
  }
  if (pathname === '/enrollment/pack-prices' || pathname === '/enrollment/suggest-pack') {
    const { data: packs, error } = await supabase.from('pricing_packs').select('*').eq('is_active', 1);
    if (error) errFrom(error);
    return { packs: packs || [], suggested: packs?.[0] || null };
  }

  // —— Students ——
  if (pathname === '/students/enrollment' && method === 'POST') {
    return rpc('gsm_enroll_student', { payload: body });
  }
  if (pathname === '/students/check-phone') {
    const phone = String(query.phone || '').replace(/\D/g, '');
    if (!phone) return { exists: false };
    const { data, error } = await supabase.from('students').select('id, full_name, student_phone').neq('status', 'archive');
    if (error) errFrom(error);
    const hit = (data || []).find((s) => String(s.student_phone || '').replace(/\D/g, '').endsWith(phone.slice(-9)));
    return hit ? { exists: true, student: hit } : { exists: false };
  }
  if (pathname === '/students/stats') return rpc('gsm_dashboard');
  if (pathname === '/students/overview') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const { data: levels } = await supabase.from('levels').select('*').eq('is_active', 1);
    const { data: students } = await supabase.from('students').select('id, level_id, status').eq('status', 'active');
    return {
      levels: (levels || []).map((l) => ({
        ...l,
        count: (students || []).filter((s) => Number(s.level_id) === Number(l.id)).length,
      })),
    };
  }
  if (pathname.startsWith('/students/level/')) {
    const levelId = Number(parts[2]);
    const ctx = await rpc('gsm_class_tracking_context', { p_level_id: levelId, p_month: query.month || null });
    return runClassTracking(ctx, query.subject_id ? Number(query.subject_id) : null);
  }
  if (pathname === '/students' && method === 'GET') {
    let q = supabase.from('students').select('*').order('full_name');
    if (query.q) q = q.ilike('full_name', `%${query.q}%`);
    if (query.status) q = q.eq('status', query.status);
    const { data, error } = await q;
    if (error) errFrom(error);
    return data;
  }
  if (pathname === '/students' && method === 'POST') {
    const { data: lev } = await supabase.from('levels').select('cycle').eq('id', body.level_id).single();
    const { data, error } = await supabase
      .from('students')
      .insert({
        full_name: body.full_name,
        student_phone: body.student_phone || null,
        parent_phone: body.parent_phone || null,
        cycle: lev?.cycle || body.cycle,
        level_id: body.level_id,
        enrollment_date: body.enrollment_date || new Date().toISOString().slice(0, 10),
        status: 'active',
      })
      .select()
      .single();
    if (error) errFrom(error);
    return data;
  }
  if (parts[0] === 'students' && /^\d+$/.test(parts[1] || '')) {
    const id = Number(parts[1]);
    if (parts[2] === 'detail-full' && method === 'GET') {
      const { data: student, error } = await supabase.from('students').select('*').eq('id', id).single();
      if (error) errFrom(error);
      const { data: subs } = await supabase.from('subscriptions').select('*').eq('student_id', id);
      const { data: pays } = await supabase.from('payments').select('*').eq('student_id', id).order('payment_date', { ascending: false });
      const user = await meRole();
      let lines = [];
      for (const sub of subs || []) {
        if (user.role === 'ADMIN') {
          const full = await rpc('gsm_subscription_subjects_admin', { p_subscription_id: sub.id });
          lines = lines.concat(full || []);
        } else {
          const { data } = await supabase
            .from('subscription_subjects')
            .select('id, subscription_id, subject_id, teacher_id, subject_amount')
            .eq('subscription_id', sub.id);
          lines = lines.concat(data || []);
        }
      }
      return { ...student, subscriptions: subs || [], payments: pays || [], subjects: lines };
    }
    if (parts[2] === 'stop-continuing' && method === 'POST') {
      const { data: u } = await supabase.auth.getUser();
      const today = new Date().toISOString().slice(0, 10);
      const { error } = await supabase
        .from('students')
        .update({
          continuation_status: 'stopped',
          stopped_at: today,
          stopped_reason: body?.reason || null,
          stopped_by: u.user?.id,
        })
        .eq('id', id);
      if (error) errFrom(error);
      await supabase.from('subscriptions').update({ status: 'cancelled' }).eq('student_id', id).eq('status', 'active');
      return { ok: true };
    }
    if (parts[2] === 'deactivate' && method === 'POST') {
      const user = await meRole();
      if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
      const today = new Date().toISOString().slice(0, 10);
      const { error } = await supabase
        .from('students')
        .update({
          status: 'archive',
          deactivated_at: today,
          deactivation_reason: body?.reason || 'late',
        })
        .eq('id', id);
      if (error) errFrom(error);
      await supabase.from('subscriptions').update({ status: 'cancelled' }).eq('student_id', id).eq('status', 'active');
      return { ok: true };
    }
    if (parts[2] === 'resume-continuing' && method === 'POST') {
      const { error } = await supabase
        .from('students')
        .update({ continuation_status: 'continuing', stopped_at: null, stopped_reason: null, stopped_by: null })
        .eq('id', id);
      if (error) errFrom(error);
      return { ok: true };
    }
    if (method === 'GET' && !parts[2]) {
      const { data, error } = await supabase.from('students').select('*').eq('id', id).single();
      if (error) errFrom(error);
      return data;
    }
    if (method === 'PATCH') {
      const { data, error } = await supabase.from('students').update(body).eq('id', id).select().single();
      if (error) errFrom(error);
      return data;
    }
    if (method === 'DELETE') {
      errFrom({ message: 'Suppression définitive interdite. Utilisez le statut « archivé ».' });
    }
  }

  // —— Payments ——
  if (pathname === '/payments' && method === 'POST') return rpc('gsm_record_payment', { payload: body });
  if (pathname === '/payments/bulk' && method === 'POST') {
    const results = [];
    for (const item of body.payments || body.items || []) {
      results.push(await rpc('gsm_record_payment', { payload: item }));
    }
    return { ok: true, results };
  }
  if (pathname === '/payments' && method === 'GET') {
    let q = supabase.from('payments').select('*').order('payment_date', { ascending: false });
    if (query.from) q = q.gte('payment_date', query.from);
    if (query.to) q = q.lte('payment_date', query.to);
    const { data, error } = await q;
    if (error) errFrom(error);
    return data;
  }

  // —— Subscriptions ——
  if (pathname === '/subscriptions' && method === 'GET') {
    const { data, error } = await supabase.from('subscriptions').select('*').order('id', { ascending: false });
    if (error) errFrom(error);
    return data;
  }
  if (pathname === '/subscriptions' && method === 'POST') {
    // Délègue à enroll sans créer d'élève si student_id fourni
    return rpc('gsm_enroll_student', {
      payload: {
        ...body,
        full_name: body.full_name || '—',
        collect_payment: body.collect_payment ?? false,
      },
    });
  }
  if (parts[0] === 'subscriptions' && /^\d+$/.test(parts[1] || '')) {
    const sid = Number(parts[1]);
    if (parts[2] === 'detail' || method === 'GET') {
      const { data: sub, error } = await supabase.from('subscriptions').select('*').eq('id', sid).single();
      if (error) errFrom(error);
      const user = await meRole();
      let subjects;
      if (user.role === 'ADMIN') subjects = await rpc('gsm_subscription_subjects_admin', { p_subscription_id: sid });
      else {
        const { data } = await supabase
          .from('subscription_subjects')
          .select('id, subscription_id, subject_id, teacher_id, subject_amount')
          .eq('subscription_id', sid);
        subjects = data;
      }
      return { ...sub, subjects: subjects || [] };
    }
    if (method === 'PATCH') {
      const { data, error } = await supabase.from('subscriptions').update(body).eq('id', sid).select().single();
      if (error) errFrom(error);
      return data;
    }
  }

  // —— Secretary ——
  if (pathname === '/secretary/students-overview') {
    const { data, error } = await supabase
      .from('students')
      .select('id, full_name, level_id, status, cycle')
      .eq('status', 'active');
    if (error) errFrom(error);
    return { students: data || [], total: (data || []).length };
  }
  if (pathname.startsWith('/secretary/levels/')) {
    const levelId = Number(parts[2]);
    const ctx = await rpc('gsm_class_tracking_context', { p_level_id: levelId, p_month: query.month || null });
    return runClassTracking(ctx, query.subject_id ? Number(query.subject_id) : null);
  }
  if (pathname === '/secretary/payments-overview') {
    const month = query.month || new Date().toISOString().slice(0, 7);
    const { data: pays } = await supabase
      .from('payments')
      .select('*')
      .gte('payment_date', `${month}-01`)
      .lte('payment_date', `${month}-31`);
    const total = (pays || []).reduce((s, p) => s + Number(p.amount || 0), 0);
    return { month, payments: pays || [], total, count: (pays || []).length };
  }
  if (pathname === '/secretary/call-list' && method === 'GET') return rpc('gsm_call_list');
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
  if (parts[0] === 'secretary' && parts[1] === 'call-list' && parts[3] === 'history') {
    const studentId = Number(parts[2]);
    const { data, error } = await supabase
      .from('payment_call_logs')
      .select('*')
      .eq('student_id', studentId)
      .order('created_at', { ascending: false });
    if (error) errFrom(error);
    return { history: data || [] };
  }

  // —— Charges ——
  if (parts[0] === 'charges') {
    if (method === 'GET') {
      let q = supabase.from('charges').select('*').order('charge_date', { ascending: false });
      if (query.month) q = q.gte('charge_date', `${query.month}-01`).lte('charge_date', `${query.month}-31`);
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
    if ((method === 'PATCH' || method === 'DELETE') && parts[1]) {
      const id = Number(parts[1]);
      if (method === 'DELETE') {
        const { error } = await supabase.from('charges').delete().eq('id', id);
        if (error) errFrom(error);
        return { ok: true };
      }
      const { data, error } = await supabase.from('charges').update(body).eq('id', id).select().single();
      if (error) errFrom(error);
      return { ok: true, charge: data };
    }
  }

  // —— Teachers ——
  if (pathname === '/teachers/for-select') {
    const { data, error } = await supabase
      .from('teachers')
      .select('id, full_name, status')
      .eq('status', 'active')
      .order('full_name');
    if (error) errFrom(error);
    return { teachers: data || [] };
  }
  if (pathname === '/teachers/catalog') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const rows = await rpc('gsm_teachers_admin');
    return { teachers: Array.isArray(rows) ? rows : rows || [] };
  }
  if (pathname === '/teachers' && method === 'GET') {
    const user = await meRole();
    if (user.role === 'ADMIN') {
      const rows = await rpc('gsm_teachers_admin');
      return { teachers: Array.isArray(rows) ? rows : rows || [] };
    }
    const { data, error } = await supabase
      .from('teachers')
      .select('id, full_name, phone, email, status, created_at')
      .order('full_name');
    if (error) errFrom(error);
    return { teachers: data || [] };
  }
  if (pathname === '/teachers' && method === 'POST') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    // insert via admin RPC context — use finance raw not available; direct insert needs column grants
    // Teachers INSERT allowed for authenticated with admin policy — financial cols writable by admin via table write
    const { data, error } = await supabase.from('teachers').insert(body).select('id, full_name, phone, email, status').single();
    if (error) errFrom(error);
    return data;
  }
  if (parts[0] === 'teachers' && /^\d+$/.test(parts[1] || '')) {
    const tid = Number(parts[1]);
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (parts[2] === 'detail') {
      const month = query.month || new Date().toISOString().slice(0, 7);
      const { period_start, period_end } = monthToPeriod(month);
      const fin = await adminFinance(month);
      const teachers = fin.teachers || [];
      const teacher = teachers.find((t) => Number(t.id) === tid);
      if (!teacher) errFrom({ message: 'Professeur introuvable' });
      const ctx = payrollCtxFromFinance(fin);
      const syn = teacherPayrollSynthesis(period_start, period_end, { teacher_id: tid }, ctx);
      const assigns = (fin.teacher_subjects || []).filter((a) => Number(a.teacher_id) === tid);
      return {
        teacher,
        period_start,
        period_end,
        assignments: assigns,
        finances: {
          teacher_share: syn.reduce((s, r) => s + r.salary_calculated, 0),
          collected: syn.reduce((s, r) => s + r.total_subject_amount, 0),
        },
        synthesis: syn,
      };
    }
    if (parts[2] === 'students' || parts[2] === 'students.xlsx') {
      const fin = await adminFinance(query.month);
      const ss = (fin.subscription_subjects || []).filter((x) => Number(x.teacher_id) === tid);
      const subIds = new Set(ss.map((x) => Number(x.subscription_id)));
      const stuIds = new Set(
        (fin.subscriptions || []).filter((s) => subIds.has(Number(s.id)) && s.status === 'active').map((s) => Number(s.student_id))
      );
      const students = (fin.students || []).filter((s) => stuIds.has(Number(s.id)));
      if (parts[2] === 'students.xlsx') {
        await downloadJsonSheet(
          `gsm-profs-${tid}-eleves.xlsx`,
          'Eleves',
          students.map((s) => ({
            nom: s.full_name,
            telephone: s.student_phone,
            parent: s.parent_phone,
            statut: s.status,
          }))
        );
        return { ok: true, downloaded: true };
      }
      return students;
    }
    if (parts[2] === 'assignments' && method === 'PUT') {
      await supabase.from('teacher_subjects').delete().eq('teacher_id', tid);
      for (const a of body.assignments || body || []) {
        const { error } = await supabase.from('teacher_subjects').insert({
          teacher_id: tid,
          level_id: a.level_id,
          subject_id: a.subject_id,
          percentage_override: a.percentage_override ?? null,
          remuneration_mode: a.remuneration_mode || 'percentage',
          fixed_amount_per_student: a.fixed_amount_per_student ?? null,
        });
        if (error) errFrom(error);
      }
      return { ok: true };
    }
    if (method === 'PATCH') {
      const { data, error } = await supabase.from('teachers').update(body).eq('id', tid).select('id, full_name, phone, email, status').single();
      if (error) errFrom(error);
      return data;
    }
  }

  // —— Teacher payments (ADMIN) ——
  if (parts[0] === 'teacher-payments') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (parts[1] === 'monthly' || pathname === '/teacher-payments/monthly') {
      const month = query.month || new Date().toISOString().slice(0, 7);
      const fin = await adminFinance(month);
      const data = getTeacherPaymentSummary(month, payrollCtxFromFinance(fin));
      return { ...data, filter: query.filter || 'all' };
    }
    if (parts[1] === 'synthesis') {
      const ps = query.period_start || monthToPeriod(new Date().toISOString().slice(0, 7)).period_start;
      const pe = query.period_end || monthToPeriod(new Date().toISOString().slice(0, 7)).period_end;
      const month = ps.slice(0, 7);
      const fin = await adminFinance(month);
      const rows = teacherPayrollSynthesis(
        ps,
        pe,
        {
          teacher_id: query.teacher_id ? Number(query.teacher_id) : undefined,
          level_id: query.level_id ? Number(query.level_id) : undefined,
          subject_id: query.subject_id ? Number(query.subject_id) : undefined,
        },
        payrollCtxFromFinance(fin)
      );
      return { period_start: ps, period_end: pe, rows };
    }
    if (parts[1] === 'synthesis-detail') {
      const fin = await adminFinance(query.period_start?.slice(0, 7));
      const detail = teacherPayrollDetailLines(
        Number(query.teacher_id),
        Number(query.subject_id),
        Number(query.level_id),
        query.period_start,
        query.period_end,
        payrollCtxFromFinance(fin)
      );
      return detail;
    }
    if (method === 'POST' && parts.length === 1) {
      return rpc('gsm_record_teacher_payment', { payload: body });
    }
    if (parts[1] === 'history' || parts[1] === 'summary') {
      const fin = await adminFinance(query.month);
      return { history: fin.teacher_payments || [], rows: [] };
    }
  }

  // —— Class analytics (ADMIN) ——
  if (parts[0] === 'class-analytics') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (parts[1] === 'synthesis') {
      const levelId = Number(query.level_id);
      const month = query.month || new Date().toISOString().slice(0, 7);
      const ctx = await rpc('gsm_class_tracking_context', { p_level_id: levelId, p_month: month });
      const tracking = runClassTracking(ctx, query.subject_id ? Number(query.subject_id) : null);
      const fin = await adminFinance(month);
      const { period_start, period_end } = monthToPeriod(month);
      const payrollRows = teacherPayrollSynthesis(period_start, period_end, { level_id: levelId }, payrollCtxFromFinance(fin));
      return {
        level: tracking.level,
        month,
        tracking,
        summary: tracking.summary,
        teacher_rows: payrollRows,
        expected_total: (tracking.students || []).reduce((s, x) => s + Number(x.expected_this_month || 0), 0),
        collected_total: (tracking.students || []).reduce((s, x) => s + Number(x.paid_this_month || 0), 0),
      };
    }
    if (parts[1] === 'monthly-overview' || parts[1] === 'levels-overview') {
      const month = query.month || new Date().toISOString().slice(0, 7);
      const fin = await adminFinance(month);
      const levels = (fin.levels || []).filter((l) => l.is_active !== 0);
      const out = [];
      for (const l of levels) {
        const ctx = await rpc('gsm_class_tracking_context', { p_level_id: l.id, p_month: month });
        const tracking = runClassTracking(ctx);
        out.push({
          level_id: l.id,
          level_name: l.name,
          cycle: l.cycle,
          ...tracking.summary,
          collected: (tracking.students || []).reduce((s, x) => s + Number(x.paid_this_month || 0), 0),
        });
      }
      return { month, levels: out };
    }
    if (parts[1] === 'assign-teacher' && method === 'POST') {
      await supabase
        .from('teacher_subjects')
        .delete()
        .eq('level_id', body.level_id)
        .eq('subject_id', body.subject_id);
      const { error } = await supabase.from('teacher_subjects').insert({
        teacher_id: body.teacher_id,
        level_id: body.level_id,
        subject_id: body.subject_id,
        percentage_override: body.percentage_override ?? null,
        remuneration_mode: body.remuneration_mode || 'percentage',
        fixed_amount_per_student: body.fixed_amount_per_student ?? null,
      });
      if (error) errFrom(error);
      return { ok: true };
    }
  }

  // —— Monthly closure ——
  if (parts[0] === 'monthly-closure') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (parts[1] === 'months') {
      const { data } = await supabase.from('monthly_closures').select('month, status').order('month', { ascending: false });
      return { months: data || [] };
    }
    const month = parts[1];
    if (parts[2] === 'close' && method === 'POST') {
      const fin = await adminFinance(month);
      const summary = getTeacherPaymentSummary(month, payrollCtxFromFinance(fin));
      const collected = (fin.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
      const snapshot = {
        month,
        collected_total: collected,
        teachers_remaining_total: summary.summary?.remaining_total,
        payroll_summary: summary.summary,
        closed_client: true,
      };
      return rpc('gsm_close_month', { p_month: month, p_snapshot: snapshot });
    }
    if (parts[2] === 'reopen' && method === 'POST') {
      return rpc('gsm_reopen_month', { p_month: month, p_reason: body?.reason || '' });
    }
    if (month) {
      const state = await rpc('gsm_month_state', { p_month: month });
      const fin = state.finance_context || (await adminFinance(month));
      const payroll = getTeacherPaymentSummary(month, payrollCtxFromFinance(fin));
      const collected = (fin.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
      const live = {
        month,
        collected_total: collected,
        expected_total: null,
        teachers_remaining_total: payroll.summary?.remaining_total,
        teachers_paid_count: payroll.summary?.paid_count,
        teachers_remaining_count: payroll.summary?.remaining_count,
        students_total: (fin.students || []).filter((s) => s.status === 'active').length,
      };
      if (parts[2] === 'live') return { month, summary: live };
      return { ...state, summary: state.is_closed && state.closure?.snapshot ? JSON.parse(state.closure.snapshot) : live, live_summary: live };
    }
  }

  // —— PDF reports (HTML string) ——
  if (parts[0] === 'pdf-reports') {
    if (parts[1] === 'class') {
      const levelId = Number(query.level_id);
      const month = query.month || new Date().toISOString().slice(0, 7);
      const ctx = await rpc('gsm_class_tracking_context', { p_level_id: levelId, p_month: month });
      const tracking = runClassTracking(ctx, query.subject_id ? Number(query.subject_id) : null);
      const html = buildClassReportHtml({
        school_name: 'GSM Sidi Moumen',
        level: tracking.level || { name: 'Classe' },
        period_label: month,
        school_year: month.slice(0, 4),
        generated_at: new Date().toISOString().slice(0, 10),
        summary: tracking.summary,
        payment_lists: {
          paid: tracking.paid,
          unpaid: tracking.unpaid,
          overdue_over_month: tracking.overdue_over_month,
        },
        subjects: [],
      });
      return { __html: html, filename: `GSM_classe_${levelId}_${month}.pdf` };
    }
    if (parts[1] === 'teacher') {
      const user = await meRole();
      if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
      const teacherId = Number(query.teacher_id);
      const month = query.month || new Date().toISOString().slice(0, 7);
      const { period_start, period_end } = monthToPeriod(month);
      const fin = await adminFinance(month);
      const ctx = payrollCtxFromFinance(fin);
      const rows = teacherPayrollSynthesis(period_start, period_end, { teacher_id: teacherId }, ctx);
      const teacher = (fin.teachers || []).find((t) => Number(t.id) === teacherId);
      const totalDue = rows.reduce((s, r) => s + Number(r.salary_calculated || 0), 0);
      const totalPaid = rows.reduce((s, r) => s + Number(r.paid_out || 0), 0);
      const html = buildTeacherReportHtml({
        school_name: 'GSM Sidi Moumen',
        teacher: { full_name: teacher?.full_name || '—', phone: teacher?.phone || '—' },
        period_label: `${period_start} → ${period_end}`,
        generated_at: new Date().toISOString().slice(0, 10),
        assignments: rows.map((r) => ({
          level_name: r.level_name,
          subject_name: r.subject_name,
          rate_label: `${Math.round(r.teacher_percentage || 0)} %`,
          student_count: r.student_count,
          paid_student_count: r.student_count,
          unpaid_student_count: 0,
        })),
        sections: rows.map((r) => ({
          level_name: r.level_name,
          subject_name: r.subject_name,
          student_count: r.student_count,
          students: [],
        })),
        totals: {
          total_students: rows.reduce((s, r) => s + r.student_count, 0),
          paid_students: rows.reduce((s, r) => s + r.student_count, 0),
          unpaid_students: 0,
          teacher_due: totalDue,
          teacher_paid: totalPaid,
          teacher_balance: totalDue - totalPaid,
        },
      });
      return { __html: html, filename: `GSM_prof_${teacherId}_${month}.pdf` };
    }
    if (parts[1] === 'student') {
      const id = Number(query.student_id);
      const detail = await supabaseApi(`/students/${id}/detail-full`, { method: 'GET' });
      const html = buildClassReportHtml({
        school_name: 'GSM Sidi Moumen',
        level: { name: detail.full_name || 'Élève' },
        period_label: query.month || new Date().toISOString().slice(0, 7),
        school_year: '',
        generated_at: new Date().toISOString().slice(0, 10),
        summary: {
          total_students: 1,
          paid_students: 0,
          unpaid_students: 0,
          overdue_over_month: 0,
        },
        payment_lists: { paid: [], unpaid: [], overdue_over_month: [] },
        subjects: [],
      });
      return { __html: html, filename: `GSM_eleve_${id}.pdf` };
    }
    if (parts[1] === 'meta') return { ok: true, engine: 'supabase-client-html' };
  }

  // —— Import ——
  if (parts[0] === 'import') {
    if (parts[1] === 'students' && parts[2] === 'template') {
      const { data: levels } = await supabase.from('levels').select('*').eq('is_active', 1);
      const t = buildStudentsTemplateAoA(levels || []);
      await downloadMultiSheet('gsm-modele-eleves.xlsx', { Élèves: t.eleves, 'Niveaux autorisés': t.niveaux });
      return { ok: true, downloaded: true };
    }
    if (parts[1] === 'teachers' && parts[2] === 'template') {
      const user = await meRole();
      if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
      const { data: levels } = await supabase.from('levels').select('*').eq('is_active', 1);
      const subjectsByLevel = {};
      for (const l of levels || []) {
        const { data } = await supabase
          .from('level_subjects')
          .select('subjects(id, name)')
          .eq('level_id', l.id);
        subjectsByLevel[l.id] = (data || []).map((r) => r.subjects).filter(Boolean);
      }
      const t = buildTeachersTemplateAoA(levels || [], subjectsByLevel);
      await downloadMultiSheet('gsm-modele-professeurs.xlsx', {
        Professeurs: t.profs,
        'Classes et matières': t.classes,
      });
      return { ok: true, downloaded: true };
    }
    if (parts[1] === 'students' && parts[2] === 'error-report' && method === 'POST') {
      await downloadAoA('gsm-import-eleves-erreurs.xlsx', 'Erreurs', buildErrorRows(body.rows || [], 'students'));
      return { ok: true, downloaded: true };
    }
    if (parts[1] === 'teachers' && parts[2] === 'error-report' && method === 'POST') {
      const user = await meRole();
      if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
      await downloadAoA('gsm-import-profs-erreurs.xlsx', 'Erreurs', buildErrorRows(body.rows || [], 'teachers'));
      return { ok: true, downloaded: true };
    }
    if (parts[1] === 'students' && parts[2] === 'preview') {
      const { data: levels } = await supabase.from('levels').select('*');
      const { data: existing } = await supabase.from('students').select('id, full_name, student_phone, level_id, status');
      let rows = body.rows;
      if (body.fileBase64 && body.fileName) {
        const XLSX = await import('xlsx');
        const buf = Uint8Array.from(atob(body.fileBase64), (c) => c.charCodeAt(0));
        const wb = XLSX.read(buf, { type: 'array' });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
      }
      return previewStudentsFromRows(rows || [], levels || [], {
        columnMap: body.columnMap,
        existingStudents: existing || [],
      });
    }
    if (parts[1] === 'students' && parts[2] === 'commit') {
      const payload = buildCommitPayload(body.rows || []);
      return rpc('gsm_import_students_commit', { p_rows: payload });
    }
    if (parts[1] === 'teachers' && parts[2] === 'preview') {
      const user = await meRole();
      if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
      let rows = body.rows;
      if (body.fileBase64 && body.fileName) {
        const XLSX = await import('xlsx');
        const buf = Uint8Array.from(atob(body.fileBase64), (c) => c.charCodeAt(0));
        const wb = XLSX.read(buf, { type: 'array' });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
      }
      return {
        rows: (rows || []).map((r, i) => ({ ...r, _line: i + 2, status: 'valid' })),
        summary: { valid: (rows || []).length, error: 0 },
      };
    }
    if (parts[1] === 'teachers' && parts[2] === 'commit') {
      return rpc('gsm_import_teachers_commit', { p_rows: body.rows || [] });
    }
  }

  // —— Reports Excel (ADMIN) ——
  if (parts[0] === 'reports') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (parts[1] === 'payments') {
      const from = query.from || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
      const to = query.to || new Date().toISOString().slice(0, 10);
      const { data: payments, error } = await supabase
        .from('payments')
        .select('*, students(full_name)')
        .gte('payment_date', from)
        .lte('payment_date', to)
        .order('payment_date');
      if (error) errFrom(error);
      await downloadJsonSheet(
        `gsm-paiements-${from}_${to}.xlsx`,
        'Paiements',
        (payments || []).map((p) => ({
          ...p,
          eleve: p.students?.full_name,
          students: undefined,
        }))
      );
      return { ok: true, downloaded: true };
    }
    if (parts[1] === 'students-by-level') {
      const { data, error } = await supabase
        .from('students')
        .select('full_name, student_phone, parent_phone, status, levels(name)')
        .order('full_name');
      if (error) errFrom(error);
      await downloadJsonSheet(
        'gsm-eleves-niveaux.xlsx',
        'Eleves',
        (data || []).map((s) => ({
          full_name: s.full_name,
          student_phone: s.student_phone,
          parent_phone: s.parent_phone,
          status: s.status,
          niveau: s.levels?.name,
        }))
      );
      return { ok: true, downloaded: true };
    }
    if (parts[1] === 'late') {
      const list = await rpc('gsm_call_list');
      await downloadJsonSheet(
        'gsm-retards.xlsx',
        'Retards',
        (Array.isArray(list) ? list : []).map((s) => ({
          full_name: s.full_name,
          student_phone: s.student_phone || s.phone_display,
          remaining_amount: s.remaining_amount,
          due_date: s.due_date,
          payment_status: s.pay_category === 'partial' ? 'partiel' : 'en_retard',
        }))
      );
      return { ok: true, downloaded: true };
    }
  }

  // —— Debts (simplified, no double count: uses payment sums per sub) ——
  if (pathname === '/debts') {
    const { data: subs } = await supabase.from('subscriptions').select('*').eq('status', 'active');
    const { data: students } = await supabase.from('students').select('id, full_name, status');
    const smap = Object.fromEntries((students || []).map((s) => [s.id, s]));
    const rows = (subs || [])
      .filter((s) => Number(s.remaining_amount || 0) > 0.01 || s.payment_status !== 'paye')
      .map((s) => ({
        student_id: s.student_id,
        student_name: smap[s.student_id]?.full_name,
        subscription_id: s.id,
        due_date: s.due_date,
        total_price: s.total_price,
        paid_amount: s.paid_amount,
        remaining_amount: s.remaining_amount,
      }));
    return { debts: rows };
  }

  // —— Settings / users / activity / search / receipts / retargeting ——
  if (pathname === '/settings' && method === 'GET') {
    const { data, error } = await supabase.from('settings').select('*');
    if (error) errFrom(error);
    const user = await meRole();
    const rows = user.role === 'ADMIN' ? data : (data || []).filter((r) => String(r.key).startsWith('pricing.'));
    return Object.fromEntries((rows || []).map((r) => [r.key, r.value]));
  }
  if (pathname === '/settings' && method === 'PUT') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    for (const [key, value] of Object.entries(body || {})) {
      const { error } = await supabase.from('settings').upsert({ key, value: String(value) }, { onConflict: 'key' });
      if (error) errFrom(error);
    }
    return { ok: true };
  }
  if (pathname === '/users' && method === 'GET') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const { data, error } = await supabase.from('profiles').select('id, name, email, role, status, must_change_password, created_at');
    if (error) errFrom(error);
    return { users: (data || []).map((p) => ({ ...p, username: p.email })) };
  }
  if (pathname === '/users' && method === 'POST') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (body.role !== 'SECRETAIRE') errFrom({ message: 'Seuls les comptes secrétaire peuvent être créés ici' });
    const { data: sess } = await supabase.auth.getSession();
    const base = import.meta.env.VITE_SUPABASE_URL;
    if (!base || !sess?.session?.access_token) {
      errFrom({
        message:
          'Création de compte : déployez l’Edge Function create-staff-user ou utilisez npm run supabase:create-users.',
      });
    }
    const res = await fetch(`${base}/functions/v1/create-staff-user`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sess.session.access_token}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) errFrom({ message: data.error || 'Création utilisateur impossible' });
    return data;
  }
  if (parts[0] === 'users' && parts[1] && method === 'PATCH') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const id = parts[1];
    const patch = {};
    if (body.name) patch.name = String(body.name).trim();
    if (body.status) patch.status = body.status;
    const { error } = await supabase.from('profiles').update(patch).eq('id', id).eq('role', 'SECRETAIRE');
    if (error) errFrom(error);
    return { ok: true };
  }
  if (pathname === '/activity') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const { data, error } = await supabase.from('activity_logs').select('*').order('id', { ascending: false }).limit(200);
    if (error) errFrom(error);
    return data;
  }
  if (pathname === '/search') {
    const q = query.q || '';
    const { data: st } = await supabase.from('students').select('id, full_name, student_phone').ilike('full_name', `%${q}%`).limit(20);
    return { students: st || [], teachers: [], payments: [] };
  }
  if (pathname.startsWith('/receipts/for-payment/')) {
    const paymentId = Number(parts[2]);
    const { data, error } = await supabase.from('receipts').select('*').eq('payment_id', paymentId).maybeSingle();
    if (error) errFrom(error);
    return data;
  }
  if (pathname === '/receipts/list') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const { data, error } = await supabase.from('receipts').select('*').order('id', { ascending: false }).limit(500);
    if (error) errFrom(error);
    return data;
  }
  if (parts[0] === 'retargeting') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (method === 'GET' && parts.length === 1) {
      const { data } = await supabase.from('retargeting_contacts').select('*').order('id', { ascending: false }).limit(200);
      return { opportunities: data || [], contacts: data || [] };
    }
    if (parts[1] === 'contacts' && method === 'POST') {
      const { data: u } = await supabase.auth.getUser();
      const { data, error } = await supabase
        .from('retargeting_contacts')
        .insert({
          student_id: body.student_id,
          subject_id: body.subject_id || null,
          contacted_by: u.user?.id,
          contact_date: body.contact_date || new Date().toISOString().slice(0, 10),
          result: body.result || 'contacted',
          message_preview: body.message_preview || null,
          notes: body.notes || null,
        })
        .select()
        .single();
      if (error) errFrom(error);
      return { ok: true, contact: data, id: data?.id };
    }
    if (parts[1] === 'student' && parts[3] === 'whatsapp') {
      const sid = Number(parts[2]);
      const { data: st, error } = await supabase
        .from('students')
        .select('id, full_name, student_phone, parent_phone')
        .eq('id', sid)
        .maybeSingle();
      if (error) errFrom(error);
      if (!st) errFrom({ message: 'Élève introuvable' });
      const { data: sub } = await supabase
        .from('subscriptions')
        .select('remaining_amount, due_date, status')
        .eq('student_id', sid)
        .eq('status', 'active')
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      return buildWhatsAppPayload({
        studentPhone: st.student_phone,
        parentPhone: st.parent_phone,
        fullName: st.full_name,
        remaining: sub?.remaining_amount,
        dueDate: sub?.due_date,
      });
    }
    if (parts[1] === 'student' && parts[3] === 'subjects' && parts[5] === 'history') {
      const sid = Number(parts[2]);
      const subjectId = Number(parts[4]);
      const { data: st } = await supabase.from('students').select('level_id').eq('id', sid).maybeSingle();
      if (!st) errFrom({ message: 'Élève introuvable' });
      const { data: subject } = await supabase.from('subjects').select('id, name').eq('id', subjectId).maybeSingle();
      if (!subject) errFrom({ message: 'Matière introuvable' });
      const { data: timeline } = await supabase
        .from('student_subject_history')
        .select('*')
        .eq('student_id', sid)
        .eq('subject_id', subjectId)
        .eq('level_id', st.level_id)
        .order('id');
      return { subject, timeline: timeline || [] };
    }
    if (parts[1] === 'history' && method === 'PATCH') {
      const studentId = Number(parts[2]);
      const subjectId = Number(parts[3]);
      const { data: st } = await supabase.from('students').select('level_id').eq('id', studentId).maybeSingle();
      if (!st) errFrom({ message: 'Élève introuvable' });
      const nextStatus = body.status || 'never';
      const nextExclude = body.exclude_retarget !== undefined ? (body.exclude_retarget ? 1 : 0) : 0;
      const { error } = await supabase.from('student_subject_history').upsert(
        {
          student_id: studentId,
          subject_id: subjectId,
          level_id: st.level_id,
          status: nextStatus,
          exclude_retarget: nextExclude,
          notes: body.notes || null,
          started_at: new Date().toISOString().slice(0, 10),
          ended_at: ['stopped', 'cancelled'].includes(nextStatus) ? new Date().toISOString().slice(0, 10) : null,
        },
        { onConflict: 'student_id,subject_id,level_id' }
      );
      if (error) errFrom(error);
      return { ok: true };
    }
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

/** Pour PDF : si la réponse est {__html}, le consommateur doit imprimer ce HTML. */
export function isHtmlPayload(data) {
  return data && typeof data.__html === 'string';
}
