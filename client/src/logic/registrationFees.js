export const REGISTRATION_FEE_AMOUNT = 50;

const MONTHS_FR = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

export function formatMonthFr(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return String(ym || '');
  return `${MONTHS_FR[m - 1]} ${y}`;
}

function roundMoney(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

/**
 * Normalise une liste (ou map par mois) d'écritures de frais d'inscription.
 * Chaque écriture active a status === 'paid' et amount === 50.
 * Les écritures annulées conservent status === 'cancelled' + cancelled_at (trace d'audit).
 */
export function computeRegistrationFeeSummary(records, month) {
  const m = String(month || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const list = Array.isArray(records) ? records : [];
  const paidEverByStudent = {};
  const byStudent = {};
  const monthFees = [];
  let cancelledCount = 0;

  for (const r of list) {
    if (!r || r.student_id == null) continue;
    const sid = Number(r.student_id);
    if (r.status === 'cancelled') {
      cancelledCount += 1;
      continue;
    }
    if (r.status !== 'paid') continue;

    // Un élève ne peut avoir qu'un seul paiement actif ; on garde le plus ancien si collision historique
    if (!paidEverByStudent[sid] || String(r.month) < String(paidEverByStudent[sid].month)) {
      paidEverByStudent[sid] = r;
    }
    if (String(r.month).slice(0, 7) === m && !byStudent[sid]) {
      byStudent[sid] = r;
      monthFees.push(r);
    }
  }

  const total = roundMoney(monthFees.reduce((sum, r) => sum + Number(r.amount || REGISTRATION_FEE_AMOUNT), 0));
  return {
    month: m,
    fees: monthFees,
    byStudent,
    paidEverByStudent,
    total,
    count: monthFees.length,
    cancelledCount,
  };
}

/**
 * Transition pure et idempotente d'une case « Frais d'inscription · 50 DH ».
 * Règles :
 * - Paiement unique par élève (tous mois confondus).
 * - Double clic / retry sur le même mois = idempotent (aucun doublon).
 * - Tentative de payer dans un autre mois alors que déjà payé = rejetée avec message clair.
 * - Décocher dans le mois du paiement = annule UNIQUEMENT cette écriture et conserve une trace
 *   (`status: 'cancelled'`, `cancelled_at`, `cancelled_by`), sans toucher aux autres élèves.
 * - Après annulation, recocher crée exactement une nouvelle écriture active de 50 DH.
 */
export function applyRegistrationFeeToggle(
  records,
  { studentId, month, paid, nowIso = new Date().toISOString(), actor = null, note = null }
) {
  const sid = Number(studentId);
  const m = String(month || '').slice(0, 7);
  if (!Number.isFinite(sid) || sid <= 0) {
    throw new Error('Élève invalide pour les frais d’inscription.');
  }
  if (!/^\d{4}-\d{2}$/.test(m)) {
    throw new Error('Mois invalide pour les frais d’inscription.');
  }

  const next = (Array.isArray(records) ? records : []).map((r) => ({ ...r }));
  const activeForStudent = next.find((r) => Number(r.student_id) === sid && r.status === 'paid');

  if (paid) {
    if (activeForStudent) {
      if (String(activeForStudent.month).slice(0, 7) === m) {
        return {
          records: next,
          action: 'already_paid',
          record: activeForStudent,
        };
      }
      throw new Error(
        `Déjà payé en ${formatMonthFr(activeForStudent.month)} — les frais d’inscription (50 DH) ne peuvent être facturés qu’une seule fois par élève.`
      );
    }

    const created = {
      id: `rf-${m}-${sid}-${Date.now()}`,
      student_id: sid,
      month: m,
      amount: REGISTRATION_FEE_AMOUNT,
      status: 'paid',
      paid_at: nowIso,
      paid_by: actor || null,
      cancelled_at: null,
      cancelled_by: null,
      notes: note || null,
    };
    next.push(created);
    return {
      records: next,
      action: 'paid',
      record: created,
    };
  }

  // Annulation (décocher)
  const activeInMonth = next.find(
    (r) => Number(r.student_id) === sid && r.status === 'paid' && String(r.month).slice(0, 7) === m
  );
  if (!activeInMonth) {
    return {
      records: next,
      action: 'noop',
      record: null,
    };
  }

  activeInMonth.status = 'cancelled';
  activeInMonth.cancelled_at = nowIso;
  activeInMonth.cancelled_by = actor || null;
  if (note) activeInMonth.notes = note;

  return {
    records: next,
    action: 'cancelled',
    record: activeInMonth,
  };
}

/**
 * Calcule les totaux mensuels du centre à partir des encaissements cours et des frais d'inscription.
 * - Les frais d'inscription sont inclus UNE SEULE FOIS dans « Encaissements du mois ».
 * - La part professeurs est totalement indépendante des frais d'inscription.
 * - La part école inclut 100 % des frais d'inscription.
 */
export function computeMonthTotalsWithFees({
  courseCollected = 0,
  teacherShare = 0,
  registrationFeesTotal = 0,
}) {
  const courses = roundMoney(courseCollected);
  const teachers = roundMoney(teacherShare);
  const fees = roundMoney(registrationFeesTotal);
  const monthCollected = roundMoney(courses + fees);
  const schoolShare = roundMoney(Math.max(0, courses - teachers) + fees);
  return {
    courseCollected: courses,
    registrationFeesTotal: fees,
    monthCollected,
    teacherShare: teachers,
    schoolShare,
  };
}
