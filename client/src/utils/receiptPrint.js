import { api } from '../api/client';
import { printHtml } from './printHtml';
import { reportHeaderHtml, reportStyles } from '../logic/reportHtml';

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
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Reçu ${escapeHtml(r.receipt_number)}</title>
<style>${reportStyles(false)}
  .receipt { max-width: 560px; margin: 0 auto; }
  .receipt-number { display: flex; justify-content: space-between; align-items: center; margin: 4px 0 14px; }
  .receipt-number strong { font-size: 13px; }
  .receipt-amount { text-align: center; padding: 18px; border-radius: 14px; background: linear-gradient(125deg, #f6f0ff, #fbfafd); border: 1px solid #dccbf3; margin-bottom: 14px; }
  .receipt-amount span { display: block; color: #726b85; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; }
  .receipt-amount strong { display: block; font-size: 30px; font-weight: 800; color: #4c1c82; margin-top: 4px; }
  .receipt-sign { display: flex; justify-content: space-between; margin-top: 46px; color: #726b85; }
  .receipt-sign div { width: 45%; border-top: 1px dashed #cbc3da; padding-top: 6px; }
</style>
</head><body><div class="receipt">
  ${reportHeaderHtml(r.schoolName || 'GSM Mohammedia', 'Reçu de paiement')}
  <div class="receipt-number"><strong>Reçu N° ${escapeHtml(r.receipt_number)}</strong><span class="muted">Date : ${escapeHtml(r.payment_date)}</span></div>
  <div class="receipt-amount"><span>Montant payé</span><strong>${Number(r.paid).toFixed(0)} DH</strong></div>
  <table class="report-table"><tbody>
    <tr><td style="width:38%"><strong>Élève</strong></td><td>${escapeHtml(r.student)}</td></tr>
    <tr><td><strong>Niveau</strong></td><td>${escapeHtml(r.level)}</td></tr>
    <tr><td><strong>Matières</strong></td><td>${escapeHtml(r.subjects)}</td></tr>
    <tr><td><strong>Prochaine échéance</strong></td><td>${escapeHtml(r.next_due || '—')}</td></tr>
  </tbody></table>
  <div class="receipt-sign"><div>Signature du parent</div><div>Signature / cachet GSM</div></div>
</div></body></html>`;
  await printHtml(html);
}
