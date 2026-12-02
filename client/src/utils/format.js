export function formatMoney(amount) {
  const n = Math.round(Number(amount) || 0);
  return `${n.toLocaleString('fr-FR')} DH`;
}

export function formatPercent(value) {
  const n = Math.round(Number(value) || 0);
  return `${n} %`;
}

export function formatPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '—';
  if (digits.length === 10 && digits.startsWith('0')) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 6)} ${digits.slice(6, 8)} ${digits.slice(8)}`;
  }
  return String(phone);
}
