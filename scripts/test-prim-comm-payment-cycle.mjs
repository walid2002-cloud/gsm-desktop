// Cycle complet d'encaissement Primaire et Communication sur la base de production,
// avec des élèves de test supprimés à la fin. Lancer :
//   node --import ./scripts/lib/resolve-ext.mjs scripts/test-prim-comm-payment-cycle.mjs
// Aucune ligne réelle (paiement, reçu, abonnement) ne doit changer : le script le vérifie.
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
const { applyDueSubjectChanges } = await import('../client/src/api/subjectChanges.js');
const { buildClassPaymentTracking } = await import('../client/src/logic/classTracking.js');

const SHARED_LEVEL = 6;
const PRIM = 256;
const COMM = 255;
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const prefix = `TEST CYCLE ${stamp}`;
const created = [];
const report = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function signIn(email, password) {
  await supabase.auth.signOut();
  clearApiCache();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`connexion ${email}: ${error.message}`);
}

async function api(path, options) {
  clearApiCache();
  return supabaseApi(path, options);
}

async function all(table, columns, order = 'id') {
  const { data, error } = await supabase.from(table).select(columns).order(order).range(0, 9999);
  if (error) throw new Error(`${table}: ${error.message}`);
  return data || [];
}

async function snapshotReal() {
  const [payments, receipts, subscriptions, lines, schedules] = await Promise.all([
    all('payments', 'id, student_id, subscription_id, amount, payment_date, next_due_date, remaining_after'),
    all('receipts', 'id, payment_id, receipt_number'),
    all(
      'subscriptions',
      'id, student_id, level_id, total_price, paid_amount, remaining_amount, payment_status, due_date, status, month_expected'
    ),
    all('subscription_subjects', 'id, subscription_id, subject_id, teacher_id, subject_amount'),
    all('scheduled_subject_changes', 'id, subscription_id, effective_month, subject_id, status'),
  ]);
  const testIds = new Set(created.map(Number));
  const testSubs = new Set(subscriptions.filter((s) => testIds.has(Number(s.student_id))).map((s) => Number(s.id)));
  const testPays = new Set(payments.filter((p) => testIds.has(Number(p.student_id))).map((p) => Number(p.id)));
  return JSON.stringify({
    payments: payments.filter((p) => !testPays.has(Number(p.id))),
    receipts: receipts.filter((r) => !testPays.has(Number(r.payment_id))),
    subscriptions: subscriptions.filter((s) => !testSubs.has(Number(s.id))),
    lines: lines.filter((l) => !testSubs.has(Number(l.subscription_id))),
    schedules: schedules.filter((s) => !testSubs.has(Number(s.subscription_id))),
  });
}

async function subOf(studentId) {
  const { data, error } = await supabase
    .from('subscriptions')
    .select('id, student_id, level_id, total_price, paid_amount, remaining_amount, payment_status, due_date, start_date, billing_rule, billing_period_start, first_payment_override, notes, month_expected, status')
    .eq('student_id', studentId)
    .eq('status', 'active')
    .single();
  if (error) throw new Error(error.message);
  const { data: lines, error: lineErr } = await supabase
    .from('subscription_subjects')
    .select('subject_id, teacher_id, subject_amount')
    .eq('subscription_id', data.id);
  if (lineErr) throw new Error(lineErr.message);
  return {
    ...data,
    lines: lines || [],
    subject_ids: (lines || []).map((row) => Number(row.subject_id)).sort((a, b) => a - b),
  };
}

async function receiptFor(paymentId) {
  const { data, error } = await supabase.from('receipts').select('receipt_number').eq('payment_id', paymentId);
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
      await supabase.from('payment_call_logs').delete().eq('subscription_id', sub.id);
    }
    await supabase.from('registration_fees').delete().eq('student_id', studentId);
    await supabase.from('student_subject_history').delete().eq('student_id', studentId);
    await supabase.from('subscriptions').delete().eq('student_id', studentId);
    await supabase.from('students').delete().eq('id', studentId);
  }
}

