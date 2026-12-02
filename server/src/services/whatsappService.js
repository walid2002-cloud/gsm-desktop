/**
 * Normalisation des numéros marocains et construction des liens WhatsApp.
 *
 * Source unique : le serveur renvoie déjà le lien prêt à l'emploi dans ses
 * réponses, afin qu'aucun écran n'ait à réimplémenter la logique d'indicatif.
 *
 * Formats acceptés en entrée :
 *   0612345678, 06 12 34 56 78, +212612345678, 212612345678, 0712345678
 * Sortie : 212XXXXXXXXX
 */

const MOROCCO_CODE = '212';

/**
 * @param {string} raw numéro tel que saisi
 * @returns {string|null} numéro international sans « + », ou null si inexploitable
 */
function normalizeMoroccanPhone(raw) {
  if (!raw) return null;

  let digits = String(raw).replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  digits = digits.replace(/\D/g, '');
  if (!digits) return null;

  // 00212... → 212...
  if (digits.startsWith('00')) digits = digits.slice(2);

  // Déjà international.
  if (digits.startsWith(MOROCCO_CODE)) {
    const national = digits.slice(MOROCCO_CODE.length);
    // Tolère un 0 parasite après l'indicatif (2120612345678).
    const cleaned = national.startsWith('0') ? national.slice(1) : national;
    return cleaned.length === 9 ? MOROCCO_CODE + cleaned : null;
  }

  // National : 0XXXXXXXXX (10 chiffres).
  if (digits.startsWith('0')) {
    const cleaned = digits.slice(1);
    return cleaned.length === 9 ? MOROCCO_CODE + cleaned : null;
  }

  // Saisi sans indicatif ni 0 : 6XXXXXXXX / 7XXXXXXXX / 5XXXXXXXX.
  if (digits.length === 9 && /^[567]/.test(digits)) return MOROCCO_CODE + digits;

  return null;
}

/** Affichage lisible : 06 12 34 56 78. */
function formatMoroccanPhone(raw) {
  const n = normalizeMoroccanPhone(raw);
  if (!n) return raw || '';
  const national = '0' + n.slice(MOROCCO_CODE.length);
  return national.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
}

/** Lien wa.me, ou null si le numéro n'est pas exploitable. */
function buildWhatsAppUrl(phone, message) {
  const n = normalizeMoroccanPhone(phone);
  if (!n) return null;
  const text = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${n}${text}`;
}

function formatDateFr(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function firstName(fullName) {
  return String(fullName || '').trim().split(/\s+/)[0] || '';
}

/** Rappel d'impayé, en français ou en arabe. */
function latePaymentReminder({ fullName, remaining, dueDate, lang = 'fr' }) {
  const amount = Math.round(Number(remaining) || 0);
  const due = formatDateFr(dueDate);

  if (lang === 'ar') {
    return [
      `السلام عليكم ${firstName(fullName)}،`,
      `نذكّركم بأن الواجب الشهري لمركز GSM لهذا الشهر لم يُؤدَّ بعد.`,
      due ? `المبلغ المتبقي: ${amount} درهم (تاريخ الاستحقاق ${due}).` : `المبلغ المتبقي: ${amount} درهم.`,
      `المرجو تسوية وضعيتكم. شكراً لكم.`,
    ].join('\n');
  }

  return [
    `Bonjour ${firstName(fullName)},`,
    `nous vous rappelons que la mensualité GSM de ce mois n’a pas encore été réglée.`,
    due ? `Montant restant : ${amount} DH (échéance du ${due}).` : `Montant restant : ${amount} DH.`,
    `Merci de régulariser votre situation.`,
  ].join('\n');
}

/**
 * Bloc WhatsApp prêt à consommer par le frontend.
 * `phone` privilégie le numéro de l'élève, avec repli sur celui du parent.
 */
function buildWhatsAppPayload({ studentPhone, parentPhone, fullName, remaining, dueDate }) {
  const phone = normalizeMoroccanPhone(studentPhone) ? studentPhone : parentPhone;
  const normalized = normalizeMoroccanPhone(phone);
  return {
    phone_e164: normalized,
    phone_display: normalized ? formatMoroccanPhone(phone) : null,
    whatsapp_available: !!normalized,
    whatsapp_url_fr: buildWhatsAppUrl(phone, latePaymentReminder({ fullName, remaining, dueDate, lang: 'fr' })),
    whatsapp_url_ar: buildWhatsAppUrl(phone, latePaymentReminder({ fullName, remaining, dueDate, lang: 'ar' })),
  };
}

module.exports = {
  MOROCCO_CODE,
  normalizeMoroccanPhone,
  formatMoroccanPhone,
  buildWhatsAppUrl,
  latePaymentReminder,
  buildWhatsAppPayload,
};
