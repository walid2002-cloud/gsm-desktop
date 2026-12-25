/**
 * Adaptateur complet /api/* → Supabase (tables + RPC + logique métier client fidèle).
 */
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase';
import { buildSalaryBoard, getTeacherPaymentSummary, teacherPayrollSynthesis, teacherPayrollDetailLines, monthToPeriod } from '../logic/teacherPayroll.js';
import { buildClassPaymentTracking } from '../logic/classTracking.js';
import { buildClassReportHtml, buildCenterReportHtml, buildTeacherReportHtml, buildTeacherSalaryPdfHtml } from '../logic/reportHtml.js';
import { buildTeacherGroups } from '../logic/teacherSheet.js';
import { dayCash, monthSummary, teamCards, ownerTeacherSections } from '../logic/ownerDashboard.js';
import { formatMonthLabel } from '../utils/month.js';
import { previewStudentsFromRows, buildCommitPayload } from '../logic/importStudents.js';
import { buildWhatsAppPayload } from '../logic/whatsapp.js';
import { roundMoney, SETTLED_REMAINDER } from '../logic/money.js';
import {
  daysLate,
  expectedForViewedMonth,
  isCallListEligible,
  todayStr,
} from '../logic/paymentSchedule.js';
import { displayCycle } from '../utils/cycles.js';
import { buildLevelSubjectBreakdown } from '../logic/subjectMonth.js';
import { applyRateChanges } from '../logic/revenue.js';
import { handleSupabaseApiV3, fetchRegistrationFeesForMonth } from './supabaseApiV3.js';
import { applyDueSubjectChanges, attachSubscriptionNotes } from './subjectChanges.js';
import { computeMonthTotalsWithFees } from '../logic/registrationFees.js';
import { computeFollowUp } from '../logic/followUp.js';
import { parseStudentCode, studentCode } from '../utils/studentCode.js';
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

/** Écriture sans RETURNING : la secrétaire n’a pas le droit de relire les parts prof. */
async function restMinimal(path, method, body) {
  const { data: sess, error: sessErr } = await supabase.auth.getSession();
  if (sessErr || !sess?.session?.access_token) errFrom(sessErr || { message: 'Session expirée' });
  const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${sess.session.access_token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: body == null ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let message = await res.text();
    try {
      message = JSON.parse(message).message || message;
    } catch {
      /* texte brut */
    }
    errFrom({ message: message || 'Erreur Supabase', code: String(res.status) });
  }
}

/**
 * Petit cache mémoire (quelques secondes) : plusieurs écrans demandent les mêmes
 * données en même temps (tableau de bord, compteur d'alertes, by-level…).
 * Les requêtes identiques en cours sont partagées, et toute écriture vide le cache.
 */
const memo = new Map();
function cached(key, ttlMs, fn) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = Promise.resolve()
    .then(fn)
    .catch((e) => {
      memo.delete(key);
      throw e;
    });
  memo.set(key, { at: Date.now(), promise });
  return promise;
}
/** Lien temporaire (1 h) vers une photo d'élève du stockage privé. */
async function studentPhotoUrl(path) {
  if (!path) return null;
  try {
    const { data, error } = await supabase.storage.from('student-photos').createSignedUrl(path, 3600);
    if (error) return null;
    return data?.signedUrl || null;
  } catch {
    return null;
  }
}

/** L'élève dépose sa photo dans son dossier privé ; renvoie le chemin à enregistrer. */
export async function uploadStudentPhoto(studentId, blob) {
  const path = `${Number(studentId)}/photo-${Date.now()}.jpg`;
  const { error } = await supabase.storage
    .from('student-photos')
    .upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '3600' });
  if (error) {
    const e = new Error(error.message?.includes('row-level') ? 'Envoi de la photo refusé' : error.message || 'Envoi de la photo impossible');
    throw e;
  }
  return path;
}

export function clearApiCache() {
  memo.clear();
}

async function meRole() {
  const me = await cached('me', 60000, () => rpc('gsm_me'));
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
    studentsById: indexBy(fin.students || [], 'id'),
    rateChanges: fin.teacher_rate_changes || [],
  };
}

