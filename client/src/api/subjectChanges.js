import { supabase, supabaseAnonKey, supabaseUrl } from '../lib/supabase.js';
import { roundMoney } from '../logic/money.js';
import {
  findSharedPrimCommLevel,
  priceForSubjectIds,
  tagFormulaInNotes,
} from '../logic/formulas.js';
import { firstOfNextMonth } from '../logic/paymentSchedule.js';
import {
  freezesBefore,
  mergeMonthExpected,
  planSubjectSetChange,
} from '../logic/subjectChangePlan.js';

function fail(error, fallback = 'Erreur Supabase') {
  const message = error?.message || fallback;
  const e = new Error(message);
  e.status = 400;
  e.data = { error: message, code: error?.code };
  throw e;
}

function todayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) fail(error);
  return data;
}

async function restMinimal(path, method, body) {
  const { data: sess, error: sessErr } = await supabase.auth.getSession();
  if (sessErr || !sess?.session?.access_token) fail(sessErr || { message: 'Session expirée' });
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
    fail({ message: message || 'Erreur Supabase', code: String(res.status) });
  }
}

async function loadPricing() {
  const { data, error } = await supabase.from('settings').select('key, value').like('key', 'pricing.formula%');
  if (error) fail(error);
  const settings = {};
  for (const row of data || []) settings[row.key] = row.value;
  const { data: subjects, error: subErr } = await supabase.from('subjects').select('id, name');
  if (subErr) fail(subErr);
  return { settings, subjects: subjects || [] };
}

async function paymentsInMonth(subscriptionId, month) {
  const { data, error } = await supabase
    .from('payments')
    .select('amount, payment_date')
    .eq('subscription_id', subscriptionId)
    .gte('payment_date', `${month}-01`)
    .lte('payment_date', `${month}-31`);
  if (error) fail(error);
  return roundMoney((data || []).reduce((sum, row) => sum + Number(row.amount || 0), 0));
}

async function ensureSharedLevel(sub, formulaCode) {
  if (!formulaCode) return sub.level_id;
  const { data: levels, error } = await supabase.from('levels').select('id, name, cycle, is_active');
  if (error) fail(error);
  const shared = findSharedPrimCommLevel(levels || []);
  if (!shared) fail({ message: 'Classe Primaire et Communication introuvable.' });
  if (Number(sub.level_id) === Number(shared.id)) return shared.id;
  const { error: stuErr } = await supabase
    .from('students')
    .update({ level_id: shared.id, cycle: shared.cycle || 'primaire' })
    .eq('id', sub.student_id);
  if (stuErr) fail(stuErr);
  const { error: subErr } = await supabase.from('subscriptions').update({ level_id: shared.id }).eq('id', sub.id);
  if (subErr) fail(subErr);
  sub.level_id = shared.id;
  return shared.id;
}

