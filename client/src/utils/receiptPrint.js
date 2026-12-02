import { api } from '../api/client';
import { printHtml } from './printHtml';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function printReceipt(paymentId) {
  const d = await api('/receipts/for-payment/' + paymentId);
  const r = d.receipt;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Reçu ${escapeHtml(r.receipt_number)}</title>
<style>
  body { font-family: system-ui, sans-serif; padding: 24px; color: #111; }
  h2 { margin: 0 0 16px; }
</style>
</head><body>
    <h2>${escapeHtml(r.schoolName || 'GSM Sidi Moumen')}</h2>
    <p><strong>Reçu N°</strong> ${escapeHtml(r.receipt_number)}</p>
    <p><strong>Élève :</strong> ${escapeHtml(r.student)}</p>
    <p><strong>Niveau :</strong> ${escapeHtml(r.level)}</p>
    <p><strong>Matières :</strong> ${escapeHtml(r.subjects)}</p>
    <p><strong>Montant payé :</strong> ${Number(r.paid).toFixed(0)} DH</p>
    <p><strong>Date :</strong> ${escapeHtml(r.payment_date)}</p>
    <p><strong>Prochaine échéance :</strong> ${escapeHtml(r.next_due || '—')}</p>
    <p style="margin-top:40px;">Signature / cachet</p>
</body></html>`;
  await printHtml(html);
}