/** Changements de pourcentage des profs (administration / associé). Vide si indisponible. */
async function fetchRateChanges() {
  try {
    const { data, error } = await supabase
      .from('teacher_rate_changes')
      .select('teacher_id, level_id, subject_id, remuneration_mode, percentage, fixed_amount_per_student, effective_month');
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

async function adminFinance(month) {
  return cached(`fin:${month || ''}`, 15000, async () => {
    const [fin, rateChanges] = await Promise.all([
      rpc('gsm_admin_finance_context', { p_month: month || null }),
      fetchRateChanges(),
    ]);
    return { ...fin, teacher_rate_changes: rateChanges };
  });
}

/** Données de paie (sans les charges) : admin, secrétaire, associé, propriétaire. */
async function payrollFinance(month) {
  return cached(`pay:${month || ''}`, 15000, async () => {
    const [fin, rateChanges] = await Promise.all([
      rpc('gsm_payroll_context', { p_month: month || null }),
      fetchRateChanges(),
    ]);
    return { ...fin, charges: [], teacher_rate_changes: rateChanges };
  });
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

async function trackedClass(levelId, month, subjectId = null) {
  // Données d'une classe gardées 15 s : la page Profs ne les redemande pas pour chaque prof.
  // (Le cache est vidé à chaque modification : encaissement, inscription…)
  const withNotes = await cached(`trk:${levelId}:${month || ''}`, 15000, async () => {
    await applyDueSubjectChanges();
    const ctx = await rpc('gsm_class_tracking_context', { p_level_id: levelId, p_month: month || null });
    return attachSubscriptionNotes(ctx);
  });
  return { ctx: withNotes, tracking: runClassTracking(withNotes, subjectId) };
}

function cycleKeyOf(level) {
  if (!level) return '';
  if (level.cycle === 'independant' || level.name === 'Communication') return 'independant';
  return level.cycle || '';
}

/** Élèves au format page Paiements secrétaire / getSecretaryLevelDetail. */
function mapSecretaryClassStudents(tracking) {
  return (tracking?.students || []).map((st) => {
    const status = st.not_enrolled
      ? 'non_inscrit'
      : st.payment_status === 'en_retard'
        ? 'en_retard'
        : st.payment_status || 'non_paye';
    return {
      id: st.student_id,
      student_id: st.student_id,
      full_name: st.full_name,
      student_phone: st.phone || st.student_phone || null,
      active_subscription_id: st.subscription_id || null,
      monthly_price: st.monthly_price,
      paid_this_month: roundMoney(st.paid_this_month),
      remaining_this_month: roundMoney(st.amount_due ?? st.remaining_this_month),
      amount_due: roundMoney(st.amount_due),
      month_status: status,
      subscription_due: st.due_date || null,
      due_date: st.due_date || null,
      days_late: st.days_late || 0,
      subject_names: st.subject_names || null,
      continuation_status: 'continuing',
      not_enrolled: !!st.not_enrolled,
    };
  });
}

async function subjectLinesBySubscription(ctx) {
  // Noms des matières et des profs : 2 requêtes en même temps, gardées 30 s
  const [{ data: subjects }, { data: teachers }] = await Promise.all([
    cached('names:subjects', 30000, () => supabase.from('subjects').select('id, name')),
    cached('names:teachers', 30000, () => supabase.from('teachers').select('id, full_name')),
  ]);
  const subjectName = Object.fromEntries((subjects || []).map((s) => [Number(s.id), s.name]));
  const teacherName = Object.fromEntries((teachers || []).map((t) => [Number(t.id), t.full_name]));
  const bySub = {};
  for (const row of ctx?.subscription_subject_ids || []) {
    const sid = Number(row.subscription_id);
    if (!bySub[sid]) bySub[sid] = [];
    bySub[sid].push({
      subject_id: Number(row.subject_id),
      subject_name: subjectName[Number(row.subject_id)] || `Matière ${row.subject_id}`,
      teacher_id: row.teacher_id == null ? null : Number(row.teacher_id),
      teacher_name: row.teacher_id == null ? null : teacherName[Number(row.teacher_id)] || '—',
    });
  }
  return bySub;
}

function withSubjectLines(rows, bySub) {
  return (rows || []).map((st) => ({
    ...st,
    subject_lines: bySub[Number(st.subscription_id)] || [],
  }));
}

const PDF_LATE_AFTER_DAYS = 7;

/** Impayés du mois en cours. À réclamer seulement après plus de 7 jours. */
function loadFollowUp() {
  return cached('followUp', 15000, loadFollowUpFresh);
}

// Ajouts de matières planifiés « à partir du mois prochain » : appliqués une fois par session
// dès que leur mois est arrivé (la base ignore ceux qui ne sont pas encore dus).
let scheduledChangesApplied = false;
async function applyDueScheduledChanges() {
  if (scheduledChangesApplied) return;
  scheduledChangesApplied = true;
  try {
    const data = await applyDueSubjectChanges();
    if (Number(data?.applied) > 0) clearApiCache();
  } catch {
    /* migration absente ou compte en lecture seule : sans effet */
  }
}

async function loadFollowUpFresh() {
  await applyDueScheduledChanges();
  const today = todayStr();
  const [{ data: subs, error: subErr }, { data: students, error: stErr }, { data: levels, error: lvErr }, { data: payments, error: payErr }, { data: logs, error: logErr }] =
    await Promise.all([
      supabase
        .from('subscriptions')
        .select('id, student_id, level_id, total_price, start_date, due_date, status, payment_status, billing_rule, first_payment_override, billing_period_start, month_expected')
        .eq('status', 'active'),
      supabase.from('students').select('id, full_name, student_phone, parent_phone, status, continuation_status, level_id'),
      supabase.from('levels').select('id, name'),
      supabase.from('payments').select('subscription_id, amount, payment_date'),
      supabase.from('payment_call_logs').select('id, student_id, due_date, status, call_date, note').order('id', { ascending: false }),
    ]);
  if (subErr) errFrom(subErr);
  if (stErr) errFrom(stErr);
  if (lvErr) errFrom(lvErr);
  if (payErr) errFrom(payErr);
  if (logErr) errFrom(logErr);

  return computeFollowUp({ subs, students, levels, payments, logs }, today);
}

function splitTeacherStudents(students) {
  const paid = [];
  const unpaid = [];
  const overdue = [];
  for (const st of students || []) {
    if (st.not_enrolled) continue;
    if (st.bucket === 'paid') paid.push(st);
    else if (Number(st.days_late || 0) > PDF_LATE_AFTER_DAYS) overdue.push(st);
    else unpaid.push(st);
  }
  return { paid, unpaid, overdue_over_month: overdue };
}

async function levelSubjectCatalog(levelId) {
  const { data: levelSubjects, error } = await supabase
    .from('level_subjects')
    .select('subject_id, subjects(id, name)')
    .eq('level_id', levelId);
  if (error) errFrom(error);
  const { data: assigns, error: assignErr } = await supabase
    .from('teacher_subjects')
    .select('subject_id, teacher_id')
    .eq('level_id', levelId);
  if (assignErr) errFrom(assignErr);
  const { data: teachers } = await supabase.from('teachers').select('id, full_name');
  const teacherName = Object.fromEntries((teachers || []).map((t) => [Number(t.id), t.full_name]));
  const assignBySubject = {};
  for (const row of assigns || []) assignBySubject[Number(row.subject_id)] = row;
  return (levelSubjects || []).map((ls) => {
    const subjectId = Number(ls.subject_id || ls.subjects?.id);
    const assign = assignBySubject[subjectId];
    return {
      subject_id: subjectId,
      subject_name: ls.subjects?.name || `Matière ${subjectId}`,
      teacher_id: assign?.teacher_id == null ? null : Number(assign.teacher_id),
      teacher_name: assign?.teacher_id == null ? null : teacherName[Number(assign.teacher_id)] || '—',
    };
  });
}

function subjectStats(catalog, paymentLists) {
  const groups = [
    ['paid', paymentLists.paid || []],
    ['other', [...(paymentLists.unpaid || []), ...(paymentLists.overdue_over_month || [])]],
  ];
  return (catalog || []).map((sub) => {
    let enrolled = 0;
    let paid = 0;
    let unpaid = 0;
    for (const [kind, rows] of groups) {
      for (const st of rows) {
        if (!(st.subject_lines || []).some((l) => Number(l.subject_id) === Number(sub.subject_id))) continue;
        enrolled += 1;
        if (kind === 'paid') paid += 1;
        else unpaid += 1;
      }
    }
    return { ...sub, enrolled_count: enrolled, paid_count: paid, unpaid_count: unpaid };
  });
}

async function classReportPack(levelId, month) {
  const { ctx, tracking } = await trackedClass(levelId, month);
  if (!tracking) errFrom({ message: 'Classe introuvable' });
  const bySub = await subjectLinesBySubscription(ctx);
  const lists = tracking.payment_lists || {};
  const payment_lists = {
    paid: withSubjectLines(lists.paid, bySub),
    unpaid: withSubjectLines(lists.unpaid, bySub),
    overdue_over_month: withSubjectLines(lists.overdue_over_month, bySub),
  };
  return {
    level: tracking.level,
    summary: tracking.summary,
    payment_lists,
    not_enrolled: withSubjectLines(tracking.not_enrolled, bySub),
    subjects: subjectStats(await levelSubjectCatalog(levelId), payment_lists),
  };
}

async function teacherReportPack(teacherId, month, { levelId, subjectId } = {}) {
  const { data: teacher, error } = await supabase
    .from('teachers')
    .select('id, full_name, phone')
    .eq('id', teacherId)
    .maybeSingle();
  if (error) errFrom(error);
  if (!teacher) errFrom({ message: 'Professeur introuvable' });
  const { data: assigns, error: assignErr } = await supabase
    .from('teacher_subjects')
    .select('level_id, subject_id')
    .eq('teacher_id', teacherId);
  if (assignErr) errFrom(assignErr);
  let rows = assigns || [];
  if (levelId) rows = rows.filter((r) => Number(r.level_id) === Number(levelId));
  if (subjectId) rows = rows.filter((r) => Number(r.subject_id) === Number(subjectId));
  const { data: levels } = await supabase.from('levels').select('id, name');
  const { data: subjects } = await supabase.from('subjects').select('id, name');
  const levelName = Object.fromEntries((levels || []).map((l) => [Number(l.id), l.name]));
  const subjectName = Object.fromEntries((subjects || []).map((s) => [Number(s.id), s.name]));
  const byLevel = new Map();
  for (const row of rows) {
    const lid = Number(row.level_id);
    if (!byLevel.has(lid)) byLevel.set(lid, []);
    byLevel.get(lid).push(row);
  }
  const sections = [];
  // Toutes les classes du prof chargées en même temps
  const loaded = await Promise.all(
    [...byLevel.keys()].map(async (lid) => {
      const { ctx, tracking } = await trackedClass(lid, month);
      const bySub = tracking ? await subjectLinesBySubscription(ctx) : null;
      return [lid, { ctx, tracking, bySub }];
    })
  );
  const loadedByLevel = new Map(loaded);
  for (const [lid, subjectRows] of byLevel) {
    const { tracking, bySub } = loadedByLevel.get(lid) || {};
    if (!tracking) continue;
    const students = withSubjectLines(tracking.students || [], bySub);
    for (const row of subjectRows) {
      const sid = Number(row.subject_id);
      const mine = students.filter((st) =>
        (st.subject_lines || []).some(
          (l) => Number(l.subject_id) === sid && Number(l.teacher_id) === Number(teacherId)
        )
      );
      sections.push({
        level_name: levelName[lid] || tracking.level?.name || 'Classe',
        subject_name: subjectName[sid] || `Matière ${sid}`,
        student_count: mine.filter((st) => !st.not_enrolled).length,
        payment_lists: splitTeacherStudents(mine),
      });
    }
  }
  sections.sort((a, b) =>
    `${a.level_name} ${a.subject_name}`.localeCompare(`${b.level_name} ${b.subject_name}`, 'fr')
  );
  const scope = sections.length === 1 && (levelId || subjectId) ? `${sections[0].level_name} — ${sections[0].subject_name}` : '';
  return { teacher, sections, scope_label: scope };
}

async function centerReportPack(month) {
  const { data: levels, error } = await supabase.from('levels').select('*').eq('is_active', 1);
  if (error) errFrom(error);
  const cycleOrder = { lycee: 0, college: 1, primaire: 2, independant: 3 };
  const sorted = [...(levels || [])].sort((a, b) => {
    const ca = cycleOrder[a.cycle] ?? 9;
    const cb = cycleOrder[b.cycle] ?? 9;
    if (ca !== cb) return ca - cb;
    return String(a.name || '').localeCompare(String(b.name || ''), 'fr');
  });
  const classes = [];
  const summary = { total_students: 0, paid_students: 0, unpaid_current: 0, overdue_over_month: 0 };
  const packs = await Promise.all(sorted.map((level) => classReportPack(level.id, month)));
  for (let k = 0; k < sorted.length; k += 1) {
    const level = sorted[k];
    const pack = packs[k];
    const total = pack.summary?.total_students ?? pack.summary?.total ?? 0;
    if (!total) continue;
    summary.total_students += Number(pack.summary?.total_students || 0);
    summary.paid_students += Number(pack.summary?.paid_students || 0);
    summary.unpaid_current += Number(pack.summary?.unpaid_current || 0);
    summary.overdue_over_month += Number(pack.summary?.overdue_over_month || 0);
    classes.push({
      level_name: pack.level?.name || level.name,
      summary: pack.summary,
      subjects: pack.subjects,
      payment_lists: pack.payment_lists,
      not_enrolled: pack.not_enrolled,
    });
  }
  return { summary, classes };
}

/** Remplace les matières d’une inscription active. Le prix mensuel est conservé et réparti. */
async function replaceSubscriptionSubjects(subscriptionId, subjectIds, totalPrice) {
  const { data: sub, error } = await supabase
    .from('subscriptions')
    .select('id, student_id, level_id, total_price, paid_amount, status')
    .eq('id', subscriptionId)
    .single();
  if (error) errFrom(error);
  if (sub.status !== 'active') errFrom({ message: 'Seul un abonnement actif peut être modifié' });
  const ids = [...new Set((subjectIds || []).map(Number))].filter(Boolean);
  if (!ids.length) errFrom({ message: 'Au moins une matière est requise' });
  const monthly = roundMoney(totalPrice != null && totalPrice !== '' ? totalPrice : sub.total_price);
  const { data: previous } = await supabase
    .from('subscription_subjects')
    .select('subject_id')
    .eq('subscription_id', subscriptionId);
  const splits = await rpc('gsm_compute_splits', {
    p_level_id: Number(sub.level_id),
    p_subject_ids: ids,
    p_monthly_price: monthly,
  });
  await restMinimal(`subscription_subjects?subscription_id=eq.${subscriptionId}`, 'DELETE');
  const rows = (splits || []).map((sp) => ({
    subscription_id: subscriptionId,
    subject_id: sp.subject_id,
    teacher_id: sp.teacher_id,
    subject_amount: sp.subject_amount,
    teacher_percentage: sp.teacher_percentage,
    teacher_amount: sp.teacher_amount,
    school_amount: sp.school_amount,
    remuneration_mode: sp.remuneration_mode || 'percentage',
    fixed_amount_per_student: sp.fixed_amount_per_student ?? null,
  }));
  if (rows.length) await restMinimal('subscription_subjects', 'POST', rows);
  const paid = Number(sub.paid_amount || 0);
  const { error: upErr } = await supabase
    .from('subscriptions')
    .update({
      total_price: monthly,
      remaining_amount: roundMoney(Math.max(0, monthly - paid)),
    })
    .eq('id', subscriptionId);
  if (upErr) errFrom(upErr);
  const today = new Date().toISOString().slice(0, 10);
  const removed = (previous || []).map((r) => Number(r.subject_id)).filter((id) => !ids.includes(id));
  for (const subjectId of ids) {
    await supabase.from('student_subject_history').upsert(
      {
        student_id: sub.student_id,
        subject_id: subjectId,
        level_id: sub.level_id,
        status: 'active',
        started_at: today,
        ended_at: null,
      },
      { onConflict: 'student_id,subject_id,level_id' }
    );
  }
  for (const subjectId of removed) {
    await supabase
      .from('student_subject_history')
      .update({ status: 'stopped', ended_at: today })
      .eq('student_id', sub.student_id)
      .eq('subject_id', subjectId)
      .eq('level_id', sub.level_id);
  }
  return { ok: true, subject_ids: ids, total_price: monthly };
}

async function buildSecretaryLevelPayload(levelId, month, subjectId = null) {
  const { ctx, tracking } = await trackedClass(levelId, month, subjectId);
  if (!tracking) return null;
  const bySub = await subjectLinesBySubscription(ctx);
  const lists = tracking.payment_lists || {};
  tracking.payment_lists = {
    paid: withSubjectLines(lists.paid, bySub),
    unpaid: withSubjectLines(lists.unpaid, bySub),
    overdue_over_month: withSubjectLines(lists.overdue_over_month, bySub),
  };
  tracking.not_enrolled = withSubjectLines(tracking.not_enrolled, bySub);
  const students = mapSecretaryClassStudents(tracking);
  return {
    level: tracking.level,
    month: tracking.month,
    summary: {
      ...tracking.summary,
      total: tracking.summary.total ?? tracking.summary.total_students ?? students.length,
      paid: tracking.summary.paid ?? tracking.summary.paid_students ?? 0,
      unpaid: tracking.summary.unpaid ?? tracking.summary.unpaid_students ?? 0,
      late: tracking.summary.late ?? tracking.summary.overdue_over_month ?? 0,
      unpaid_current: tracking.summary.unpaid_current ?? 0,
      overdue_over_month: tracking.summary.overdue_over_month ?? 0,
      remaining_to_collect: roundMoney(tracking.summary.remaining_to_collect),
      no_subscription: tracking.summary.no_subscription ?? (tracking.not_enrolled || []).length,
    },
    payment_lists: tracking.payment_lists,
    not_enrolled: tracking.not_enrolled || [],
    students,
  };
}

/** Détail classe admin (liste hub Élèves). */
async function buildAdminLevelDetail(levelId, month = null) {
  const { ctx, tracking } = await trackedClass(levelId, month || new Date().toISOString().slice(0, 7));
  const level = ctx.level || tracking?.level;
  if (!level) return null;

  const byTrack = Object.fromEntries((tracking?.students || []).map((s) => [Number(s.student_id), s]));
  const subjectNameBySub = {};
  const { data: subjRows } = await supabase
    .from('subscription_subjects')
    .select('subscription_id, subjects(name)')
    .in(
      'subscription_id',
      (ctx.subscriptions || []).map((s) => s.id).concat([0])
    );
  for (const row of subjRows || []) {
    if (!subjectNameBySub[row.subscription_id]) subjectNameBySub[row.subscription_id] = [];
    if (row.subjects?.name) subjectNameBySub[row.subscription_id].push(row.subjects.name);
  }

  const students = (ctx.students || [])
    .filter((s) => s.status === 'active' && Number(s.level_id) === Number(levelId))
    .map((s) => {
      const tr = byTrack[s.id];
      const sub = (ctx.subscriptions || []).find((x) => Number(x.student_id) === Number(s.id) && x.status === 'active');
      return {
        ...s,
        id: s.id,
        full_name: s.full_name,
        level_name: level.name,
        active_subscription_id: sub?.id || tr?.subscription_id || null,
        subscription_total: sub?.total_price ?? tr?.monthly_price ?? null,
        subscription_payment_status: tr?.not_enrolled
          ? null
          : tr?.payment_status || sub?.payment_status || null,
        subscription_due: tr?.due_date || sub?.due_date || null,
        subject_names: sub ? (subjectNameBySub[sub.id] || []).join(', ') : null,
      };
    })
    .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name), 'fr'));

  let paid = 0;
  let late = 0;
  let watch = 0;
  let noSub = 0;
  for (const s of students) {
    if (!s.active_subscription_id) {
      noSub += 1;
      continue;
    }
    const st = s.subscription_payment_status;
    if (st === 'paye') paid += 1;
    else if (st === 'en_retard') late += 1;
    else watch += 1;
  }

  const { data: levelSubjects } = await supabase
    .from('level_subjects')
    .select('subjects(name)')
    .eq('level_id', levelId);
  const subjects = (levelSubjects || []).map((r) => r.subjects?.name).filter(Boolean);
  const { count: teachersCount } = await supabase
    .from('teacher_subjects')
    .select('teacher_id', { count: 'exact', head: true })
    .eq('level_id', levelId);

  return {
    level: { id: level.id, name: level.name, cycle: cycleKeyOf(level) },
    summary: {
      total: students.length,
      paid,
      late,
      watch,
      no_subscription: noSub,
    },
    subjects,
    teachers_count: teachersCount || 0,
    students,
    payment_lists: tracking?.payment_lists,
    not_enrolled: tracking?.not_enrolled || [],
  };
}

