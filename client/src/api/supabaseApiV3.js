import { supabase } from '../lib/supabase';
import { setSubscriptionSubjects } from './subjectChanges.js';
import { buildSalaryBoard } from '../logic/teacherPayroll.js';
import { roundMoney } from '../logic/money.js';
import {
  getFormulaCatalog,
  FORMULA_DEFS,
  tagFormulaInNotes,
} from '../logic/formulas.js';
import { buildProfsOverview, prevMonthOf } from '../logic/profsOverview.js';
import {
  computeRegistrationFeeSummary,
  applyRegistrationFeeToggle,
} from '../logic/registrationFees.js';

function errFrom(error, fallback = 'Erreur Supabase') {
  const msg = error?.message || fallback;
  const e = new Error(msg);
  if (error?.code === '42501' || /administrateurs|Réservé|lecture seule/i.test(msg)) e.status = 403;
  else e.status = 400;
  e.data = { error: msg, code: error?.code };
  throw e;
}

function isMissingRelationOrFn(error) {
  const msg = String(error?.message || '');
  const code = String(error?.code || '');
  return (
    code === '42P01' ||
    code === '42883' ||
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    /does not exist|Could not find the function|Could not find the table/i.test(msg)
  );
}

async function saveSettingKey(key, value) {
  const { data: existing } = await supabase.from('settings').select('id').eq('key', key).maybeSingle();
  if (existing?.id != null) {
    const { error } = await supabase.from('settings').update({ value }).eq('id', existing.id);
    if (error) errFrom(error);
    return;
  }
  const { data: top } = await supabase.from('settings').select('id').order('id', { ascending: false }).limit(1);
  const nextId = Number(top?.[0]?.id || 0) + 1;
  const { error } = await supabase.from('settings').insert({ id: nextId, key, value });
  if (error) errFrom(error);
}

function parseSettingsFeeRows(rows) {
  const all = [];
  for (const row of rows || []) {
    if (!row?.value) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      parsed = null;
    }
    if (!parsed) continue;
    if (Array.isArray(parsed)) {
      all.push(...parsed);
    } else if (Array.isArray(parsed.records)) {
      all.push(...parsed.records);
    } else if (typeof parsed === 'object') {
      all.push(...Object.values(parsed));
    }
  }
  return all;
}

async function readAllRegFeeRecordsFromSettings() {
  const { data } = await supabase
    .from('settings')
    .select('key, value')
    .like('key', 'gsm.registration_fees.%');
  return parseSettingsFeeRows(data || []);
}

async function fetchRateChangesV3() {
  try {
    const { data, error } = await supabase
      .from('teacher_rate_changes')
      .select('teacher_id, level_id, subject_id, remuneration_mode, percentage, fixed_amount_per_student, effective_month');
    return error ? [] : data || [];
  } catch {
    return [];
  }
}

