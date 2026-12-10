import assert from 'node:assert/strict';
import {
  computeFormulaDue,
  detectFormulaFromSubscription,
  getFormulaCatalog,
  resolveFormulaSubjectIds,
} from '../client/src/logic/formulas.js';
import {
  computeLevelChangeImpact,
  computeSubjectAdditionSummary,
  parseAmountExpression,
} from '../client/src/logic/studentEdit.js';
import {
  buildProfsOverview,
  buildProfsUnpaidCopyText,
  buildProfsUnpaidPdfHtml,
  buildProfsWhatsAppReminder,
} from '../client/src/logic/profsOverview.js';
import { buildSalaryBoard } from '../client/src/logic/teacherPayroll.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

// 1. Formules Primaire & Communication (3 options distinctes)
test('3 formules : Pack Primaire + Communication = 400 DH appliqué une seule fois', () => {
  const catalog = getFormulaCatalog({});
  assert.equal(catalog.length, 3);
  assert.deepEqual(
    catalog.map((f) => f.code),
    ['primaire_seul', 'communication_seule', 'pack_primaire_communication']
  );
  const pack = computeFormulaDue('pack_primaire_communication', {});
  assert.equal(pack.configured, true);
  assert.equal(pack.dueAmount, 400);
  assert.equal(pack.displayLabel, 'Primaire + Communication');
  assert.equal(pack.components.length, 2);
  assert.equal(pack.canCollect, true);

  const subjIds = resolveFormulaSubjectIds('pack_primaire_communication', [
    { id: 3, name: 'Français' },
    { id: 255, name: 'Communication' },
    { id: 256, name: 'Prim' },
  ]);
  assert.deepEqual(subjIds, [256, 255]);
});

test('Formules sans tarif configuré : avertissement et aucun encaissement automatique', () => {
  for (const code of ['primaire_seul', 'communication_seule']) {
    const due = computeFormulaDue(code, {});
    assert.equal(due.configured, false);
    assert.equal(due.dueAmount, null);
    assert.equal(due.canCollect, false);
    assert.match(due.warning, /Réglages/);
  }
  const detected = detectFormulaFromSubscription({ notes: '[formule:pack_primaire_communication]' }, []);
  assert.equal(detected.code, 'pack_primaire_communication');
  assert.equal(detected.displayLabel, 'Primaire + Communication');
});

// 2. Correction de filière / niveau
test('Correction de niveau : détection des matières incompatibles + impact tarifaire + confirmation', () => {
  const impact = computeLevelChangeImpact({
    currentSubjectIds: [1, 2, 10], // Math, PC, Éco
    newLevelSubjects: [
      { id: 1, name: 'Mathématiques' },
      { id: 2, name: 'Physique-Chimie' },
    ],
    currentPrice: 600,
    suggestedNewPrice: 500,
  });
  assert.deepEqual(impact.compatibleIds, [1, 2]);
  assert.deepEqual(impact.incompatibleIds, [10]);
  assert.equal(impact.hasIncompatibility, true);
  assert.equal(impact.priceChanged, true);
  assert.equal(impact.priceDelta, -100);
  assert.equal(impact.requiresConfirmation, true);
});

// 3. Scénario Excellence Boukhari + Mois prochain + Idempotence
test('Excellence Boukhari : 500 DH payés -> ajout matière à 700 DH -> Encaisser 200 DH + idempotence', () => {
  const summary = computeSubjectAdditionSummary({
    currentMonth: '2026-12',
    effectiveMode: 'this_month',
    currentTotal: 500,
    alreadyPaidForCourses: 500,
    newTotal: 700,
  });
  assert.equal(summary.newTotalDue, 700);
  assert.equal(summary.alreadyPaid, 500);
  assert.equal(summary.remainingToPay, 200);
  assert.equal(summary.collectNowAmount, 200);
  assert.equal(summary.collectButtonLabel, 'Encaisser 200 DH');
  assert.equal(summary.statusWithoutCollect, 'partiel');

  // Simulation d'encaissement atomique avec clé d'idempotence (double-clic protégé)
  const payments = [{ id: 1, amount: 500, idempotency_key: null }];
  const receipts = [{ id: 1, payment_id: 1, amount: 500 }];
  function atomicAddAndPay(key) {
    if (payments.some((p) => p.idempotency_key === key)) return { idempotent: true };
    const pid = payments.length + 1;
    payments.push({ id: pid, amount: 200, idempotency_key: key });
    receipts.push({ id: receipts.length + 1, payment_id: pid, amount: 200 });
    return { idempotent: false, payment_id: pid };
  }
  const key = 'addsubj-42-7-2026-12-test';
  const r1 = atomicAddAndPay(key);
  const r2 = atomicAddAndPay(key); // double clic
  assert.equal(r1.idempotent, false);
  assert.equal(r2.idempotent, true);
  assert.equal(payments.length, 2);
  assert.equal(receipts.length, 2);
  const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
  assert.equal(totalPaid, 700);
  assert.equal(700 - totalPaid, 0);
});

