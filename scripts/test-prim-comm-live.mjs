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
const { setSubscriptionSubjects, applyDueSubjectChanges } = await import('../client/src/api/subjectChanges.js');

const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const prefix = `TEST PRIMCOMM ${stamp}`;
const created = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}

async function enroll(label, subjectIds, price) {
  const data = await rpc('gsm_enroll_student', {
    payload: {
      full_name: `${prefix} ${label}`,
      student_phone: null,
      level_id: 6,
      subject_ids: subjectIds,
      total_price: price,
      enrollment_date: '2026-12-10',
      collect_payment: true,
      payment_method: 'especes',
    },
  });
  created.push(data.student_id);
  return data;
}

async function subOf(studentId) {
  const { data, error } = await supabase
    .from('subscriptions')
    .select('id, student_id, level_id, total_price, paid_amount, notes, status')
    .eq('student_id', studentId)
    .eq('status', 'active')
    .single();
  if (error) throw new Error(error.message);
  const { data: lines, error: lineErr } = await supabase
    .from('subscription_subjects')
    .select('subject_id')
    .eq('subscription_id', data.id);
  if (lineErr) throw new Error(lineErr.message);
  return { ...data, subject_ids: (lines || []).map((row) => Number(row.subject_id)).sort((a, b) => a - b) };
}

async function paymentsOf(studentId) {
  const { data, error } = await supabase
    .from('payments')
    .select('id, amount, payment_date')
    .eq('student_id', studentId)
    .order('id');
  if (error) throw new Error(error.message);
  return data || [];
}

async function receiptsOf(paymentIds) {
  if (!paymentIds.length) return [];
  const { data, error } = await supabase.from('receipts').select('id, payment_id, receipt_number').in('payment_id', paymentIds);
  if (error) throw new Error(error.message);
  return data || [];
}

async function cleanup() {
  for (const studentId of created) {
    const { data: pays } = await supabase.from('payments').select('id').eq('student_id', studentId);
    const payIds = (pays || []).map((row) => row.id);
    if (payIds.length) await supabase.from('receipts').delete().in('payment_id', payIds);
    await supabase.from('payments').delete().eq('student_id', studentId);
    const { data: subs } = await supabase.from('subscriptions').select('id').eq('student_id', studentId);
    for (const sub of subs || []) {
      await supabase.from('subscription_subjects').delete().eq('subscription_id', sub.id);
      await supabase.from('scheduled_subject_changes').delete().eq('subscription_id', sub.id);
    }
    await supabase.from('student_subject_history').delete().eq('student_id', studentId);
    await supabase.from('subscriptions').delete().eq('student_id', studentId);
    await supabase.from('students').delete().eq('id', studentId);
  }
}

const { error: loginErr } = await supabase.auth.signInWithPassword({
  email: env.GSM_USER_ADMIN_ADMIN_EMAIL,
  password: env.GSM_USER_ADMIN_ADMIN_PASSWORD,
});
if (loginErr) throw new Error(`login: ${loginErr.message}`);