async function writeSubjects(sub, subjectIds, price) {
  const splits = await rpc('gsm_compute_splits', {
    p_level_id: Number(sub.level_id),
    p_subject_ids: subjectIds,
    p_monthly_price: price,
  });
  await restMinimal(`subscription_subjects?subscription_id=eq.${sub.id}`, 'DELETE');
  const rows = (splits || []).map((sp) => ({
    subscription_id: sub.id,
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
  return splits || [];
}

async function syncHistory(sub, nextIds, previousIds) {
  const today = todayLocal();
  const next = new Set(nextIds.map(Number));
  const prev = new Set(previousIds.map(Number));
  for (const subjectId of next) {
    const { error } = await supabase.from('student_subject_history').upsert(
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
    if (error) fail(error);
  }
  for (const subjectId of prev) {
    if (next.has(subjectId)) continue;
    const { error } = await supabase
      .from('student_subject_history')
      .update({ status: 'stopped', ended_at: today })
      .eq('student_id', sub.student_id)
      .eq('subject_id', subjectId)
      .eq('level_id', sub.level_id);
    if (error) fail(error);
  }
}

async function scheduleChanges(sub, { nextIds, previousIds, price, formulaCode, effectiveMonth }) {
  const prev = new Set(previousIds.map(Number));
  const next = new Set(nextIds.map(Number));
  const ops = [];
  for (const id of next) if (!prev.has(id)) ops.push({ subject_id: id, formula_code: formulaCode });
  for (const id of prev) if (!next.has(id)) ops.push({ subject_id: id, formula_code: 'remove' });
  if (!ops.length && Math.abs(Number(sub.total_price) - price) > 0.009 && nextIds.length) {
    ops.push({ subject_id: nextIds[0], formula_code: formulaCode });
  }
  for (const op of ops) {
    const { data: existing, error: findErr } = await supabase
      .from('scheduled_subject_changes')
      .select('id')
      .eq('student_id', sub.student_id)
      .eq('effective_month', effectiveMonth)
      .eq('subject_id', op.subject_id)
      .eq('status', 'pending')
      .maybeSingle();
    if (findErr) fail(findErr);
    if (existing?.id) {
      const { error } = await supabase
        .from('scheduled_subject_changes')
        .update({ new_total_price: price, formula_code: op.formula_code })
        .eq('id', existing.id);
      if (error) fail(error);
    } else {
      const { error } = await supabase.from('scheduled_subject_changes').insert({
        student_id: sub.student_id,
        subscription_id: sub.id,
        effective_month: effectiveMonth,
        subject_id: op.subject_id,
        new_total_price: price,
        formula_code: op.formula_code,
        status: 'pending',
      });
      if (error) fail(error);
    }
  }
}

async function settleMonth(sub, { price, notes, monthExpected, monthExpectedMap, month, collectNow, collectAmount, paymentMethod, idempotencyKey }) {
  const patchBase = {
    total_price: price,
    notes: notes || null,
    month_expected: monthExpectedMap,
  };
  const { error: upErr } = await supabase.from('subscriptions').update(patchBase).eq('id', sub.id);
  if (upErr) fail(upErr);

  let payment = null;
  if (collectNow && collectAmount > 0.009) {
    if (idempotencyKey) {
      const { data: existing } = await supabase
        .from('payments')
        .select('id')
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
      if (existing?.id) {
        const { data: rec } = await supabase
          .from('receipts')
          .select('receipt_number')
          .eq('payment_id', existing.id)
          .maybeSingle();
        payment = { payment_id: existing.id, receipt_number: rec?.receipt_number || null, idempotent: true };
      }
    }
    if (!payment) {
      payment = await rpc('gsm_record_payment', {
        payload: {
          subscription_id: sub.id,
          amount: collectAmount,
          payment_method: paymentMethod || 'especes',
          payment_date: todayLocal(),
        },
      });
      if (idempotencyKey && payment?.payment_id) {
        await supabase.from('payments').update({ idempotency_key: idempotencyKey }).eq('id', payment.payment_id);
      }
    }
  }

  const paidMonth = await paymentsInMonth(sub.id, month);
  const still = roundMoney(Math.max(0, monthExpected - paidMonth));
  const { error } = await supabase
    .from('subscriptions')
    .update({
      total_price: price,
      notes: notes || null,
      month_expected: monthExpectedMap,
      remaining_amount: still,
      payment_status: still <= 0.01 ? 'paye' : paidMonth > 0 ? 'partiel' : 'non_paye',
      due_date: still <= 0.01 ? firstOfNextMonth(todayLocal()) : sub.due_date,
    })
    .eq('id', sub.id);
  if (error) fail(error);
  return payment;
}

/**
 * Ajoute ou retire des matières sans créer un nouvel élève.
 * « Le mois prochain » et la règle du 21 au dernier jour laissent le mois courant inchangé.
 */
export async function setSubscriptionSubjects({
  subscriptionId,
  subjectIds,
  effectiveMode = 'this_month',
  collectNow = false,
  paymentMethod = 'especes',
  idempotencyKey = null,
  manualPrice = null,
}) {
  const subId = Number(subscriptionId);
  const { data: sub, error } = await supabase
    .from('subscriptions')
    .select('id, student_id, level_id, total_price, paid_amount, remaining_amount, start_date, due_date, status, notes, month_expected')
    .eq('id', subId)
    .single();
  if (error) fail(error);
  if (sub.status !== 'active') fail({ message: 'Seul un abonnement actif peut être modifié' });

  const nextIds = [...new Set((subjectIds || []).map(Number))].filter(Boolean);
  if (!nextIds.length) fail({ message: 'Gardez au moins une matière.' });

  const { data: currentRows, error: curErr } = await supabase
    .from('subscription_subjects')
    .select('subject_id')
    .eq('subscription_id', subId);
  if (curErr) fail(curErr);
  const previousIds = [...new Set((currentRows || []).map((row) => Number(row.subject_id)).filter(Boolean))];

  const { settings, subjects } = await loadPricing();
  const priced = priceForSubjectIds(nextIds, subjects, settings);
  const price = priced.configured ? roundMoney(priced.price) : roundMoney(manualPrice);
  if (!(price > 0)) {
    fail({ message: priced.warning || 'Tarif à renseigner dans Réglages.' });
  }

  const today = todayLocal();
  const plan = planSubjectSetChange({
    currentPrice: sub.total_price,
    nextPrice: price,
    mode: effectiveMode,
    today,
    currentMonth: today.slice(0, 7),
    startDate: sub.start_date,
    currentMonthExpected: sub.month_expected?.[today.slice(0, 7)] ?? null,
  });

  const sameSubjects =
    previousIds.length === nextIds.length && previousIds.every((id) => nextIds.includes(id));
  if (sameSubjects && Math.abs(price - Number(sub.total_price)) <= 0.009) {
    return { ok: true, unchanged: true, subject_ids: nextIds, total_price: price };
  }

  await ensureSharedLevel(sub, priced.formulaCode);
  await rpc('gsm_compute_splits', {
    p_level_id: Number(sub.level_id),
    p_subject_ids: nextIds,
    p_monthly_price: price,
  });

  if (plan.schedule) {
    await scheduleChanges(sub, {
      nextIds,
      previousIds,
      price,
      formulaCode: priced.formulaCode,
      effectiveMonth: plan.effectiveMonth,
    });
    return {
      ok: true,
      mode: 'next_month',
      effective_month: plan.effectiveMonth,
      deferred_by_rule: plan.deferredByRule,
      rule_label: plan.ruleLabel,
      total_price: price,
      collect_now_amount: 0,
    };
  }

  await writeSubjects(sub, nextIds, price);
  await syncHistory(sub, nextIds, previousIds);
  const notes = tagFormulaInNotes(sub.notes, priced.formulaCode);
  const payment = await settleMonth(sub, {
    price,
    notes,
    monthExpected: plan.monthExpected,
    monthExpectedMap: mergeMonthExpected(sub.month_expected, plan.freeze),
    month: plan.effectiveMonth,
    collectNow: Boolean(collectNow),
    collectAmount: plan.collectNowAmount,
    paymentMethod,
    idempotencyKey,
  });

  return {
    ok: true,
    mode: 'this_month',
    effective_month: plan.effectiveMonth,
    subject_ids: nextIds,
    total_price: price,
    collect_now_amount: plan.collectNowAmount,
    rule_label: plan.ruleLabel,
    payment_id: payment?.payment_id || null,
    receipt_number: payment?.receipt_number || null,
  };
}

let appliedAt = 0;

/** Applique les changements dont le mois est arrivé. Réexécutable : seules les lignes « pending » sont lues. */
export async function applyDueSubjectChanges({ today = null, subscriptionIds = null } = {}) {
  if (!today && Date.now() - appliedAt < 60000) return { ok: true, skipped: true }; // au plus une fois par minute
  if (!today) appliedAt = Date.now();
  const month = String(today || todayLocal()).slice(0, 7);
  let query = supabase
    .from('scheduled_subject_changes')
    .select('id, student_id, subscription_id, effective_month, subject_id, new_total_price, formula_code, status')
    .eq('status', 'pending')
    .lte('effective_month', month);
  if (subscriptionIds?.length) query = query.in('subscription_id', subscriptionIds.map(Number));
  const { data: rows, error } = await query;
  if (error) {
    appliedAt = 0;
    const blob = `${error.code || ''} ${error.message || ''}`;
    if (/42P01|PGRST205|scheduled_subject_changes/i.test(blob)) return { ok: true, missing: true };
    fail(error);
  }
  if (!rows?.length) return { ok: true, applied: 0 };

  const { settings, subjects } = await loadPricing();
  const bySub = new Map();
  for (const row of rows) {
    if (!bySub.has(row.subscription_id)) bySub.set(row.subscription_id, []);
    bySub.get(row.subscription_id).push(row);
  }

  let applied = 0;
  for (const [subId, changes] of bySub) {
    const { data: sub, error: subErr } = await supabase
      .from('subscriptions')
      .select('id, student_id, level_id, total_price, paid_amount, start_date, due_date, status, notes, month_expected')
      .eq('id', subId)
      .single();
    if (subErr || !sub || sub.status !== 'active') continue;
    const { data: currentRows } = await supabase
      .from('subscription_subjects')
      .select('subject_id')
      .eq('subscription_id', subId);
    let ids = [...new Set((currentRows || []).map((row) => Number(row.subject_id)).filter(Boolean))];
    let price = roundMoney(sub.total_price);
    let notes = sub.notes || '';
    let expectedMap = sub.month_expected && typeof sub.month_expected === 'object' ? { ...sub.month_expected } : {};
    let cursor = String(sub.start_date || todayLocal()).slice(0, 7);
    const ordered = [...changes].sort((a, b) => String(a.effective_month).localeCompare(String(b.effective_month)) || a.id - b.id);
    const months = [...new Set(ordered.map((row) => String(row.effective_month).slice(0, 7)))];
    let lastMonth = months[months.length - 1];
    for (const effect of months) {
      expectedMap = mergeMonthExpected(expectedMap, freezesBefore(`${cursor}-01`, effect, price));
      for (const change of ordered.filter((row) => String(row.effective_month).slice(0, 7) === effect)) {
        const sid = Number(change.subject_id);
        if (change.formula_code === 'remove') ids = ids.filter((id) => id !== sid);
        else if (!ids.includes(sid)) ids.push(sid);
        if (change.new_total_price != null) price = roundMoney(change.new_total_price);
      }
      const priced = priceForSubjectIds(ids, subjects, settings);
      if (priced.configured) price = roundMoney(priced.price);
      notes = tagFormulaInNotes(notes, priced.formulaCode);
      cursor = effect;
      lastMonth = effect;
    }
    if (!ids.length) continue;
    await ensureSharedLevel(sub, priceForSubjectIds(ids, subjects, settings).formulaCode);
    const previousIds = (currentRows || []).map((row) => Number(row.subject_id));
    await writeSubjects(sub, ids, price);
    await syncHistory(sub, ids, previousIds);
    const paidMonth = await paymentsInMonth(sub.id, lastMonth);
    const still = roundMoney(Math.max(0, price - paidMonth));
    const { error: upErr } = await supabase
      .from('subscriptions')
      .update({
        total_price: price,
        notes: notes || null,
        month_expected: expectedMap,
        remaining_amount: still,
        payment_status: still <= 0.01 ? 'paye' : paidMonth > 0 ? 'partiel' : 'non_paye',
        due_date: `${lastMonth}-01`,
      })
      .eq('id', sub.id);
    if (upErr) fail(upErr);
    const { error: markErr } = await supabase
      .from('scheduled_subject_changes')
      .update({ status: 'applied', applied_at: new Date().toISOString() })
      .in('id', ordered.map((row) => row.id))
      .eq('status', 'pending');
    if (markErr) fail(markErr);
    applied += ordered.length;
  }
  return { ok: true, applied };
}

export async function attachSubscriptionNotes(ctx) {
  const ids = (ctx?.subscriptions || []).map((sub) => sub.id).filter(Boolean);
  if (!ids.length) return ctx;
  const { data, error } = await supabase.from('subscriptions').select('id, notes, month_expected').in('id', ids);
  if (error) return ctx;
  const byId = Object.fromEntries((data || []).map((row) => [Number(row.id), row]));
  return {
    ...ctx,
    subscriptions: ctx.subscriptions.map((sub) => ({
      ...sub,
      notes: byId[Number(sub.id)]?.notes ?? sub.notes ?? null,
      month_expected: byId[Number(sub.id)]?.month_expected ?? sub.month_expected ?? null,
    })),
  };
}