export async function fetchRegistrationFeesForMonth(month) {
  const m = String(month || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const { data, error } = await supabase
    .from('registration_fees')
    .select('id, student_id, month, amount, status, paid_at, paid_by, cancelled_at, notes');
  if (error) {
    if (isMissingRelationOrFn(error)) {
      const records = await readAllRegFeeRecordsFromSettings();
      return {
        ...computeRegistrationFeeSummary(records, m),
        migrationPending: false,
      };
    }
    errFrom(error);
  }
  return {
    ...computeRegistrationFeeSummary(data || [], m),
    migrationPending: false,
  };
}

export async function handleSupabaseApiV3({
  pathname,
  parts,
  method,
  query,
  body,
  meRole,
  rpc,
  payrollCtxFromFinance,
}) {
  // —— Formules & Réglages associés ——
  if (pathname === '/settings/formulas' && method === 'GET') {
    const { data, error } = await supabase
      .from('settings')
      .select('key, value')
      .or('key.like.pricing.formula_%,key.eq.finance.associates');
    if (error) errFrom(error);
    const map = {};
    for (const row of data || []) map[row.key] = row.value;
    let associates = [];
    if (map['finance.associates']) {
      try {
        associates = JSON.parse(map['finance.associates']);
      } catch {
        associates = [];
      }
    }
    return {
      formulas: getFormulaCatalog(map),
      associates: Array.isArray(associates) ? associates : [],
      raw: map,
    };
  }

  if (pathname === '/settings/formulas' && method === 'PUT') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    const rows = [];
    for (const def of FORMULA_DEFS) {
      if (body?.formulas && Object.prototype.hasOwnProperty.call(body.formulas, def.code)) {
        const val = body.formulas[def.code];
        const clean = val === '' || val === null || val === undefined ? '' : String(Number(val));
        rows.push({ key: def.settingKey, value: clean });
      }
    }
    if (Array.isArray(body?.associates)) {
      rows.push({ key: 'finance.associates', value: JSON.stringify(body.associates) });
    }
    if (rows.length) {
      const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
      if (error) errFrom(error);
    }
    return { ok: true };
  }

  // —— Modifier l'élève : changement de niveau / filière / formule (conserve historique & paiements) ——
  if (parts[0] === 'students' && /^\d+$/.test(parts[1] || '') && parts[2] === 'change-level' && method === 'POST') {
    const studentId = Number(parts[1]);
    const user = await meRole();
    if (user.role === 'ASSOCIE') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });

    const newLevelId = Number(body.level_id);
    const { data: lev, error: levErr } = await supabase.from('levels').select('*').eq('id', newLevelId).single();
    if (levErr || !lev) errFrom(levErr || { message: 'Niveau introuvable' });

    const stuPatch = {
      level_id: newLevelId,
      cycle: lev.cycle,
      updated_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    };
    if (body.full_name !== undefined && String(body.full_name).trim()) {
      stuPatch.full_name = String(body.full_name).trim();
    }
    if (body.student_phone !== undefined) stuPatch.student_phone = body.student_phone || null;
    if (body.parent_phone !== undefined) stuPatch.parent_phone = body.parent_phone || null;

    const { error: upStuErr } = await supabase.from('students').update(stuPatch).eq('id', studentId);
    if (upStuErr) errFrom(upStuErr);

    // Mettre à jour l'inscription active SANS toucher les paiements ni reçus existants
    if (body.subscription_id) {
      const subId = Number(body.subscription_id);
      const { data: sub, error: subErr } = await supabase
        .from('subscriptions')
        .select('id, paid_amount, total_price, notes')
        .eq('id', subId)
        .single();
      if (subErr) errFrom(subErr);

      const newTotal =
        body.total_price !== undefined && body.total_price !== null && body.total_price !== ''
          ? roundMoney(Number(body.total_price))
          : roundMoney(sub.total_price);
      if (!(newTotal > 0)) errFrom({ message: 'Prix mensuel invalide' });

      // Matières : celles envoyées, sinon celles déjà inscrites
      let subjectIds = Array.isArray(body.subject_ids) && body.subject_ids.length ? body.subject_ids.map(Number) : null;
      if (!subjectIds) {
        const { data: cur } = await supabase.from('subscription_subjects').select('subject_id').eq('subscription_id', subId);
        subjectIds = [...new Set((cur || []).map((r) => Number(r.subject_id)))];
      }

      const { error: lvlErr } = await supabase
        .from('subscriptions')
        .update({ level_id: newLevelId, notes: tagFormulaInNotes(sub.notes, body.formula_code || null) })
        .eq('id', subId);
      if (lvlErr) errFrom(lvlErr);

      if (subjectIds.length) {
        // Prix et matières recalculés côté base avec le VRAI pourcentage de chaque professeur
        const { error: updErr } = await supabase.rpc('gsm_update_subscription', {
          p_subscription_id: subId,
          p_subject_ids: subjectIds,
          p_total_price: newTotal,
        });
        if (updErr && !isMissingRelationOrFn(updErr)) errFrom(updErr);
        if (updErr) {
          // Base pas encore migrée : même calcul via gsm_compute_splits (pourcentages réels)
          const { data: splits, error: spErr } = await supabase.rpc('gsm_compute_splits', {
            p_level_id: newLevelId,
            p_subject_ids: subjectIds,
            p_monthly_price: newTotal,
          });
          if (spErr) errFrom(spErr);
          const rows = (splits || []).map((sp) => ({
            subscription_id: subId,
            subject_id: sp.subject_id,
            teacher_id: sp.teacher_id,
            subject_amount: sp.subject_amount,
            teacher_percentage: sp.teacher_percentage,
            teacher_amount: sp.teacher_amount,
            school_amount: sp.school_amount,
            remuneration_mode: sp.remuneration_mode || 'percentage',
            fixed_amount_per_student: sp.fixed_amount_per_student ?? null,
          }));
          const { error: delErr } = await supabase.from('subscription_subjects').delete().eq('subscription_id', subId);
          if (delErr) errFrom(delErr);
          if (rows.length) {
            const { error: insErr } = await supabase.from('subscription_subjects').insert(rows);
            if (insErr) errFrom(insErr);
          }
          const month = new Date().toISOString().slice(0, 7);
          const { data: pays } = await supabase
            .from('payments')
            .select('amount, payment_date')
            .eq('subscription_id', subId)
            .gte('payment_date', `${month}-01`)
            .lte('payment_date', `${month}-31`);
          const paidMonth = roundMoney((pays || []).reduce((a, r) => a + Number(r.amount || 0), 0));
          const remaining = roundMoney(Math.max(newTotal - paidMonth, 0));
          const { error: upSubErr } = await supabase
            .from('subscriptions')
            .update({
              total_price: newTotal,
              remaining_amount: remaining,
              payment_status: remaining <= 0.01 ? 'paye' : paidMonth > 0 ? 'partiel' : 'non_paye',
            })
            .eq('id', subId);
          if (upSubErr) errFrom(upSubErr);
        }
      }
    }

    return { ok: true };
  }

  // —— Ajout matière / changement de pack : aperçu calculé par la base (règles v4) ——
  if (parts[0] === 'subscriptions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'subject-change-preview' && method === 'POST') {
    const { data, error } = await supabase.rpc('gsm_preview_subject_change', {
      p_subscription_id: Number(parts[1]),
      p_add_subject_ids: (body.subject_ids || (body.subject_id ? [body.subject_id] : [])).map(Number),
      p_effective_date: body.effective_date || null,
      p_mode: body.effective_mode === 'next_month' ? 'next_month' : 'this_month',
      p_new_total_price: body.new_total_price != null && body.new_total_price !== '' ? roundMoney(Number(body.new_total_price)) : null,
    });
    if (error) {
      if (isMissingRelationOrFn(error)) errFrom({ message: 'Migration SQL « règles de facturation v4 » requise.' });
      errFrom(error);
    }
    return data;
  }

  // —— Ajout matière : Ce mois-ci (atomique + idempotent) ou Le mois prochain ——
  // Les montants sont recalculés côté base : l'interface ne peut pas les imposer.
  if (parts[0] === 'subscriptions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'add-subject' && method === 'POST') {
    const subId = Number(parts[1]);
    const user = await meRole();
    if (user.role === 'ASSOCIE') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });

    const { data: lines, error: lineErr } = await supabase
      .from('subscription_subjects')
      .select('subject_id')
      .eq('subscription_id', subId);
    if (lineErr) errFrom(lineErr);
    const ids = [...new Set((lines || []).map((row) => Number(row.subject_id)).filter(Boolean))];
    const subjectId = Number(body.subject_id);
    const requested = (body.subject_ids || []).map(Number).filter(Boolean);
    const nextIds = requested.length
      ? requested
      : body.action === 'remove'
        ? ids.filter((id) => id !== subjectId)
        : [...new Set([...ids, subjectId].filter(Boolean))];
    return setSubscriptionSubjects({
      subscriptionId: subId,
      subjectIds: nextIds,
      effectiveMode: body.effective_mode || 'this_month',
      collectNow: Boolean(body.collect_now),
      paymentMethod: body.payment_method || 'especes',
      idempotencyKey: body.idempotency_key || null,
      manualPrice: body.new_total_price ?? body.price_override,
    });
  }

  if (parts[0] === 'subscriptions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'set-subjects' && method === 'POST') {
    const user = await meRole();
    if (user.role === 'ASSOCIE') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });
    return setSubscriptionSubjects({
      subscriptionId: Number(parts[1]),
      subjectIds: body.subject_ids,
      effectiveMode: body.effective_mode || 'this_month',
      collectNow: Boolean(body.collect_now),
      paymentMethod: body.payment_method || 'especes',
      idempotencyKey: body.idempotency_key || null,
      manualPrice: body.new_total_price,
    });
  }

  if (parts[0] === 'subscriptions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'scheduled-changes' && method === 'GET') {
    const subId = Number(parts[1]);
    const { data, error } = await supabase
      .from('scheduled_subject_changes')
      .select('id, effective_month, subject_id, new_total_price, formula_code, status, subjects(name)')
      .eq('subscription_id', subId)
      .eq('status', 'pending')
      .order('effective_month');
    if (error) {
      if (isMissingRelationOrFn(error)) return { items: [], migrationPending: true };
      errFrom(error);
    }
    return {
      items: (data || []).map((r) => ({
        ...r,
        subject_name:
          r.formula_code === 'remove'
            ? `Retrait ${r.subjects?.name || `matière #${r.subject_id}`}`
            : r.subjects?.name || `Matière #${r.subject_id}`,
        subjects: undefined,
      })),
    };
  }

  // —— Frais d'inscription 50 DH ——
  if (pathname === '/registration-fees' && method === 'GET') {
    return fetchRegistrationFeesForMonth(query.month);
  }

  if (pathname === '/registration-fees/toggle' && method === 'POST') {
    const user = await meRole();
    if (user.role === 'ASSOCIE') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });

    const { data, error } = await supabase.rpc('gsm_toggle_registration_fee', {
      p_student_id: Number(body.student_id),
      p_month: String(body.month || new Date().toISOString().slice(0, 7)).slice(0, 7),
      p_paid: Boolean(body.paid),
      p_note: body.note || null,
    });
    if (error) {
      if (isMissingRelationOrFn(error)) {
        const sid = Number(body.student_id);
        const m = String(body.month || new Date().toISOString().slice(0, 7)).slice(0, 7);
        const allRecords = await readAllRegFeeRecordsFromSettings();
        const result = applyRegistrationFeeToggle(allRecords, {
          studentId: sid,
          month: m,
          paid: Boolean(body.paid),
          nowIso: new Date().toISOString(),
          actor: user?.email || user?.role || null,
          note: body.note || null,
        });
        const monthRecords = result.records.filter((r) => String(r.month).slice(0, 7) === m);
        await saveSettingKey(`gsm.registration_fees.${m}`, JSON.stringify({ records: monthRecords }));
        return {
          status: result.action,
          student_id: sid,
          month: m,
          amount: result.action === 'paid' || result.action === 'already_paid' ? 50 : 0,
          record: result.record,
        };
      }
      errFrom(error);
    }
    return data;
  }

  // —— Onglet Profs (sans AUCUN montant pour la secrétaire) ——
  if (pathname === '/profs-suivi' && method === 'GET') {
    const user = await meRole();
    const m = String(query.month || new Date().toISOString().slice(0, 7)).slice(0, 7);
    const pm = prevMonthOf(m);

    const { data: rpcData, error: rpcErr } = await supabase.rpc('gsm_profs_overview', { p_month: m });
    if (!rpcErr && rpcData) {
      return buildProfsOverview({
        month: rpcData.month || m,
        prevMonth: rpcData.prev_month || pm,
        teachers: rpcData.teachers || [],
        teacherSubjects: rpcData.teacher_subjects || [],
        levelSubjects: rpcData.level_subjects || [],
        levels: rpcData.levels || [],
        subjects: rpcData.subjects || [],
        students: rpcData.students || [],
        subscriptions: rpcData.subscriptions || [],
        subscriptionSubjects: rpcData.subscription_subjects || [],
        payments: rpcData.payments || [],
        role: user.role,
      });
    }

    // Fallback sûr sur les vues sans colonnes financières si la RPC n'est pas encore installée
    const [tRes, tsRes, lsRes, lRes, sRes, stuRes, subRes, ssRes, payRes] = await Promise.all([
      supabase.from('teachers_directory').select('id, full_name, status').eq('status', 'active'),
      supabase.from('teacher_subjects_public').select('teacher_id, level_id, subject_id'),
      supabase.from('level_subjects').select('level_id, subject_id'),
      supabase.from('levels').select('id, name, cycle').eq('is_active', 1),
      supabase.from('subjects').select('id, name'),
      supabase
        .from('students')
        .select('id, full_name, level_id, student_phone, parent_phone, status, continuation_status, enrollment_date')
        .eq('status', 'active'),
      supabase
        .from('subscriptions')
        .select(
          user.role === 'SECRETAIRE'
            ? 'id, student_id, level_id, start_date, due_date, status, payment_status'
            : 'id, student_id, level_id, start_date, due_date, status, payment_status, total_price, remaining_amount'
        )
        .eq('status', 'active'),
      supabase.from('subscription_subjects_public').select('subscription_id, subject_id, teacher_id'),
      supabase
        .from('payments')
        .select(user.role === 'SECRETAIRE' ? 'id, student_id, subscription_id, payment_date' : 'id, student_id, subscription_id, payment_date, amount')
        .gte('payment_date', `${pm}-01`)
        .lte('payment_date', `${m}-31`),
    ]);

    return buildProfsOverview({
      month: m,
      prevMonth: pm,
      teachers: tRes.data || [],
      teacherSubjects: tsRes.data || [],
      levelSubjects: lsRes.data || [],
      levels: lRes.data || [],
      subjects: sRes.data || [],
      students: stuRes.data || [],
      subscriptions: subRes.data || [],
      subscriptionSubjects: ssRes.data || [],
      payments: payRes.data || [],
      role: user.role,
    });
  }

  // —— Bilan du mois (Direction · Associé) ——
  if (pathname === '/bilan' && method === 'GET') {
    const user = await meRole();
    if (user.role !== 'ADMIN' && user.role !== 'ASSOCIE') {
      errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    }
    const m = String(query.month || new Date().toISOString().slice(0, 7)).slice(0, 7);
    const fin = { ...(await rpc('gsm_admin_finance_context', { p_month: m })), teacher_rate_changes: await fetchRateChangesV3() };
    const salaries = buildSalaryBoard(m, payrollCtxFromFinance(fin));
    const regFees = await fetchRegistrationFeesForMonth(m);

    const { data: chargeRows } = await supabase
      .from('charges')
      .select('amount, charge_date')
      .gte('charge_date', `${m}-01`)
      .lte('charge_date', `${m}-31`);
    const chargesTotal = roundMoney((chargeRows || []).reduce((acc, c) => acc + Number(c.amount || 0), 0));

    const monthPayments = (fin.payments || []).filter((p) => String(p.payment_date || '').slice(0, 7) === m);
    const courseRevenue = roundMoney(monthPayments.reduce((acc, p) => acc + Number(p.amount || 0), 0));
    const paidStudentsCount = new Set(monthPayments.map((p) => Number(p.student_id))).size;
    const salariesTotal = roundMoney(salaries.total || 0);
    const feesTotal = roundMoney(regFees.total || 0);
    const netTotal = roundMoney(courseRevenue + feesTotal - salariesTotal - chargesTotal);
    const netExclFees = roundMoney(courseRevenue - salariesTotal - chargesTotal);

    const { data: assocRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'finance.associates')
      .maybeSingle();
    let associates = [];
    if (assocRow?.value) {
      try {
        associates = JSON.parse(assocRow.value);
      } catch {
        associates = [];
      }
    }

    return {
      month: m,
      paid_students: paidStudentsCount,
      course_revenue: courseRevenue,
      registration_fees_total: feesTotal,
      registration_fees_count: regFees.count,
      salaries_total: salariesTotal,
      charges_total: chargesTotal,
      net_total: netTotal,
      net_excluding_fees: netExclFees,
      associates: (Array.isArray(associates) ? associates : []).map((a) => ({
        name: a.name,
        percentage: Number(a.percentage || 0),
        share_total: roundMoney((netTotal * Number(a.percentage || 0)) / 100),
        share_excluding_fees: roundMoney((netExclFees * Number(a.percentage || 0)) / 100),
      })),
    };
  }

  // —— Comparaison des mois (Direction · Associé) ——
  if (pathname === '/comparaison' && method === 'GET') {
    const user = await meRole();
    if (user.role !== 'ADMIN' && user.role !== 'ASSOCIE') {
      errFrom({ message: 'Réservé aux administrateurs', code: '42501' });
    }
    const { data: payDates } = await supabase.from('payments').select('payment_date');
    const { data: chargeDates } = await supabase.from('charges').select('charge_date');
    const monthSet = new Set([new Date().toISOString().slice(0, 7)]);
    for (const r of payDates || []) {
      const mm = String(r.payment_date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mm)) monthSet.add(mm);
    }
    for (const r of chargeDates || []) {
      const mm = String(r.charge_date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mm)) monthSet.add(mm);
    }
    const months = [...monthSet].sort().slice(-12);
    const fin = { ...(await rpc('gsm_admin_finance_context', { p_month: months[months.length - 1] })), teacher_rate_changes: await fetchRateChangesV3() };
    const { data: allCharges } = await supabase.from('charges').select('amount, charge_date');
    const { data: allFees, error: feeErr } = await supabase
      .from('registration_fees')
      .select('month, amount, status')
      .eq('status', 'paid');
    const feesList = feeErr ? [] : allFees || [];

    const rows = [];
    for (const m of months) {
      const sal = buildSalaryBoard(m, payrollCtxFromFinance(fin));
      const mp = (fin.payments || []).filter((p) => String(p.payment_date || '').slice(0, 7) === m);
      const courseRevenue = roundMoney(mp.reduce((acc, p) => acc + Number(p.amount || 0), 0));
      const paidStudents = new Set(mp.map((p) => Number(p.student_id))).size;
      const feesTotal = roundMoney(
        feesList.filter((f) => f.month === m).reduce((acc, f) => acc + Number(f.amount || 0), 0)
      );
      const chargesTotal = roundMoney(
        (allCharges || [])
          .filter((c) => String(c.charge_date || '').slice(0, 7) === m)
          .reduce((acc, c) => acc + Number(c.amount || 0), 0)
      );
      const salariesTotal = roundMoney(sal.total || 0);
      const net = roundMoney(courseRevenue + feesTotal - salariesTotal - chargesTotal);
      rows.push({
        month: m,
        paid_students: paidStudents,
        course_revenue: courseRevenue,
        registration_fees: feesTotal,
        salaries: salariesTotal,
        charges: chargesTotal,
        net,
      });
    }
    return { months: rows };
  }