await signIn(env.GSM_USER_SECRETAIRE_WAFAE_EMAIL, env.GSM_USER_SECRETAIRE_WAFAE_PASSWORD);
const me = await api('/auth/me');
assert(me?.user?.role === 'SECRETAIRE', `rôle ${me?.user?.role}`);

const { data: packSetting } = await supabase
  .from('settings')
  .select('value')
  .eq('key', 'pricing.formula_primaire_communication')
  .single();
const PACK = Number(packSetting?.value);
assert(PACK > 0, 'tarif du pack absent des réglages');
const SINGLE = 300;

const { count: duePending } = await supabase
  .from('scheduled_subject_changes')
  .select('id', { count: 'exact', head: true })
  .eq('status', 'pending')
  .lte('effective_month', '2026-12');
assert(!duePending, `${duePending} changement(s) réel(s) déjà dû(s) : le test les appliquerait`);

const before = await snapshotReal();

try {
  // 1 à 4 : trois formules, inscrites sans encaissement puis encaissées comme depuis « Encaisser ».
  const formulas = [
    ['primaire', [PRIM], SINGLE],
    ['communication', [COMM], SINGLE],
    ['pack', [PRIM, COMM], PACK],
  ];
  const enrolled = {};
  for (const [label, subjectIds, price] of formulas) {
    const res = await api('/students/enrollment', {
      method: 'POST',
      body: {
        full_name: `${prefix} ${label}`,
        student_phone: null,
        level_id: SHARED_LEVEL,
        enrollment_date: '2026-12-01',
        start_date: '2026-12-01',
        subject_ids: subjectIds,
        total_price: price,
        collect_payment: false,
      },
    });
    created.push(Number(res.student_id));
    const sub = await subOf(res.student_id);
    assert(sub.level_id === SHARED_LEVEL, `${label} : classe ${sub.level_id}`);
    assert(sub.subject_ids.join(',') === [...subjectIds].sort((a, b) => a - b).join(','), `${label} : matières ${sub.subject_ids}`);
    assert(Number(sub.total_price) === price, `${label} : prix ${sub.total_price}`);
    const detail = await api(`/subscriptions/${sub.id}/detail`);
    assert(Number(detail.subscription?.total_price) === price, `${label} : « Modifier inscription » ${detail.subscription?.total_price}`);
    assert((detail.subjects || []).length === subjectIds.length, `${label} : matières de « Modifier inscription »`);
    enrolled[label] = { studentId: Number(res.student_id), sub, price, subjectIds };
  }
  report.push(`1-3 inscriptions Primaire seul, Communication seule et pack (${PACK} DH, réglage) dans la classe ${SHARED_LEVEL}`);

  for (const [label, { studentId, sub, price, subjectIds }] of Object.entries(enrolled)) {
    const paid = await api('/payments', {
      method: 'POST',
      body: {
        subscription_id: sub.id,
        student_id: studentId,
        student_phone: '',
        monthly_price: price,
        amount: price,
        payment_method: 'especes',
        payment_date: '2026-12-21',
        is_monthly_renewal: true,
      },
    });
    assert(paid?.payment_id, `${label} : paiement non validé`);
    assert(/^GSM-/.test(paid.receipt_number || ''), `${label} : numéro de reçu ${paid.receipt_number}`);
    const rec = await receiptFor(paid.payment_id);
    assert(rec.length === 1 && rec[0].receipt_number === paid.receipt_number, `${label} : reçu en base`);

    const after = await subOf(studentId);
    assert(after.level_id === SHARED_LEVEL, `${label} : classe changée`);
    assert(after.payment_status === 'paye', `${label} : statut ${after.payment_status}`);
    assert(Number(after.remaining_amount) <= 0.01, `${label} : reste ${after.remaining_amount}`);
    const splitTotal = after.lines.reduce((s, row) => s + Number(row.subject_amount || 0), 0);
    assert(Math.abs(splitTotal - price) < 0.01, `${label} : répartition ${splitTotal} au lieu de ${price}`);
    assert(after.lines.every((row) => row.teacher_id), `${label} : matière sans enseignant`);

    const printed = await api(`/receipts/for-payment/${paid.payment_id}`);
    const r = printed?.receipt;
    assert(r?.receipt_number === paid.receipt_number, `${label} : reçu imprimable ${r?.receipt_number}`);
    assert(r.student === `${prefix} ${label}`, `${label} : élève sur le reçu`);
    assert(r.level === 'Primaire et Communication', `${label} : classe sur le reçu ${r.level}`);
    assert(Number(r.paid) === price, `${label} : montant sur le reçu ${r.paid}`);
    const names = r.subjects.split(', ').sort();
    assert(names.length === subjectIds.length, `${label} : matières sur le reçu ${r.subjects}`);

    const list = await api(`/payments?q=${encodeURIComponent(`${prefix} ${label}`)}`);
    const row = (list?.payments || []).find((p) => Number(p.id) === Number(paid.payment_id));
    assert(row?.receipt_number === paid.receipt_number, `${label} : absent de la page Reçus`);
    assert(row.level_name === 'Primaire et Communication', `${label} : classe dans la liste ${row.level_name}`);

    enrolled[label].paymentId = paid.payment_id;
    enrolled[label].receipt = paid.receipt_number;
    report.push(`4 ${label} : encaissé ${price} DH, reçu ${paid.receipt_number}, ${r.subjects}`);
  }

  // Inscription directe « Créer, inscrire et encaisser » au pack.
  const direct = await api('/students/enrollment', {
    method: 'POST',
    body: {
      full_name: `${prefix} pack direct`,
      level_id: SHARED_LEVEL,
      enrollment_date: '2026-12-01',
      start_date: '2026-12-01',
      subject_ids: [PRIM, COMM],
      total_price: PACK,
    },
  });
  created.push(Number(direct.student_id));
  const directPayId = direct.first_payment?.payment_id ?? direct.payment_id;
  const directReceipt = direct.first_payment?.receipt_number ?? direct.receipt_number;
  assert(directPayId && directReceipt, 'inscription + encaissement : pas de reçu');
  const directPrinted = await api(`/receipts/for-payment/${directPayId}`);
  assert(directPrinted.receipt.receipt_number === directReceipt, 'inscription + encaissement : reçu imprimable');
  const { data: directPay } = await supabase.from('payments').select('amount').eq('id', directPayId).single();
  assert(Number(direct.first_payment?.amount) === Number(directPay.amount), `montant affiché ${direct.first_payment?.amount} au lieu de ${directPay.amount}`);
  assert(direct.payment_status === 'paye' && direct.next_due_date, 'statut ou échéance absents de la confirmation');
  report.push(`4 pack inscrit et encaissé en une fois : ${directPay.amount} DH, reçu ${directReceipt}`);

  // 6 : Walid (Primaire seul, décembre payé) ajoute Communication à partir de janvier.
  const walid = enrolled.primaire;
  const scheduled = await api(`/subscriptions/${walid.sub.id}/set-subjects`, {
    method: 'POST',
    body: { subject_ids: [PRIM, COMM], effective_mode: 'next_month' },
  });
  assert(scheduled.mode === 'next_month', `planification ${scheduled.mode}`);
  assert(Number(scheduled.collect_now_amount || 0) === 0, 'supplément demandé pour décembre');
  const walidScheduled = await subOf(walid.studentId);
  assert(Number(walidScheduled.total_price) === SINGLE, 'tarif de décembre modifié');
  assert(walidScheduled.subject_ids.join(',') === String(PRIM), 'Communication ajoutée dès décembre');
  assert(walidScheduled.payment_status === 'paye', 'décembre n’est plus payé');
  const pending = await api(`/subscriptions/${walid.sub.id}/scheduled-changes`);
  assert(
    (pending.items || []).some((item) => item.effective_month === '2027-01' && Number(item.subject_id) === COMM),
    'changement de janvier absent'
  );
  report.push('6 ajout de Communication planifié pour janvier : décembre inchangé, aucun supplément');

  // Arrivée de janvier, simulée uniquement pour cet abonnement de test.
  const applied = await applyDueSubjectChanges({ today: '2027-01-02', subscriptionIds: [walid.sub.id] });
  assert(applied.applied >= 1, 'changement de janvier non appliqué');
  const walidJanuary = await subOf(walid.studentId);
  assert(walidJanuary.level_id === SHARED_LEVEL, 'classe changée en janvier');
  assert(walidJanuary.subject_ids.join(',') === [COMM, PRIM].sort((a, b) => a - b).join(','), 'pack non appliqué');
  assert(Number(walidJanuary.total_price) === PACK, `prix de janvier ${walidJanuary.total_price}`);
  assert(Number(walidJanuary.month_expected?.['2026-12']) === SINGLE, 'décembre non figé à l’ancien tarif');
  assert(Number(walidJanuary.remaining_amount) === PACK, `reste de janvier ${walidJanuary.remaining_amount}`);
  const keptReceipt = await receiptFor(walid.paymentId);
  assert(keptReceipt[0]?.receipt_number === walid.receipt, 'reçu de décembre perdu');

  const { data: walidStudent } = await supabase
    .from('students')
    .select('id, full_name, status, continuation_status, level_id, student_phone, parent_phone')
    .eq('id', walid.studentId)
    .single();
  const { data: walidPays } = await supabase
    .from('payments')
    .select('id, subscription_id, amount, payment_date, next_due_date')
    .eq('student_id', walid.studentId);
  const track = (month) =>
    buildClassPaymentTracking({
      level: { id: SHARED_LEVEL, name: 'Primaire et Communication', cycle: 'primaire' },
      subscriptions: [{ ...walidJanuary, full_name: walidStudent.full_name }],
      students: [walidStudent],
      payments: walidPays,
      month,
      today: '2027-01-02',
    }).students[0];
  const december = track('2026-12');
  const january = track('2027-01');
  assert(december.bucket === 'paid' && december.expected_this_month === SINGLE, `décembre ${december.bucket} ${december.expected_this_month}`);
  assert(january.bucket !== 'paid' && january.expected_this_month === PACK, `janvier ${january.bucket} ${january.expected_this_month}`);
  report.push(`5/9 janvier : pack ${PACK} DH à encaisser ; décembre reste payé à ${SINGLE} DH avec son reçu ${walid.receipt}`);

  const { data: dupes } = await supabase.from('students').select('id, level_id').like('full_name', `${prefix}%`);
  assert((dupes || []).length === created.length, `doublons : ${(dupes || []).length}`);
  assert((dupes || []).every((row) => Number(row.level_id) === SHARED_LEVEL), 'élève hors de la classe');
  report.push(`10 ${created.length} élèves de test, aucun doublon, tous dans la même classe`);

  const after = await snapshotReal();
  assert(after === before, 'des données réelles ont changé pendant le test');
  report.push('données réelles identiques avant et après (paiements, reçus, abonnements, matières, changements planifiés)');

  console.log(report.join('\n'));
} finally {
  await signIn(env.GSM_USER_ADMIN_ADMIN_EMAIL, env.GSM_USER_ADMIN_ADMIN_PASSWORD);
  await cleanup();
  const { data: left } = await supabase.from('students').select('id').like('full_name', `${prefix}%`);
  if (left?.length) console.error('nettoyage incomplet', left.map((row) => row.id).join(','));
  else console.log('nettoyage ok');
}