async function buildSecretaryPaymentsOverview(month) {
  const m = String(month || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const { data: levels, error } = await supabase.from('levels').select('*').eq('is_active', 1);
  if (error) errFrom(error);
  const cycles = { lycee: [], college: [], primaire: [], independant: [] };
  const summary = {
    students_total: 0,
    students_paid: 0,
    students_unpaid: 0,
    students_late: 0,
    expected_total: 0,
    collected_total: 0,
    remaining_total: 0,
    collection_rate: 0,
  };

  // Toutes les classes chargées en même temps (avant : l'une après l'autre)
  const trackedAll = await Promise.all(
    (levels || []).map((level) => trackedClass(level.id, m).catch(() => ({ tracking: null })))
  );
  for (let li = 0; li < (levels || []).length; li += 1) {
    const level = levels[li];
    const { tracking } = trackedAll[li] || {};
    if (!tracking) continue;
    const total = tracking.summary.total ?? 0;
    if (total === 0 && cycleKeyOf(level) !== 'independant') continue;

    const expected = roundMoney(
      (tracking.students || [])
        .filter((s) => !s.not_enrolled)
        .reduce((acc, st) => acc + roundMoney(st.expected_this_month), 0)
    );
    const collected = roundMoney(
      (tracking.students || []).reduce((acc, st) => acc + roundMoney(st.paid_this_month), 0)
    );
    const remaining = roundMoney(tracking.summary.remaining_to_collect);
    const row = {
      level_id: level.id,
      level_name: level.name,
      cycle: cycleKeyOf(level),
      total_students: total,
      paid_students: tracking.summary.paid ?? 0,
      late_students: tracking.summary.late ?? 0,
      unpaid_students: tracking.summary.unpaid ?? 0,
      expected_total: expected,
      collected_total: collected,
      remaining_total: remaining,
    };
    const key = row.cycle;
    if (cycles[key]) cycles[key].push(row);
    summary.students_total += row.total_students;
    summary.students_paid += row.paid_students;
    summary.students_unpaid += row.unpaid_students;
    summary.students_late += row.late_students;
    summary.expected_total += expected;
    summary.collected_total += collected;
    summary.remaining_total += remaining;
  }

  summary.expected_total = roundMoney(summary.expected_total);
  summary.collected_total = roundMoney(summary.collected_total);
  summary.remaining_total = roundMoney(summary.remaining_total);
  summary.collection_rate = summary.expected_total
    ? Math.round((summary.collected_total / summary.expected_total) * 100)
    : 0;

  return { month: m, summary, cycles };
}

/** Vue cycles / niveaux attendue par les pages Élèves admin + secrétaire. */
async function buildStudentsOverviewPayload() {
  const { data: levels, error: levErr } = await supabase.from('levels').select('*').eq('is_active', 1);
  if (levErr) errFrom(levErr);
  const { data: students, error: stuErr } = await supabase
    .from('students')
    .select('id, level_id, status, enrollment_date, created_at')
    .eq('status', 'active');
  if (stuErr) errFrom(stuErr);
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const countMap = {};
  for (const s of students || []) {
    const lid = Number(s.level_id);
    if (!countMap[lid]) countMap[lid] = { student_count: 0 };
    countMap[lid].student_count += 1;
  }
  const cycleOrder = ['lycee', 'college', 'primaire_communication'];
  const cycleLabels = {
    lycee: 'Lycée',
    college: 'Collège',
    primaire_communication: 'Primaire et Communication',
  };
  const mapLevelToOverviewCycle = (l) => {
    if (l.cycle === 'primaire' || l.cycle === 'independant' || /communication/i.test(l.name || '')) {
      return 'primaire_communication';
    }
    return l.cycle;
  };
  const cycles = cycleOrder
    .map((cycleId) => {
      const cycleLevels = (levels || [])
        .filter((l) => mapLevelToOverviewCycle(l) === cycleId)
        .map((lev) => ({
          id: lev.id,
          name: lev.name,
          cycle: lev.cycle,
          student_count: countMap[lev.id]?.student_count || 0,
          overdue_count: 0,
        }));
      return {
        id: cycleId,
        label: cycleLabels[cycleId],
        student_count: cycleLevels.reduce((sum, l) => sum + l.student_count, 0),
        level_count: cycleLevels.length,
        levels: cycleLevels,
      };
    })
    .filter((c) => c.level_count > 0);
  const enrolledThisMonth = (students || []).filter((s) => {
    const d = String(s.enrollment_date || s.created_at || '').slice(0, 10);
    return d >= monthStart;
  }).length;
  return {
    total_active: (students || []).length,
    enrolled_this_month: enrolledThisMonth,
    overdue_count: 0,
    active_classes: (levels || []).filter((l) => (countMap[l.id]?.student_count || 0) > 0).length,
    cycles,
  };
}

/** Fiche prof : mêmes lignes que la vue matière (encaissé + part), jamais un total sans détail. */
async function teacherMonthPack(teacherId, month, fin) {
  const { data: levelSubjectRows, error } = await supabase
    .from('level_subjects')
    .select('level_id, subject_id, subjects(name)')
    .limit(500);
  if (error) errFrom(error);
  const names = Object.fromEntries((fin.subjects || []).map((s) => [Number(s.id), s.name]));
  const levels = fin.levels || [];
  const levelIds = [
    ...new Set(
      (fin.teacher_subjects || [])
        .filter((a) => Number(a.teacher_id) === Number(teacherId))
        .map((a) => Number(a.level_id))
    ),
  ];
  const byLevelSubject = new Map();
  for (const levelId of levelIds) {
    const levelSubjects = (levelSubjectRows || [])
      .filter((ls) => Number(ls.level_id) === levelId)
      .map((ls) => ({
        subject_id: Number(ls.subject_id || ls.subjects?.id),
        subject_name: ls.subjects?.name || names[Number(ls.subject_id)] || `Matière ${ls.subject_id}`,
      }));
    const breakdown = buildLevelSubjectBreakdown({ levelId, month, fin, levelSubjects });
    for (const subject of breakdown.subjects) {
      if (Number(subject.teacher_id) !== Number(teacherId)) continue;
      byLevelSubject.set(`${levelId}:${subject.subject_id}`, subject);
    }
  }
  const studentsById = Object.fromEntries((fin.students || []).map((s) => [Number(s.id), s]));
  const assignments = [];
  const rows = [];
  const studentIds = new Set();
  for (const [key, subject] of byLevelSubject) {
    const levelId = Number(key.split(':')[0]);
    const level = levels.find((l) => Number(l.id) === levelId);
    assignments.push({
      level_id: levelId,
      subject_id: subject.subject_id,
      level_name: level?.name || '—',
      subject_name: subject.subject_name,
      remuneration_label: subject.remuneration_label,
      percentage: subject.teacher_percentage,
      student_count: subject.enrolled_count,
      paid_student_count: subject.paid_count,
      collected: subject.collected_amount,
      teacher_share: subject.teacher_share,
    });
    for (const st of subject.students || []) {
      const stu = studentsById[Number(st.student_id)] || {};
      studentIds.add(Number(st.student_id));
      rows.push({
        student_id: st.student_id,
        full_name: st.full_name,
        student_phone: stu.student_phone || null,
        parent_phone: stu.parent_phone || null,
        level_id: levelId,
        level_name: level?.name || '—',
        cycle: level?.cycle || null,
        subject_id: subject.subject_id,
        subject_name: subject.subject_name,
        paid_amount: st.paid_amount,
        teacher_share: st.teacher_share,
        remaining_amount: st.amount_due,
        due_date: st.due_date,
        payment_status: st.bucket === 'paid' ? (st.amount_due > 0.02 ? 'partiel' : 'paye') : 'non_paye',
        status: stu.status || 'active',
      });
    }
  }
  return {
    assignments,
    rows,
    studentIds,
    collected: roundMoney(assignments.reduce((s, a) => s + Number(a.collected || 0), 0)),
    teacher_share: roundMoney(assignments.reduce((s, a) => s + Number(a.teacher_share || 0), 0)),
  };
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
  if (method !== 'GET' && method !== 'HEAD') {
    clearApiCache();
  }
  if (method !== 'GET' && method !== 'HEAD' && pathname !== '/auth/change-password') {
    const role = (await meRole())?.role;
    if (role === 'ASSOCIE') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });
  }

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
  if (pathname === '/dashboard') {
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    // Toutes les lectures indépendantes partent en même temps (au lieu d'une par une).
    const [dash, enrolledRes, levelsRes, activeRes, user, regFees, chargesRes, followUp] = await Promise.all([
      rpc('gsm_dashboard'),
      supabase
        .from('students')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'active')
        .gte('enrollment_date', `${month}-01`),
      supabase.from('levels').select('id, name').eq('is_active', 1),
      supabase.from('students').select('level_id').eq('status', 'active'),
      meRole(),
      fetchRegistrationFeesForMonth(month).catch(() => ({
        total: 0,
        count: 0,
        byStudent: {},
        paidEverByStudent: {},
      })),
      supabase
        .from('charges')
        .select('amount')
        .gte('charge_date', `${month}-01`)
        .lte('charge_date', `${month}-31`),
      loadFollowUp().catch(() => null),
    ]);
    const enrolledThisMonth = enrolledRes.count;
    const levels = levelsRes.data;
    const activeStudentsRows = activeRes.data;
    const chargeRows = chargesRes.data;
    const byLevelStudents = (levels || []).map((l) => ({
      level_name: l.name,
      count: (activeStudentsRows || []).filter((s) => Number(s.level_id) === Number(l.id)).length,
    }));
    const activeStudents = dash.activeStudents ?? (activeStudentsRows || []).length;
    const amountToday = dash.amountToday ?? 0;
    const paymentsTodayCount = dash.paymentsToday ?? 0;
    const role = user?.role;
    let courseCollectedMonth = amountToday;
    let teacherShareMonth = 0;
    let payrollStats = { active_teachers: 0, total_to_pay: 0, teachers_paid: 0 };
    if (role === 'ADMIN' || role === 'ASSOCIE') {
      const fin = await adminFinance(month);
      const payroll = getTeacherPaymentSummary(month, payrollCtxFromFinance(fin));
      const subsById = indexBy(fin.subscriptions || [], 'id');
      const studentsById = indexBy(fin.students || [], 'id');
      courseCollectedMonth = roundMoney(
        (fin.payments || []).reduce((s, p) => {
          const sub = subsById[p.subscription_id];
          if (!sub || (sub.status && sub.status !== 'active')) return s;
          const stu = studentsById[sub.student_id];
          if (stu && stu.status && stu.status !== 'active') return s;
          return s + Number(p.amount || 0);
        }, 0)
      );
      teacherShareMonth = roundMoney(
        (payroll.rows || []).reduce((s, r) => s + Number(r.teacher_share || 0), 0)
      );
      payrollStats = payroll.stats || payrollStats;
    }
    const totalsWithFees = computeMonthTotalsWithFees({
      courseCollected: courseCollectedMonth,
      teacherShare: teacherShareMonth,
      registrationFeesTotal: regFees.total || 0,
    });
    const chargesMonth = roundMoney(
      (chargeRows || []).reduce((acc, c) => acc + Number(c.amount || 0), 0)
    );
    return {
      ...dash,
      role,
      activeStudents,
      paymentsToday: amountToday,
      paymentsTodayAmount: amountToday,
      paymentsTodayCount,
      monthCollected: totalsWithFees.monthCollected,
      monthCollectedCourses: totalsWithFees.courseCollected,
      registrationFeesMonth: totalsWithFees.registrationFeesTotal,
      registrationFeesCount: regFees.count || 0,
      chargesMonth,
      enrolledThisMonth: enrolledThisMonth ?? 0,
      departedThisMonth: 0,
      remainingToCollect: 0,
      lateCount: followUp?.counts.late ?? dash.overdue ?? 0,
      dueTodayCount: followUp?.counts.today ?? dash.dueToday ?? 0,
      estimatedSchoolShareMonth: totalsWithFees.schoolShare,
      estimatedTeacherShareMonth: totalsWithFees.teacherShare,
      teacherPayroll: payrollStats,
      dailyCollections: [],
      byLevelStudents,
    };
  }
  // —— Tableau de bord du propriétaire ——
  if (pathname === '/owner/dashboard') {
    const user = await meRole();
    if (!['PROPRIETAIRE', 'ADMIN', 'ASSOCIE'].includes(user.role)) errFrom({ message: 'Réservé à la direction', code: '42501' });
    const now = new Date();
    const ma = new Date(now.toLocaleString('en-US', { timeZone: 'Africa/Casablanca' }));
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = iso(ma);
    const y = new Date(ma);
    y.setDate(y.getDate() - 1);
    const yesterday = iso(y);
    const month = today.slice(0, 7);
    const monthStart = `${month}-01`;
    const from = yesterday < monthStart ? yesterday : monthStart;
    const [cash, fin] = await Promise.all([
      rpc('gsm_owner_cash', { p_from: from, p_to: today }),
      adminFinance(month),
    ]);
    const board = buildSalaryBoard(month, payrollCtxFromFinance(fin));
    return {
      today,
      yesterday,
      month,
      monthStart,
      name: user.name,
      days: { today: dayCash(cash, today), yesterday: dayCash(cash, yesterday) },
      monthly: monthSummary(cash, month, board),
      team: teamCards(board, fin),
    };
  }
  if (pathname === '/dashboard/by-level') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    // Même mois que l'accueil → une seule requête partagée (cache).
    const fin = await adminFinance(query.month || new Date().toISOString().slice(0, 7));
    const levels = fin.levels || [];
    const students = (fin.students || []).filter((s) => s.status === 'active');
    const payments = fin.payments || [];
    const byLevel = levels.map((l) => {
      const ids = new Set(students.filter((s) => Number(s.level_id) === Number(l.id)).map((s) => s.id));
      const total = payments.filter((p) => ids.has(p.student_id)).reduce((a, p) => a + Number(p.amount || 0), 0);
      return {
        level_name: l.name,
        total,
        student_count: ids.size,
      };
    });
    return { byLevel };
  }
  if (pathname === '/dashboard/late-students') {
    const follow = await loadFollowUp();
    return { students: follow.claim };
  }
  if (pathname === '/dashboard/student-evolution') {
    const range = query.range || '6m';
    const months = range === 'year' || range === '12m' ? 12 : range === 'quarter' ? 3 : range === 'month' ? 1 : 6;
    const { data, error } = await supabase
      .from('students')
      .select('id, created_at, enrollment_date, status, cycle')
      .order('id');
    if (error) errFrom(error);
    let rows = data || [];
    if (query.cycle) rows = rows.filter((s) => s.cycle === query.cycle);
    const points = [];
    const now = new Date();
    for (let i = months - 1; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const count = rows.filter((s) => {
        const start = String(s.enrollment_date || s.created_at || '').slice(0, 7);
        return start && start <= period && s.status === 'active';
      }).length;
      points.push({ period, count });
    }
    const delta = points.length >= 2 ? points[points.length - 1].count - points[points.length - 2].count : 0;
    const prev = points.length >= 2 ? points[points.length - 2].count : 0;
    const delta_pct = prev ? Math.round((delta / prev) * 100) : 0;
    return { range, points, delta, delta_pct };
  }

  // —— Alerts ——
  if (pathname === '/alerts/count') {
    const follow = await loadFollowUp();
    return { count: follow.counts.late };
  }
  if (pathname === '/alerts') {
    const follow = await loadFollowUp();
    if (query.status === 'due_today') {
      return { items: follow.today, alerts: follow.today, counts: follow.counts };
    }
    if (query.status === 'overdue') {
      return { items: follow.claim, alerts: follow.claim, overdue: follow.claim, counts: follow.counts };
    }
    const alerts = [...follow.claim, ...follow.today, ...follow.upcoming];
    return { items: alerts, alerts, overdue: follow.claim, counts: follow.counts };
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
  if (pathname === '/enrollment/pack-prices') {
    const { data, error } = await supabase.from('settings').select('key, value').like('key', 'pricing.pack%');
    if (error) errFrom(error);
    const packs = {};
    for (const r of data || []) packs[String(r.key).replace(/^pricing\./, '')] = Number(r.value);
    return { packs };
  }
  if (pathname === '/enrollment/suggest-pack') {
    const { data: packs, error } = await supabase.from('pricing_packs').select('*').eq('is_active', 1);
    if (error) errFrom(error);
    const count = String(query.subject_ids || '')
      .split(',')
      .map(Number)
      .filter(Boolean).length;
    const packKey = count >= 3 ? 'pack3' : count === 2 ? 'pack2' : count === 1 ? 'pack1' : null;
    const { data: settings } = await supabase.from('settings').select('key, value').like('key', 'pricing.pack%');
    const priceMap = {};
    for (const r of settings || []) priceMap[String(r.key).replace(/^pricing\./, '')] = Number(r.value);
    return {
      suggested_price: packKey ? priceMap[packKey] ?? null : null,
      pack: packs?.[0] || null,
    };
  }

  // —— Students ——
  if (pathname === '/students/enrollment' && method === 'POST') {
    const payload = {
      ...body,
      total_price: body.total_price ?? body.monthly_price,
      enrollment_date: body.enrollment_date || body.start_date,
      collect_payment: body.collect_payment !== false,
    };
    const res = await rpc('gsm_enroll_student', { payload });
    const preview = res?.preview || null;
    const collected = Boolean(res?.payment_id);
    return {
      ...res,
      payment_preview: preview,
      next_due_date: preview?.nextDueDate ?? null,
      payment_collected: collected,
      payment_status: collected ? 'paye' : 'non_paye',
      first_payment: collected
        ? {
            payment_id: res.payment_id,
            receipt_number: res.receipt_number,
            amount: roundMoney(preview?.amountDueToday ?? 0),
          }
        : null,
    };
  }
  if (pathname === '/students/check-phone') {
    const phone = String(query.phone || '').replace(/\D/g, '');
    if (!phone) return { exists: false };
    const { data, error } = await supabase.from('students').select('id, full_name, student_phone').neq('status', 'archive');
    if (error) errFrom(error);
    const hit = (data || []).find((s) => String(s.student_phone || '').replace(/\D/g, '').endsWith(phone.slice(-9)));
    return hit ? { exists: true, student: hit } : { exists: false };
  }
  if (pathname === '/students/stats') {
    const dash = await rpc('gsm_dashboard');
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const { count: enrolledMonth } = await supabase
      .from('students')
      .select('id', { count: 'exact', head: true })
      .gte('enrollment_date', `${month}-01`)
      .lte('enrollment_date', today);
    return {
      active_students: dash.activeStudents ?? 0,
      enrolled_this_month: enrolledMonth ?? 0,
      overdue_subscriptions: dash.overdue ?? 0,
      payments_today_total: dash.amountToday ?? 0,
      payments_today_count: dash.paymentsToday ?? 0,
      due_today: dash.dueToday ?? 0,
    };
  }
  if (pathname === '/students/overview') {
    const user = await meRole();
    if (user.role !== 'ADMIN' && user.role !== 'ASSOCIE') {
      errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    }
    return buildStudentsOverviewPayload();
  }
  if (pathname.startsWith('/students/level/')) {
    const levelId = Number(parts[2]);
    const detail = await buildAdminLevelDetail(levelId, query.month || null);
    if (!detail) errFrom({ message: 'Classe introuvable' });
    return detail;
  }
  // Liste légère (nom + classe) pour choisir un élève (création de compte élève)
  if (pathname === '/students/light' && method === 'GET') {
    const { data, error } = await supabase
      .from('students')
      .select('id, full_name, status, levels(name)')
      .neq('status', 'archive')
      .order('full_name', { ascending: true });
    if (error) errFrom(error);
    return { students: (data || []).map((s) => ({ id: s.id, full_name: s.full_name, status: s.status, level_name: s.levels?.name || '' })) };
  }
  if (pathname === '/students' && method === 'GET') {
    let q = supabase
      .from('students')
      .select('*, levels(name)')
      .order('created_at', { ascending: false });
    if (query.q) q = q.or(`full_name.ilike.%${query.q}%,student_phone.ilike.%${query.q}%,parent_phone.ilike.%${query.q}%`);
    if (query.level_id) q = q.eq('level_id', Number(query.level_id));
    if (query.status) q = q.eq('status', query.status);
    else q = q.neq('status', 'archive');
    const { data, error } = await q;
    if (error) errFrom(error);
    const studentsRaw = data || [];
    const ids = studentsRaw.map((s) => s.id);
    const bySub = {};
    const bySubjects = {};
    const byLastPay = {};
    if (ids.length) {
      const { data: subs } = await supabase
        .from('subscriptions')
        .select('id, student_id, total_price, due_date, payment_status, status')
        .in('student_id', ids)
        .eq('status', 'active');
      const subIds = [];
      for (const s of subs || []) {
        bySub[s.student_id] = s;
        subIds.push(s.id);
      }
      if (subIds.length) {
        const { data: ss } = await supabase
          .from('subscription_subjects')
          .select('subscription_id, subjects(name)')
          .in('subscription_id', subIds);
        for (const row of ss || []) {
          const sid = (subs || []).find((x) => x.id === row.subscription_id)?.student_id;
          if (!sid) continue;
          if (!bySubjects[sid]) bySubjects[sid] = [];
          if (row.subjects?.name) bySubjects[sid].push(row.subjects.name);
        }
      }
      const { data: pays } = await supabase
        .from('payments')
        .select('student_id, payment_date')
        .in('student_id', ids)
        .order('payment_date', { ascending: false });
      for (const p of pays || []) {
        if (!byLastPay[p.student_id]) byLastPay[p.student_id] = p.payment_date;
      }
    }
    let students = studentsRaw.map((s) => {
      const sub = bySub[s.id];
      return {
        ...s,
        level_name: s.levels?.name || null,
        subject_names: (bySubjects[s.id] || []).join(', '),
        subscription_total: sub?.total_price ?? null,
        subscription_due: sub?.due_date ?? null,
        subscription_payment_status: sub?.payment_status ?? null,
        last_payment_date: byLastPay[s.id] || null,
      };
    });
    if (query.payment_status) {
      students = students.filter((st) => {
        const ps = st.subscription_payment_status || 'non_paye';
        if (query.payment_status === 'paye') return ps === 'paye';
        if (query.payment_status === 'partiel') return ps === 'partiel';
        if (query.payment_status === 'non_paye' || query.payment_status === 'impaye') return ps !== 'paye';
        return true;
      });
    }
    return { students };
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
      await applyDueSubjectChanges();
      // Colonne-level grants: jamais select('*') sur subscriptions (discount masqué).
      const SUB_COLS =
        'id, student_id, level_id, total_price, paid_amount, remaining_amount, start_date, due_date, status, payment_status, payment_method, notes, created_by, created_at, billing_rule, first_payment_override, billing_period_start, month_expected, levels(name)';
      const { data: studentRow, error } = await supabase
        .from('students')
        .select('*, levels(name)')
        .eq('id', id)
        .single();
      if (error) errFrom(error);
      const student = {
        ...studentRow,
        level_name: studentRow.levels?.name || studentRow.level_name || null,
        levels: undefined,
      };
      const { data: subs, error: subErr } = await supabase
        .from('subscriptions')
        .select(SUB_COLS)
        .eq('student_id', id)
        .order('created_at', { ascending: false });
      if (subErr) errFrom(subErr);
      const user = await meRole();
      const enriched = [];
      for (const sub of subs || []) {
        let lines = [];
        if (user.role === 'ADMIN') {
          lines = (await rpc('gsm_subscription_subjects_admin', { p_subscription_id: sub.id })) || [];
        } else {
          const { data, error: ssErr } = await supabase
            .from('subscription_subjects')
            .select('id, subscription_id, subject_id, teacher_id, subject_amount, subjects(name), teachers(full_name)')
            .eq('subscription_id', sub.id);
          if (ssErr) errFrom(ssErr);
          lines = (data || []).map((row) => ({
            ...row,
            subject_name: row.subjects?.name || row.subject_name || null,
            teacher_name: row.teachers?.full_name || row.teacher_name || null,
            subjects: undefined,
            teachers: undefined,
          }));
        }
        const { data: pays } = await supabase
          .from('payments')
          .select('*, receipts(receipt_number)')
          .eq('subscription_id', sub.id)
          .order('payment_date', { ascending: false });
        const payments = (pays || []).map((p) => ({
          ...p,
          receipt_number: Array.isArray(p.receipts)
            ? p.receipts[0]?.receipt_number
            : p.receipts?.receipt_number || p.receipt_number || null,
          receipts: undefined,
        }));
        enriched.push({
          ...sub,
          level_name: sub.levels?.name || null,
          levels: undefined,
          subject_lines: lines,
          payments,
        });
      }
      let subjectAnalysis;
      let retargeting;
      if (user.role === 'ADMIN') {
        // optionnel : pas de RPC d’analyse côté client pour l’instant
        subjectAnalysis = undefined;
        retargeting = undefined;
      }
      return { student, subscriptions: enriched, subjectAnalysis, retargeting };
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
      const { error: payErr } = await supabase.from('payments').delete().eq('student_id', id);
      if (payErr) errFrom(payErr);
      const { error: subErr } = await supabase.from('subscriptions').delete().eq('student_id', id);
      if (subErr && subErr.code !== '42501') errFrom(subErr);
      const { error } = await supabase.from('students').delete().eq('id', id);
      if (error) {
        const { error: archErr } = await supabase.from('students').update({ status: 'archive' }).eq('id', id);
        if (archErr) errFrom(error);
        await supabase.from('subscriptions').update({ status: 'cancelled' }).eq('student_id', id).eq('status', 'active');
        return { ok: true, archived: true };
      }
      return { ok: true };
    }
  }

  // —— Payments ——
  if (pathname === '/payments' && method === 'POST') {
    await applyDueSubjectChanges();
    if (body.student_id && Object.prototype.hasOwnProperty.call(body, 'student_phone')) {
      const phone = String(body.student_phone || '').trim();
      const { error } = await supabase
        .from('students')
        .update({ student_phone: phone || null })
        .eq('id', Number(body.student_id));
      if (error) errFrom(error);
    }
    if (body.subscription_id && body.monthly_price != null && body.monthly_price !== '') {
      const monthly = roundMoney(body.monthly_price);
      if (!(monthly > 0)) errFrom({ message: 'Prix invalide' });
      const { data: lines, error } = await supabase
        .from('subscription_subjects')
        .select('subject_id')
        .eq('subscription_id', Number(body.subscription_id));
      if (error) errFrom(error);
      const ids = [...new Set((lines || []).map((line) => Number(line.subject_id)).filter(Boolean))];
      if (ids.length) await replaceSubscriptionSubjects(Number(body.subscription_id), ids, monthly);
      else {
        const { error: upErr } = await supabase
          .from('subscriptions')
          .update({ total_price: monthly })
          .eq('id', Number(body.subscription_id));
        if (upErr) errFrom(upErr);
      }
    }
    return rpc('gsm_record_payment', {
      payload: {
        subscription_id: body.subscription_id,
        amount: body.amount,
        payment_method: body.payment_method || 'especes',
        payment_date: body.payment_date,
        next_due_date: body.next_due_date,
      },
    });
  }
  if (pathname === '/payments/bulk' && method === 'POST') {
    const results = [];
    for (const item of body.payments || body.items || []) {
      results.push(await rpc('gsm_record_payment', { payload: item }));
    }
    return { ok: true, results };
  }
  if (pathname === '/payments' && method === 'GET') {
    let q = supabase
      .from('payments')
      .select('*, students(full_name), subscriptions(level_id, levels(name)), receipts(receipt_number)')
      .order('payment_date', { ascending: false })
      .order('id', { ascending: false })
      .limit(1000);
    if (query.from) q = q.gte('payment_date', query.from);
    if (query.to) q = q.lte('payment_date', query.to);
    if (query.student_id) q = q.eq('student_id', Number(query.student_id));
    const { data, error } = await q;
    if (error) errFrom(error);
    const needle = String(query.q || '').trim().toLowerCase();
    const payments = (data || [])
      .map((p) => ({
        ...p,
        student_name: p.students?.full_name || null,
        level_name: p.subscriptions?.levels?.name || null,
        receipt_number: Array.isArray(p.receipts) ? p.receipts[0]?.receipt_number || null : p.receipts?.receipt_number || null,
        students: undefined,
        subscriptions: undefined,
        receipts: undefined,
      }))
      .filter((p) => !needle || String(p.student_name || '').toLowerCase().includes(needle));
    return { payments };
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
  // —— Pourcentages des professeurs (administration et secrétaire) ——
  if (parts[0] === 'subscriptions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'teacher-rates' && method === 'GET') {
    const user = await meRole();
    if (user.role !== 'ADMIN' && user.role !== 'SECRETAIRE') errFrom({ message: 'Réservé à l’administration et au secrétariat', code: '42501' });
    const { data, error } = await supabase.rpc('gsm_teacher_rates_for_subscription', { p_subscription_id: Number(parts[1]) });
    if (error) {
      if (/gsm_teacher_rates_for_subscription|PGRST202|42883|teacher_rate_changes/.test(`${error.message} ${error.code}`)) {
        return { unavailable: true, lines: [] };
      }
      errFrom(error);
    }
    return data;
  }
  if (pathname === '/teacher-rates' && method === 'POST') {
    const user = await meRole();
    if (user.role !== 'ADMIN' && user.role !== 'SECRETAIRE') errFrom({ message: 'Réservé à l’administration et au secrétariat', code: '42501' });
    const res = await rpc('gsm_set_teacher_rate', {
      p_teacher_id: Number(body.teacher_id),
      p_level_id: Number(body.level_id),
      p_subject_id: Number(body.subject_id),
      p_percentage: body.percentage != null && body.percentage !== '' ? Number(body.percentage) : null,
      p_fixed_amount: body.fixed_amount != null && body.fixed_amount !== '' ? Number(body.fixed_amount) : null,
    });
    clearApiCache();
    return res;
  }

  if (parts[0] === 'subscriptions' && /^\d+$/.test(parts[1] || '')) {
    const sid = Number(parts[1]);
    if (method === 'GET' && (parts.length === 2 || parts[2] === 'detail')) {
      const { data: row, error } = await supabase
        .from('subscriptions')
        .select(
          'id, student_id, level_id, total_price, paid_amount, remaining_amount, start_date, due_date, status, payment_status, payment_method, notes, billing_rule, first_payment_override, billing_period_start, month_expected, students(full_name), levels(name)'
        )
        .eq('id', sid)
        .single();
      if (error) errFrom(error);
      const sub = {
        ...row,
        student_name: row.students?.full_name || null,
        level_name: row.levels?.name || null,
        students: undefined,
        levels: undefined,
      };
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
      return { ...sub, subscription: sub, subjects: subjects || [] };
    }
    if (method === 'PATCH') {
      const subjectIds = body?.subject_ids;
      const rest = { ...(body || {}) };
      delete rest.subject_ids;
      if (Array.isArray(subjectIds)) {
        // Une seule opération côté base : tout ou rien, reste du mois recalculé
        const { data: upd, error: updErr } = await supabase.rpc('gsm_update_subscription', {
          p_subscription_id: sid,
          p_subject_ids: subjectIds.map(Number),
          p_total_price: rest.total_price != null && rest.total_price !== '' ? Number(rest.total_price) : null,
        });
        if (updErr && /gsm_update_subscription|PGRST202|42883/.test(`${updErr.message} ${updErr.code}`)) {
          await replaceSubscriptionSubjects(sid, subjectIds, rest.total_price); // base pas encore migrée
        } else if (updErr) {
          errFrom(updErr);
        } else {
          clearApiCache();
          delete rest.total_price;
          const others = Object.keys(rest).filter((k) => rest[k] !== undefined);
          if (!others.length) return upd;
        }
        delete rest.total_price;
      }
      const fields = Object.keys(rest).filter((k) => rest[k] !== undefined);
      if (!fields.length) return { ok: true };
      const { data, error } = await supabase
        .from('subscriptions')
        .update(rest)
        .eq('id', sid)
        .select('id, student_id, level_id, total_price, paid_amount, remaining_amount, start_date, due_date, status, payment_status')
        .single();
      if (error) errFrom(error);
      return data;
    }
  }

  // —— Secretary ——
  if (pathname === '/secretary/students-overview') {
    return buildStudentsOverviewPayload();
  }
  if (pathname.startsWith('/secretary/levels/')) {
    const levelId = Number(parts[2]);
    const detail = await buildSecretaryLevelPayload(
      levelId,
      query.month || null,
      query.subject_id ? Number(query.subject_id) : null
    );
    if (!detail) errFrom({ message: 'Classe introuvable' });
    return detail;
  }
  if (pathname === '/secretary/payments-overview') {
    return buildSecretaryPaymentsOverview(query.month || new Date().toISOString().slice(0, 7));
  }
  if (pathname === '/secretary/call-list' && method === 'GET') {
    const follow = await loadFollowUp();
    return { today: follow.todayDate, count: follow.claim.length, students: follow.claim };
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
  // —— Avances aux profs (case des charges) ——
  if (parts[0] === 'teacher-advances') {
    if (method === 'GET') {
      const month = String(query.month || new Date().toISOString().slice(0, 7)).slice(0, 7);
      const [advances, fin] = await Promise.all([
        rpc('gsm_teacher_advances', { p_month: month }),
        payrollFinance(month).catch(() => null),
      ]);
      const list = Array.isArray(advances) ? advances : [];
      let teachers = [];
      if (fin) {
        const board = buildSalaryBoard(month, payrollCtxFromFinance(fin));
        const byId = new Map((board.cards || []).map((c) => [Number(c.teacher_id), c]));
        teachers = (fin.teachers || [])
          .filter((t) => !t.status || t.status === 'active')
          .map((t) => {
            const c = byId.get(Number(t.id));
            const salary = Math.round(Number(c?.amount || 0) * 100) / 100;
            const paid = Math.round(Number(c?.paid || 0) * 100) / 100;
            return { id: Number(t.id), name: t.full_name, salary, paid, remaining: Math.max(0, Math.round((salary - paid) * 100) / 100) };
          })
          .sort((a, b) => String(a.name).localeCompare(String(b.name), 'fr'));
      }
      const total = Math.round(list.reduce((a, x) => a + Number(x.amount || 0), 0) * 100) / 100;
      return { month, advances: list, total, count: list.length, teachers };
    }
    if (method === 'POST') {
      memo.clear?.();
      return rpc('gsm_record_teacher_advance', {
        p_teacher_id: Number(body.teacher_id),
        p_amount: Number(body.amount),
        p_date: body.date || null,
        p_note: body.note || null,
      });
    }
    if (method === 'DELETE' && parts[1]) {
      memo.clear?.();
      return rpc('gsm_delete_teacher_advance', { p_id: Number(parts[1]) });
    }
  }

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
      const teacher = (fin.teachers || []).find((t) => Number(t.id) === tid);
      if (!teacher) errFrom({ message: 'Professeur introuvable' });
      const pack = await teacherMonthPack(tid, month, fin);
      const paidOut = (fin.teacher_payments || [])
        .filter((tp) => Number(tp.teacher_id) === tid)
        .reduce((s, tp) => s + Number(tp.amount || 0), 0);
      const balance = roundMoney(pack.teacher_share - paidOut);
      const status = pack.teacher_share <= 0.02 || balance <= 0.02 ? 'paye' : paidOut > 0.02 ? 'partiel' : 'non_paye';
      return {
        teacher,
        period_start,
        period_end,
        assignments: pack.assignments,
        students: { total_distinct: pack.studentIds.size },
        finances: {
          collected: pack.collected,
          teacher_share: pack.teacher_share,
          paid: roundMoney(paidOut),
          balance,
          status,
        },
        payment_history: [],
        synthesis: pack.rows,
      };
    }
    if (parts[2] === 'students' || parts[2] === 'students.xlsx') {
      const month = query.month || new Date().toISOString().slice(0, 7);
      const fin = await adminFinance(month);
      const teacher = (fin.teachers || []).find((t) => Number(t.id) === tid);
      const pack = await teacherMonthPack(tid, month, fin);
      let students = pack.rows;
      if (query.pay_status === 'paye') students = students.filter((r) => r.payment_status === 'paye');
      else if (query.pay_status === 'non_paye') students = students.filter((r) => r.payment_status !== 'paye');
      else if (query.pay_status === 'partiel') students = students.filter((r) => r.payment_status === 'partiel');
      students = [...students].sort((a, b) => String(a.full_name).localeCompare(String(b.full_name), 'fr'));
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
      const paid = students.filter((r) => r.payment_status === 'paye');
      const unpaid = students.filter((r) => r.payment_status !== 'paye');
      return {
        teacher: teacher ? { id: teacher.id, full_name: teacher.full_name } : { id: tid },
        month,
        students,
        paid,
        unpaid,
        summary: {
          total: students.length,
          paid: paid.length,
          unpaid: unpaid.length,
          partial: students.filter((r) => r.payment_status === 'partiel').length,
        },
      };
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

  if (pathname === '/salaires' && method === 'GET') {
    const user = await meRole();
    if (user.role !== 'ADMIN' && user.role !== 'ASSOCIE') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const month = query.month || new Date().toISOString().slice(0, 7);
    const fin = await adminFinance(month);
    return buildSalaryBoard(month, payrollCtxFromFinance(fin));
  }

  // —— Teacher payments (ADMIN, lecture aussi pour l'associé) ——
  if (parts[0] === 'teacher-payments') {
    const user = await meRole();
    if (user.role !== 'ADMIN' && user.role !== 'ASSOCIE') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (user.role === 'ASSOCIE' && method !== 'GET') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });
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
      const { tracking } = await trackedClass(levelId, month, query.subject_id ? Number(query.subject_id) : null);
      const fin = await adminFinance(month);
      const { period_start, period_end } = monthToPeriod(month);
      const payrollCtx = payrollCtxFromFinance(fin);
      const payrollRows = teacherPayrollSynthesis(period_start, period_end, { level_id: levelId }, payrollCtx);
      const level = (fin.levels || []).find((l) => Number(l.id) === levelId) || tracking.level;
      const { data: levelSubjectRows, error: lsErr } = await supabase
        .from('level_subjects')
        .select('subject_id, subjects(id, name)')
        .eq('level_id', levelId);
      if (lsErr) errFrom(lsErr);
      const names = Object.fromEntries((fin.subjects || []).map((s) => [Number(s.id), s.name]));
      const breakdown = buildLevelSubjectBreakdown({
        levelId,
        month,
        fin,
        tracking,
        levelSubjects: (levelSubjectRows || []).map((ls) => ({
          subject_id: Number(ls.subject_id || ls.subjects?.id),
          subject_name: ls.subjects?.name || names[Number(ls.subject_id)] || `Matière ${ls.subject_id}`,
        })),
      });
      const subjects = breakdown.subjects;
      const collected_total = roundMoney(
        (tracking.students || []).reduce((s, x) => s + Number(x.paid_this_month || 0), 0)
      );
      const expected_total = roundMoney(
        (tracking.students || []).reduce((s, x) => s + Number(x.expected_this_month || 0), 0)
      );
      const teacher_share_total = roundMoney(subjects.reduce((s, x) => s + Number(x.teacher_share || 0), 0));
      const collection_rate = expected_total > 0.009 ? Math.round((collected_total / expected_total) * 100) : 0;
      return {
        level: { id: levelId, name: level?.name || tracking?.level?.name, cycle: level?.cycle || tracking?.level?.cycle },
        month,
        tracking,
        subjects,
        students: tracking.students || [],
        payment_lists: tracking.payment_lists,
        teacher_rows: payrollRows,
        expected_total,
        collected_total,
        summary: {
          ...(tracking.summary || {}),
          total_students: tracking.summary?.total ?? tracking.summary?.total_students ?? (tracking.students || []).length,
          collected_total,
          expected_total,
          remaining_total: roundMoney(tracking.summary?.remaining_to_collect),
          collection_rate,
          teacher_share_total,
          school_share_total: roundMoney(Math.max(0, collected_total - teacher_share_total)),
          subject_count: subjects.length,
          teacher_count: new Set(subjects.map((s) => s.teacher_id).filter(Boolean)).size,
        },
      };
    }
    if (parts[1] === 'levels-overview') {
      const fin = await adminFinance(query.month);
      const { data: levelSubjects, error: lsErr } = await supabase.from('level_subjects').select('level_id, subject_id');
      if (lsErr) errFrom(lsErr);
      const cycles = { lycee: [], college: [], primaire: [], independant: [] };
      const activeSubsByLevel = {};
      for (const sub of fin.subscriptions || []) {
        if (sub.status !== 'active') continue;
        const lid = Number(sub.level_id);
        if (!activeSubsByLevel[lid]) activeSubsByLevel[lid] = new Set();
        activeSubsByLevel[lid].add(Number(sub.student_id));
      }
      for (const l of (fin.levels || []).filter((x) => x.is_active !== 0 && x.is_active !== false)) {
        const subject_count = (levelSubjects || []).filter((ls) => Number(ls.level_id) === Number(l.id)).length;
        if (!subject_count) continue;
        const teacher_count = new Set(
          (fin.teacher_subjects || [])
            .filter((ts) => Number(ts.level_id) === Number(l.id) && ts.teacher_id != null)
            .map((ts) => Number(ts.teacher_id))
        ).size;
        const enrolledIds = activeSubsByLevel[Number(l.id)] || new Set();
        const student_count = (fin.students || []).filter(
          (s) => s.status === 'active' && enrolledIds.has(Number(s.id))
        ).length;
        const cycle = displayCycle(l);
        if (!cycles[cycle]) cycles[cycle] = [];
        cycles[cycle].push({
          level_id: l.id,
          level_name: l.name,
          cycle,
          subject_count,
          teacher_count,
          student_count,
        });
      }
      return { cycles };
    }
    if (parts[1] === 'monthly-overview') {
      return buildSecretaryPaymentsOverview(query.month);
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
      const pack = await classReportPack(levelId, month);
      const html = buildClassReportHtml({
        school_name: 'GSM Mohammedia',
        level: pack.level,
        period_label: formatMonthLabel(month),
        school_year: month.slice(0, 4),
        generated_at: new Date().toISOString().slice(0, 10),
        summary: pack.summary,
        payment_lists: pack.payment_lists,
        not_enrolled: pack.not_enrolled,
        subjects: pack.subjects,
      });
      const safeName = String(pack.level?.name || levelId).replace(/[^\wÀ-ÿ]+/g, '_');
      return { __html: html, filename: `GSM_classe_${safeName}_${month}.pdf` };
    }
    if (parts[1] === 'teacher') {
      const teacherId = Number(query.teacher_id);
      const month = query.month || new Date().toISOString().slice(0, 7);
      const levelId = query.level_id ? Number(query.level_id) : null;
      const subjectId = query.subject_id ? Number(query.subject_id) : null;
      const user = await meRole();
      if (user.role === 'PROPRIETAIRE') {
        // Propriétaire : fiche du prof (tous ses élèves par groupe + salaire) depuis les chiffres du mois
        const fin = await adminFinance(month);
        const board = buildSalaryBoard(month, payrollCtxFromFinance(fin));
        const card = (board.cards || []).find((c) => Number(c.teacher_id) === teacherId);
        const tname = (fin.teachers || []).find((t) => Number(t.id) === teacherId)?.full_name || card?.teacher_name || 'Professeur';
        const { groups, amount } = buildTeacherGroups(ownerTeacherSections(fin, teacherId), card?.lines || [], { paidOnly: true });
        const html = buildTeacherSalaryPdfHtml({
          teacherName: tname,
          periodLabel: formatMonthLabel(month),
          groups,
          salary: { amount, paid: Number(card?.paid || 0), remaining: Math.max(0, Math.round((amount - Number(card?.paid || 0)) * 100) / 100) },
        });
        return { __html: html, filename: `GSM_prof_${String(tname).replace(/[^\wÀ-ÿ]+/g, '_')}_${month}.pdf` };
      }
      const pack = await teacherReportPack(teacherId, month, { levelId, subjectId });
      const safeTeacher = String(pack.teacher.full_name || teacherId).replace(/[^\wÀ-ÿ]+/g, '_');
      // Fiche simple : tous ses élèves, groupe par groupe (classe — matière), et son salaire
      if (user.role === 'ADMIN' || user.role === 'ASSOCIE') {
        const fin = await adminFinance(month);
        const board = buildSalaryBoard(month, payrollCtxFromFinance(fin));
        const card = (board.cards || []).find((c) => Number(c.teacher_id) === teacherId);
        const scoped = !!(levelId || subjectId);
        const { groups, amount } = buildTeacherGroups(pack.sections || [], card?.lines || [], { scoped, paidOnly: true });
        const html = buildTeacherSalaryPdfHtml({
          teacherName: pack.teacher.full_name,
          periodLabel: formatMonthLabel(month) + (pack.scope_label ? ` · ${pack.scope_label}` : ''),
          groups,
          salary: {
            amount,
            paid: scoped ? 0 : Number(card?.paid || 0),
            remaining: scoped ? amount : Math.max(0, Math.round((amount - Number(card?.paid || 0)) * 100) / 100),
          },
        });
        return { __html: html, filename: `GSM_prof_${safeTeacher}_${month}.pdf` };
      }
      if (user.role === 'SECRETAIRE') {
        // Secrétaire : elle paie les profs → tous les élèves par groupe + le salaire exact
        let fin = null;
        try {
          fin = await payrollFinance(month);
        } catch {
          fin = null; // fonction pas encore installée : fiche avec les noms seulement
        }
        const scoped = !!(levelId || subjectId);
        let card = null;
        if (fin) {
          const board = buildSalaryBoard(month, payrollCtxFromFinance(fin));
          card = (board.cards || []).find((c) => Number(c.teacher_id) === teacherId) || null;
        }
        const { groups, amount } = buildTeacherGroups(pack.sections || [], fin ? card?.lines || [] : null, { scoped, paidOnly: true });
        const paid = scoped ? 0 : Number(card?.paid || 0);
        const html = buildTeacherSalaryPdfHtml({
          teacherName: pack.teacher.full_name,
          periodLabel: formatMonthLabel(month) + (pack.scope_label ? ` · ${pack.scope_label}` : ''),
          groups,
          salary: fin ? { amount, paid, remaining: Math.max(0, Math.round((amount - paid) * 100) / 100) } : null,
        });
        return { __html: html, filename: `GSM_prof_${safeTeacher}_${month}.pdf` };
      }
      const html = buildTeacherReportHtml({
        school_name: 'GSM Mohammedia',
        teacher: pack.teacher,
        period_label: formatMonthLabel(month),
        generated_at: new Date().toISOString().slice(0, 10),
        scope_label: pack.scope_label,
        sections: pack.sections,
      });
      const safeName = String(pack.teacher.full_name || teacherId).replace(/[^\wÀ-ÿ]+/g, '_');
      return { __html: html, filename: `GSM_prof_${safeName}_${month}.pdf` };
    }
    if (parts[1] === 'center') {
      const month = query.month || new Date().toISOString().slice(0, 7);
      const pack = await centerReportPack(month);
      const html = buildCenterReportHtml({
        school_name: 'GSM Mohammedia',
        period_label: formatMonthLabel(month),
        generated_at: new Date().toISOString().slice(0, 10),
        summary: pack.summary,
        classes: pack.classes,
      });
      return { __html: html, filename: `GSM_centre_${month}.pdf` };
    }
    if (parts[1] === 'student') {
      const id = Number(query.student_id);
      const detail = await supabaseApi(`/students/${id}/detail-full`, { method: 'GET' });
      const html = buildClassReportHtml({
        school_name: 'GSM Mohammedia',
        level: { name: detail.student?.full_name || detail.full_name || 'Élève' },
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
      const follow = await loadFollowUp();
      await downloadJsonSheet(
        'gsm-retards.xlsx',
        'Retards',
        follow.claim.map((s) => ({
          full_name: s.full_name,
          student_phone: s.student_phone || s.phone,
          remaining_amount: s.remaining_amount,
          due_date: s.due_date,
          days_late: s.days_late,
          payment_status: s.payment_status,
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
  // —— Espace élève : sa fiche (sans argent), son numéro et sa photo ——
  if (pathname === '/student/me' && method === 'GET') {
    const me = await rpc('gsm_student_me');
    return { ...me, photo_url: await studentPhotoUrl(me?.photo_path) };
  }
  if (pathname === '/student/contact' && method === 'POST') {
    const me = await rpc('gsm_student_update_contact', {
      p_phone: body.phone ?? null,
      p_photo_path: body.photo_path ?? null,
    });
    return { ...me, photo_url: await studentPhotoUrl(me?.photo_path) };
  }
  // —— Compte commun des élèves : chercher son nom, compléter numéro + photo ——
  if (pathname === '/kiosk/students' && method === 'GET') {
    return { students: (await rpc('gsm_kiosk_find_students', { p_q: String(query.q || '') })) || [] };
  }
  if (pathname === '/kiosk/fill' && method === 'POST') {
    return rpc('gsm_kiosk_fill', {
      p_student_id: Number(body.student_id),
      p_phone: body.phone || null,
      p_photo_path: body.photo_path || null,
    });
  }
  if (pathname === '/student/photo-url' && method === 'GET') {
    return { url: await studentPhotoUrl(query.path) };
  }

  if (pathname === '/users' && method === 'GET') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const { data, error } = await supabase.from('profiles').select('id, name, email, role, status, must_change_password, created_at, student_id');
    if (error) errFrom(error);
    return { users: (data || []).map((p) => ({ ...p, username: p.email })) };
  }
  if (pathname === '/users' && method === 'POST') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    if (body.role === 'ELEVE_COMMUN') {
      // Un seul compte pour tous les élèves (ils cherchent leur nom)
      const id = await rpc('gsm_create_student_kiosk_account', {
        p_email: String(body.email || body.username || '').trim(),
        p_password: String(body.password || ''),
      });
      return { id };
    }
    if (body.role === 'ELEVE') {
      // Compte élève : lié à une fiche élève, le nom vient de la fiche
      const id = await rpc('gsm_create_student_account', {
        p_student_id: Number(body.student_id),
        p_email: String(body.email || body.username || '').trim(),
        p_password: String(body.password || ''),
      });
      return { id };
    }
    if (!['SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE'].includes(body.role)) {
      errFrom({ message: 'Seuls les comptes secrétaire, associé, propriétaire ou élève peuvent être créés ici' });
    }
    const email = String(body.email || body.username || '').trim();
    const id = await rpc('gsm_create_staff_user', {
      p_email: email,
      p_password: String(body.password || ''),
      p_name: String(body.name || '').trim(),
      p_role: body.role,
    });
    return { id };
  }
  if (parts[0] === 'users' && parts[1] && method === 'PATCH') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const id = parts[1];
    const patch = {};
    if (body.name) patch.name = String(body.name).trim();
    if (body.status) patch.status = body.status;
    const { error } = await supabase.from('profiles').update(patch).eq('id', id).in('role', ['SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE', 'ELEVE']);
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
  if (pathname === '/students/codes') {
    return cached('studentCodes', 60000, async () => {
      const [{ data: st, error: e1 }, { data: lv, error: e2 }] = await Promise.all([
        supabase.from('students').select('id, level_id'),
        supabase.from('levels').select('id, name'),
      ]);
      if (e1) errFrom(e1);
      if (e2) errFrom(e2);
      const nameById = Object.fromEntries((lv || []).map((l) => [Number(l.id), l.name]));
      return {
        levels: Object.fromEntries((st || []).map((x) => [Number(x.id), nameById[Number(x.level_id)] || ''])),
      };
    });
  }
  if (pathname === '/search') {
    const q = String(query.q || '').trim();
    const codeId = parseStudentCode(q);
    let stQuery = supabase.from('students').select('id, full_name, student_phone, level_id');
    if (codeId != null) stQuery = stQuery.eq('id', codeId);
    else if (/^[\d\s+]{4,}$/.test(q)) stQuery = stQuery.or(`student_phone.ilike.%${q.replace(/\s/g, '')}%,parent_phone.ilike.%${q.replace(/\s/g, '')}%`);
    else stQuery = stQuery.ilike('full_name', `%${q}%`);
    const [{ data: st }, { data: lv }] = await Promise.all([stQuery.limit(20), supabase.from('levels').select('id, name')]);
    const nameById = Object.fromEntries((lv || []).map((l) => [Number(l.id), l.name]));
    const students = (st || []).map((x) => {
      const level_name = nameById[Number(x.level_id)] || '';
      return { ...x, level_name, code: studentCode(x.id, level_name) };
    });
    return { students, teachers: [], payments: [] };
  }
  if (pathname.startsWith('/receipts/for-payment/')) {
    const paymentId = Number(parts[2]);
    const { data: pay, error } = await supabase
      .from('payments')
      .select('*, students(full_name), subscriptions(level_id, levels(name)), receipts(receipt_number)')
      .eq('id', paymentId)
      .maybeSingle();
    if (error) errFrom(error);
    if (!pay) errFrom({ message: 'Paiement introuvable' });
    const { data: lines, error: lineErr } = await supabase
      .from('subscription_subjects')
      .select('subject_id, subjects(name)')
      .eq('subscription_id', pay.subscription_id);
    if (lineErr) errFrom(lineErr);
    const rec = Array.isArray(pay.receipts) ? pay.receipts[0] : pay.receipts;
    return {
      receipt: {
        schoolName: 'GSM Mohammedia',
        receipt_number: rec?.receipt_number || '—',
        student: pay.students?.full_name || '',
        level: pay.subscriptions?.levels?.name || '',
        subjects: (lines || [])
          .map((line) => line.subjects?.name)
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b, 'fr'))
          .join(', '),
        total: pay.total_due_snapshot,
        paid: pay.amount,
        remaining: pay.remaining_after,
        payment_date: pay.payment_date,
        next_due: pay.next_due_date,
      },
    };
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

  const v3Result = await handleSupabaseApiV3({
    pathname,
    parts,
    method,
    query,
    body,
    meRole,
    rpc,
    payrollCtxFromFinance,
  });
  if (v3Result !== undefined) return v3Result;

  const e = new Error(`Non migré vers Supabase : ${method} ${pathname}`);
  e.status = 501;
  e.data = { error: e.message, code: 'NOT_MIGRATED' };
  throw e;
}

export async function supabaseLogin(email, password) {
  clearApiCache();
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
  clearApiCache();
  try {
    (await import('./session')).forgetSessionCache();
  } catch {
    /* rien */
  }
  await supabase.auth.signOut();
}

/** Modifier son propre nom affiché (politique RLS « profiles_update_own »). */
export async function supabaseUpdateMyName(name) {
  const clean = String(name || '').trim();
  if (!clean || clean.length > 80) throw new Error('Nom invalide (1 à 80 caractères).');
  const me = await meRole();
  const { error } = await supabase.from('profiles').update({ name: clean }).eq('id', me.id);
  if (error) errFrom(error);
  clearApiCache();
  const fresh = await meRole();
  return { user: fresh };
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