async function readJsonListSetting(key) {
  const { data } = await supabase.from('settings').select('value').eq('key', key).maybeSingle();
  if (!data?.value) return [];
  try {
    const parsed = JSON.parse(data.value);
    return Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

  // —— Caisse du jour ——
  if (pathname === '/caisse' && method === 'GET') {
    const m = String(query.month || new Date().toISOString().slice(0, 7)).slice(0, 7);
    const regFees = await fetchRegistrationFeesForMonth(m);
    const { data, error } = await supabase
      .from('daily_cash_entries')
      .select('id, entry_date, entry_type, amount, teacher_id, note, confirmed_by, confirmed_at, created_by, created_at')
      .gte('entry_date', `${m}-01`)
      .lte('entry_date', `${m}-31`)
      .order('entry_date', { ascending: false })
      .order('id', { ascending: false });
    let entries = data || [];
    if (error) {
      if (isMissingRelationOrFn(error)) {
        entries = await readJsonListSetting(`gsm.caisse.${m}`);
      } else {
        errFrom(error);
      }
    }
    let entrees = 0;
    let remises = 0;
    let avances = 0;
    for (const e of entries) {
      if (e.entry_type === 'entree') entrees += Number(e.amount || 0);
      else if (e.entry_type === 'remise') remises += Number(e.amount || 0);
      else if (e.entry_type === 'avance') avances += Number(e.amount || 0);
    }
    return {
      month: m,
      entries,
      summary: {
        entrees: roundMoney(entrees),
        remises: roundMoney(remises),
        avances: roundMoney(avances),
        registration_fees_total: regFees.total,
        registration_fees_count: regFees.count,
        // Frais d'inscription comptés une seule fois dans le total du centre
        reste_en_caisse: roundMoney(entrees + regFees.total - remises - avances),
      },
      migrationPending: false,
    };
  }

  if (pathname === '/caisse' && method === 'POST') {
    const user = await meRole();
    if (user.role === 'ASSOCIE') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });
    const { data: authU } = await supabase.auth.getUser();
    const uid = authU.user?.id || null;
    const rows = Array.isArray(body.entries) ? body.entries : [body];
    const inserts = rows
      .filter((r) => Number(r.amount) > 0)
      .map((r) => ({
        entry_date: String(r.entry_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
        entry_type: r.entry_type,
        amount: roundMoney(Number(r.amount)),
        teacher_id: r.teacher_id ? Number(r.teacher_id) : null,
        note: r.note ? String(r.note).trim() : null,
        created_by: uid,
      }));
    if (!inserts.length) errFrom({ message: 'Aucun montant valide à enregistrer.' });
    const { error } = await supabase.from('daily_cash_entries').insert(inserts);
    if (error) {
      if (isMissingRelationOrFn(error)) {
        const byMonth = {};
        for (const r of inserts) {
          const m = r.entry_date.slice(0, 7);
          if (!byMonth[m]) byMonth[m] = [];
          byMonth[m].push(r);
        }
        for (const [m, list] of Object.entries(byMonth)) {
          const existing = await readJsonListSetting(`gsm.caisse.${m}`);
          let nextId = existing.reduce((max, x) => Math.max(max, Number(x.id) || 0), 0) + 1;
          const appended = list.map((r) => ({
            id: nextId++,
            ...r,
            confirmed_by: null,
            confirmed_at: null,
            created_at: new Date().toISOString(),
          }));
          await saveSettingKey(`gsm.caisse.${m}`, JSON.stringify([...appended, ...existing]));
        }
        return { ok: true, count: inserts.length };
      }
      errFrom(error);
    }
    return { ok: true, count: inserts.length };
  }

  if (parts[0] === 'caisse' && /^\d+$/.test(parts[1] || '') && parts[2] === 'confirm' && method === 'POST') {
    const user = await meRole();
    if (user.role !== 'ADMIN') errFrom({ message: 'Réservé à la direction', code: '42501' });
    const { data: authU } = await supabase.auth.getUser();
    const targetId = Number(parts[1]);
    const { error } = await supabase
      .from('daily_cash_entries')
      .update({ confirmed_by: authU.user?.id || null, confirmed_at: new Date().toISOString() })
      .eq('id', targetId);
    if (error) {
      if (isMissingRelationOrFn(error)) {
        const { data: allRows } = await supabase.from('settings').select('key, value').like('key', 'gsm.caisse.%');
        for (const row of allRows || []) {
          let list = [];
          try { list = JSON.parse(row.value || '[]'); } catch { list = []; }
          if (!Array.isArray(list)) continue;
          const idx = list.findIndex((x) => Number(x.id) === targetId);
          if (idx >= 0) {
            list[idx] = { ...list[idx], confirmed_by: authU.user?.id || null, confirmed_at: new Date().toISOString() };
            await saveSettingKey(row.key, JSON.stringify(list));
            break;
          }
        }
        return { ok: true };
      }
      errFrom(error);
    }
    return { ok: true };
  }

  if (parts[0] === 'caisse' && /^\d+$/.test(parts[1] || '') && method === 'DELETE') {
    const user = await meRole();
    if (user.role === 'ASSOCIE') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });
    const targetId = Number(parts[1]);
    const { error } = await supabase.from('daily_cash_entries').delete().eq('id', targetId);
    if (error) {
      if (isMissingRelationOrFn(error)) {
        const { data: allRows } = await supabase.from('settings').select('key, value').like('key', 'gsm.caisse.%');
        for (const row of allRows || []) {
          let list = [];
          try { list = JSON.parse(row.value || '[]'); } catch { list = []; }
          if (!Array.isArray(list)) continue;
          const filtered = list.filter((x) => Number(x.id) !== targetId);
          if (filtered.length !== list.length) {
            await saveSettingKey(row.key, JSON.stringify(filtered));
            break;
          }
        }
        return { ok: true };
      }
      errFrom(error);
    }
    return { ok: true };
  }

  // —— Absences ——
  if (pathname === '/absences' && method === 'GET') {
    const date = String(query.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const m = date.slice(0, 7);
    const levelId = query.level_id ? Number(query.level_id) : null;
    const subjectId = query.subject_id ? Number(query.subject_id) : null;

    let q = supabase
      .from('absences')
      .select('id, absence_date, level_id, subject_id, student_id')
      .gte('absence_date', `${m}-01`)
      .lte('absence_date', `${m}-31`);
    if (levelId) q = q.eq('level_id', levelId);
    const { data, error } = await q;
    let items = data || [];
    if (error) {
      if (isMissingRelationOrFn(error)) {
        const allItems = await readJsonListSetting(`gsm.absences.${m}`);
        items = levelId ? allItems.filter((a) => Number(a.level_id) === levelId) : allItems;
      } else {
        errFrom(error);
      }
    }
    const todayAbsentIds = items
      .filter((a) => a.absence_date === date && (!subjectId || Number(a.subject_id) === subjectId))
      .map((a) => Number(a.student_id));
    return { date, month: m, items, today_absent_ids: todayAbsentIds, migrationPending: false };
  }

  if (pathname === '/absences/toggle' && method === 'POST') {
    const user = await meRole();
    if (user.role === 'ASSOCIE') errFrom({ message: 'Compte associé : lecture seule', code: '42501' });
    const absenceDate = String(body.absence_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const m = absenceDate.slice(0, 7);
    const levelId = Number(body.level_id);
    const subjectId = Number(body.subject_id);
    const studentId = Number(body.student_id);

    if (body.absent) {
      const { data: authU } = await supabase.auth.getUser();
      const { error } = await supabase.from('absences').upsert(
        {
          absence_date: absenceDate,
          level_id: levelId,
          subject_id: subjectId,
          student_id: studentId,
          created_by: authU.user?.id || null,
        },
        { onConflict: 'absence_date,level_id,subject_id,student_id' }
      );
      if (error) {
        if (isMissingRelationOrFn(error)) {
          const existing = await readJsonListSetting(`gsm.absences.${m}`);
          const dup = existing.find(
            (a) =>
              a.absence_date === absenceDate &&
              Number(a.level_id) === levelId &&
              Number(a.subject_id) === subjectId &&
              Number(a.student_id) === studentId
          );
          if (!dup) {
            existing.push({
              id: Date.now(),
              absence_date: absenceDate,
              level_id: levelId,
              subject_id: subjectId,
              student_id: studentId,
            });
            await saveSettingKey(`gsm.absences.${m}`, JSON.stringify(existing));
          }
          return { ok: true, absent: true };
        }
        errFrom(error);
      }
      return { ok: true, absent: true };
    }

    const { error } = await supabase
      .from('absences')
      .delete()
      .eq('absence_date', absenceDate)
      .eq('level_id', levelId)
      .eq('subject_id', subjectId)
      .eq('student_id', studentId);
    if (error) {
      if (isMissingRelationOrFn(error)) {
        const existing = await readJsonListSetting(`gsm.absences.${m}`);
        const next = existing.filter(
          (a) =>
            !(
              a.absence_date === absenceDate &&
              Number(a.level_id) === levelId &&
              Number(a.subject_id) === subjectId &&
              Number(a.student_id) === studentId
            )
        );
        await saveSettingKey(`gsm.absences.${m}`, JSON.stringify(next));
        return { ok: true, absent: false };
      }
      errFrom(error);
    }
    return { ok: true, absent: false };
  }

  return undefined;
}