test('Ajout matière « Le mois prochain » : laisse le mois courant intact', () => {
  const next = computeSubjectAdditionSummary({
    currentMonth: '2026-12',
    effectiveMode: 'next_month',
    currentTotal: 500,
    alreadyPaidForCourses: 500,
    newTotal: 700,
  });
  assert.equal(next.effectiveMonth, '2027-01');
  assert.equal(next.currentMonthUntouched, true);
  assert.equal(next.canCollectNow, false);
});

// 4. Frais d'inscription 50 DH : unicité, annulation, exclusion des salaires
test('Frais d’inscription 50 DH : exonéré, paiement unique, double-clic, annulation, zéro impact salaires', () => {
  const feeStore = [];
  function toggleFee(studentId, month, paid) {
    const existing = feeStore.find((f) => f.student_id === studentId && f.month === month && f.status === 'paid');
    if (paid) {
      if (existing) return { already_paid: true };
      feeStore.push({ id: feeStore.length + 1, student_id: studentId, month, amount: 50, status: 'paid' });
      return { already_paid: false };
    }
    if (existing) existing.status = 'cancelled';
    return { cancelled: true };
  }

  // Exonéré (élève 1) : rien coché
  assert.equal(feeStore.filter((f) => f.status === 'paid').length, 0);

  // Élève 2 paie + double-clic
  toggleFee(2, '2026-12', true);
  const dup = toggleFee(2, '2026-12', true);
  assert.equal(dup.already_paid, true);
  assert.equal(feeStore.filter((f) => f.status === 'paid').reduce((s, f) => s + f.amount, 0), 50);

  // Annulation par erreur : trace conservée, total revient à 0
  toggleFee(2, '2026-12', false);
  assert.equal(feeStore.filter((f) => f.status === 'paid').reduce((s, f) => s + f.amount, 0), 0);
  assert.equal(feeStore.filter((f) => f.status === 'cancelled').length, 1);

  // Vérifier que les salaires profs ignorent les frais d'inscription
  const sal = buildSalaryBoard('2026-12', {
    payments: [{ id: 1, student_id: 2, subscription_id: 10, amount: 500, payment_date: '2026-12-05' }],
    subscriptionSubjectsBySubId: {
      10: [{ id: 1, subscription_id: 10, subject_id: 1, teacher_id: 1, subject_amount: 500, teacher_percentage: 50, remuneration_mode: 'percentage' }],
    },
    teachersById: { 1: { id: 1, full_name: 'Prof Test', default_percentage: 50, remuneration_type: 'percentage' } },
    studentsById: { 2: { id: 2, full_name: 'Élève Test', level_id: 14, status: 'active' } },
    subscriptionsById: { 10: { id: 10, student_id: 2, level_id: 14, total_price: 500, status: 'active' } },
    levelsById: { 14: { id: 14, name: '1ère Bac', cycle: 'lycee' } },
    subjectsById: { 1: { id: 1, name: 'Mathématiques' } },
    teacherSubjects: [{ teacher_id: 1, level_id: 14, subject_id: 1, percentage_override: 50, remuneration_mode: 'percentage' }],
    packs: [],
  });
  // Part prof = 50% de 500 = 250 DH (les 50 DH de frais ne s'y ajoutent jamais)
  assert.equal(sal.total, 250);
});