const report = [];
try {
  const prim = await enroll('primaire', [256], 300);
  const comm = await enroll('communication', [255], 300);
  const pack = await enroll('pack', [256, 255], 400);
  report.push('1-3 inscriptions');

  for (const [label, row, ids, price] of [
    ['primaire', prim, [256], 300],
    ['communication', comm, [255], 300],
    ['pack', pack, [255, 256], 400],
  ]) {
    const sub = await subOf(row.student_id);
    assert(sub.level_id === 6, `${label} hors classe unique`);
    assert(sub.subject_ids.join(',') === ids.join(','), `${label} matières ${sub.subject_ids}`);
    assert(Number(sub.total_price) === price, `${label} prix ${sub.total_price}`);
    const splits = await rpc('gsm_compute_splits', {
      p_level_id: 6,
      p_subject_ids: ids,
      p_monthly_price: price,
    });
    assert(Array.isArray(splits) && splits.length === ids.length, `${label} splits`);
    const pays = await paymentsOf(row.student_id);
    assert(pays.length === 1 && Number(pays[0].amount) === price, `${label} paiement initial`);
    const recs = await receiptsOf(pays.map((p) => p.id));
    assert(recs.length === 1, `${label} reçu initial`);
    const again = await rpc('gsm_record_payment', {
      payload: {
        subscription_id: sub.id,
        amount: 1,
        payment_method: 'especes',
        payment_date: '2026-12-10',
      },
    });
    assert(again?.payment_id, `${label} encaissement refusé`);
  }
  report.push('4 encaissements');

  const primSub = await subOf(prim.student_id);
  const primPaysBefore = await paymentsOf(prim.student_id);
  const primReceiptsBefore = await receiptsOf(primPaysBefore.map((p) => p.id));
  const scheduled = await setSubscriptionSubjects({
    subscriptionId: primSub.id,
    subjectIds: [256, 255],
    effectiveMode: 'next_month',
    collectNow: false,
  });
  assert(scheduled.mode === 'next_month', 'ajout mois prochain non planifié');
  const primAfterSchedule = await subOf(prim.student_id);
  assert(Number(primAfterSchedule.total_price) === 300, 'décembre modifié par la planification');
  assert(primAfterSchedule.subject_ids.join(',') === '256', 'matière ajoutée trop tôt');
  const primPaysScheduled = await paymentsOf(prim.student_id);
  assert(
    primPaysScheduled.map((p) => p.id).join(',') === primPaysBefore.map((p) => p.id).join(','),
    'paiement décembre modifié'
  );
  report.push('6 ajout communication mois prochain');

  const { error: moveErr } = await supabase
    .from('scheduled_subject_changes')
    .update({ effective_month: '2026-12' })
    .eq('subscription_id', primSub.id)
    .eq('status', 'pending');
  if (moveErr) throw new Error(moveErr.message);
  await applyDueSubjectChanges();
  const primApplied = await subOf(prim.student_id);
  assert(primApplied.subject_ids.join(',') === '255,256', 'pack non appliqué');
  assert(Number(primApplied.total_price) === 400, `prix pack ${primApplied.total_price}`);
  const primPaysApplied = await paymentsOf(prim.student_id);
  assert(primPaysApplied.some((p) => p.id === primPaysBefore[0].id), 'ancien paiement perdu');
  const primReceiptsApplied = await receiptsOf(primPaysApplied.map((p) => p.id));
  assert(
    primReceiptsApplied.some((r) => r.receipt_number === primReceiptsBefore[0].receipt_number),
    'ancien reçu perdu'
  );
  report.push('5/9 application et conservation');

  const commSub = await subOf(comm.student_id);
  const commChange = await setSubscriptionSubjects({
    subscriptionId: commSub.id,
    subjectIds: [255, 256],
    effectiveMode: 'this_month',
    collectNow: false,
  });
  assert(commChange.mode === 'this_month', 'le 21 applique le demi-supplément, sans reporter');
  assert(Number(commChange.collect_now_amount) === 50, `supplément ${commChange.collect_now_amount}`);
  const commAfter = await subOf(comm.student_id);
  assert(Number(commAfter.total_price) === 400, 'prix pack après ajout de primaire');
  assert(commAfter.subject_ids.join(',') === '255,256', 'primaire non ajouté');
  report.push('7 ajout primaire ce mois-ci');

  const packSub = await subOf(pack.student_id);
  const packPays = await paymentsOf(pack.student_id);
  const removed = await setSubscriptionSubjects({
    subscriptionId: packSub.id,
    subjectIds: [256],
    effectiveMode: 'this_month',
    collectNow: false,
    manualPrice: 300,
  });
  assert(removed.mode === 'this_month', 'retrait non appliqué');
  const packAfter = await subOf(pack.student_id);
  assert(packAfter.subject_ids.join(',') === '256', 'retrait incomplet');
  assert(Number(packAfter.total_price) === 300, 'prix après retrait');
  const packPaysAfter = await paymentsOf(pack.student_id);
  assert(packPaysAfter.some((p) => p.id === packPays[0].id), 'paiement du pack perdu');
  report.push('8 retrait');

  const { data: dupes, error: dupeErr } = await supabase
    .from('students')
    .select('id, full_name, level_id')
    .like('full_name', `${prefix}%`);
  if (dupeErr) throw new Error(dupeErr.message);
  assert((dupes || []).length === 3, `doublons: ${(dupes || []).length}`);
  assert((dupes || []).every((row) => Number(row.level_id) === 6), 'élève hors classe');
  report.push('10 absence de doublon');

  const saadSplits = await rpc('gsm_compute_splits', {
    p_level_id: 6,
    p_subject_ids: [256, 255],
    p_monthly_price: 400,
  });
  assert(saadSplits.length === 2, 'splits pack Saad');
  const { data: saadPay, error: saadErr } = await supabase
    .from('payments')
    .select('id, amount')
    .eq('id', 91)
    .single();
  if (saadErr) throw new Error(saadErr.message);
  assert(Number(saadPay.amount) === 400, 'paiement Saad modifié');
  report.push('Saad splits et paiement 91 intacts');

  console.log(report.join('\n'));
} finally {
  await cleanup();
  const { data: left } = await supabase.from('students').select('id').like('full_name', `${prefix}%`);
  if (left?.length) console.error('cleanup incomplete', left.map((row) => row.id).join(','));
  else console.log('cleanup ok');
}
