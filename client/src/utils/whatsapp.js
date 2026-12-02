/** Normalise un numéro marocain vers 212XXXXXXXXX. */
export function normalizeMoroccanPhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  digits = digits.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('212')) {
    const national = digits.slice(3).replace(/^0/, '');
    return national.length === 9 ? `212${national}` : null;
  }
  if (digits.startsWith('0')) {
    const national = digits.slice(1);
    return national.length === 9 ? `212${national}` : null;
  }
  if (digits.length === 9 && /^[567]/.test(digits)) return `212${digits}`;
  return null;
}

export function formatDateFr(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function paymentReminderMessage(name, amount, dueDate) {
  const due = formatDateFr(dueDate);
  return `Bonjour ${name},\npetit rappel concernant ton abonnement GSM.\nTon échéance de ${Number(amount).toFixed(0)} DH est arrivée${due !== '—' ? ` (${due})` : ''}.\nMerci.`;
}

export function latePaymentReminderMessage(name, remaining, dueDate, lang = 'fr') {
  const firstName = (name || '').trim().split(/\s+/)[0] || name;
  const due = formatDateFr(dueDate);
  const amount = Number(remaining || 0).toFixed(0);
  if (lang === 'ar') {
    return `السلام عليكم ${firstName}،\nنذكّركم بأن الواجب الشهري لمركز GSM لهذا الشهر لم يُؤدَّ بعد.\nالمبلغ المتبقي: ${amount} درهم${due !== '—' ? ` (تاريخ الاستحقاق ${due})` : ''}.\nالمرجو تسوية وضعيتكم. شكراً لكم.`;
  }
  return `Bonjour ${firstName},\nnous vous rappelons que la mensualité GSM de ce mois n’a pas encore été réglée.\nMontant restant : ${amount} DH${due !== '—' ? ` (échéance du ${due})` : ''}.\nMerci de régulariser votre situation.`;
}

export function retargetingMessage(name, missingSubjects) {
  const list = (missingSubjects || []).join(', ');
  return `Bonjour ${name},\nGSM propose des cours de : ${list}.\nIntéressé(e) ? Réponds à ce message.`;
}

export function openWhatsApp(phone, message) {
  const num = normalizeMoroccanPhone(phone);
  if (!num) {
    window.alert('Aucun numéro de téléphone valide pour cet élève.');
    return;
  }
  window.open(`https://wa.me/${num}?text=${encodeURIComponent(message || '')}`, '_blank');
}

export function openWhatsAppUrl(url) {
  if (!url) {
    window.alert('Aucun numéro WhatsApp disponible.');
    return;
  }
  window.open(url, '_blank');
}