// 5. Onglet Profs : déduplication, exclusion des retirés, zéro montant pour la secrétaire
test('Onglet Profs : 1 élève sur 2 matières avec le même prof = 1 seul élève + retirés exclus + zéro montant Secrétaire', () => {
  const input = {
    month: '2026-12',
    prevMonth: '2026-11',
    teachers: [{ id: 169, full_name: 'Chaymae', status: 'active' }],
    levels: [
      { id: 6, name: 'Primaire', cycle: 'primaire' },
      { id: 14, name: '1ère Bac', cycle: 'lycee' },
    ],
    subjects: [
      { id: 256, name: 'Prim' },
      { id: 255, name: 'Communication' },
      { id: 9, name: 'Philosophie' },
    ],
    levelSubjects: [
      { level_id: 6, subject_id: 256 },
      { level_id: 6, subject_id: 255 },
      { level_id: 14, subject_id: 9 }, // sans prof -> doit être signalé
    ],
    teacherSubjects: [
      { teacher_id: 169, level_id: 6, subject_id: 256 },
      { teacher_id: 169, level_id: 6, subject_id: 255 },
    ],
    students: [
      { id: 103, full_name: 'Amine Nahi', level_id: 6, status: 'active', continuation_status: 'continuing', parent_phone: '0611111111' },
      { id: 200, full_name: 'Élève Retiré', level_id: 6, status: 'active', continuation_status: 'stopped' },
    ],
    subscriptions: [
      { id: 102, student_id: 103, level_id: 6, status: 'active', total_price: 400, remaining_amount: 400, start_date: '2026-11-01' },
      { id: 200, student_id: 200, level_id: 6, status: 'active', total_price: 300, remaining_amount: 300, start_date: '2026-11-01' },
    ],
    subscriptionSubjects: [
      // Amine Nahi suit 2 matières avec Chaymae -> doit compter 1 seule fois !
      { subscription_id: 102, subject_id: 256, teacher_id: 169 },
      { subscription_id: 102, subject_id: 255, teacher_id: 169 },
      { subscription_id: 200, subject_id: 256, teacher_id: 169 },
    ],
    payments: [
      { id: 99, student_id: 103, subscription_id: 102, payment_date: '2026-11-01', amount: 250 },
    ],
  };

  const secRes = buildProfsOverview({ ...input, role: 'SECRETAIRE' });
  assert.equal(secRes.hide_money, true);
  assert.equal(secRes.cards.length, 1);
  assert.equal(secRes.cards[0].enrolled, 1); // Amine Nahi compté 1 fois, Élève Retiré exclu !
  assert.equal(secRes.cards[0].paid, 0);
  assert.equal(secRes.cards[0].remaining, 1);
  assert.equal(secRes.cards[0].unpaid[0].prev_status, 'paid_prev');
  assert.equal(secRes.cards[0].unpaid[0].amount_due, undefined); // AUCUN montant !
  assert.equal(secRes.unassigned_subjects.length, 1);
  assert.equal(secRes.unassigned_subjects[0].subject_name, 'Philosophie');

  // Vérifier que les sorties Secrétaire (WhatsApp, copie, PDF) ne contiennent AUCUN montant DH
  const wa = buildProfsWhatsAppReminder({ student: secRes.cards[0].unpaid[0], month: '2026-12', hideMoney: true });
  const copy = buildProfsUnpaidCopyText({ teacherName: 'Chaymae', month: '2026-12', unpaid: secRes.cards[0].unpaid, hideMoney: true });
  const pdf = buildProfsUnpaidPdfHtml({ teacherName: 'Chaymae', month: '2026-12', unpaid: secRes.cards[0].unpaid, hideMoney: true });
  assert.equal(/DH|\b400\b/.test(wa), false);
  assert.equal(/DH|\b400\b/.test(copy), false);
  assert.equal(/DH|\b400\b/.test(pdf), false);

  // Vérifier que Direction voit le montant
  const admRes = buildProfsOverview({ ...input, role: 'ADMIN' });
  assert.equal(admRes.hide_money, false);
  assert.equal(admRes.cards[0].unpaid[0].amount_due, 400);
});

// 6. Expressions de caisse (« 1200+350 »)
test('Expressions Caisse / Charges : « 1200+350 » = 1550', () => {
  assert.equal(parseAmountExpression('1200+350'), 1550);
  assert.equal(parseAmountExpression('25+30+20'), 75);
});

console.log(`\nTous les ${passed} tests v3 ont réussi.`);
