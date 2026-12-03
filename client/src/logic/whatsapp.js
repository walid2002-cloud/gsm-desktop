/** Liens WhatsApp (même règles que server/src/services/whatsappService.js). */
const MOROCCO_CODE = '212';

export function normalizeMoroccanPhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  digits = digits.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith(MOROCCO_CODE)) {
    const national = digits.slice(MOROCCO_CODE.length);
    const cleaned = national.startsWith('0') ? national.slice(1) : national;
    return cleaned.length === 9 ? MOROCCO_CODE + cleaned : null;
  }
  if (digits.startsWith('0')) {
    const cleaned = digits.slice(1);
    return cleaned.length === 9 ? MOROCCO_CODE + cleaned : null;
  }
  if (digits.length === 9 && /^[567]/.test(digits)) return MOROCCO_CODE + digits;
  return null;
}

export function formatMoroccanPhone(raw) {
  const n = normalizeMoroccanPhone(raw);
  if (!n) return raw || '';
  const national = '0' + n.slice(MOROCCO_CODE.length);
  return national.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
}

export function buildWhatsAppUrl(phone, message) {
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

export function latePaymentReminder({ fullName, remaining, dueDate, lang = 'fr' }) {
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

export function buildWhatsAppPayload({ studentPhone, parentPhone, fullName, remaining, dueDate }) {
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
