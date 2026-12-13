import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';
import Modal, { Toast } from '../../components/shared/Modal';
import { printReceipt } from '../../utils/receiptPrint';
import { formatDateFr } from '../../utils/whatsapp';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMoney } from '../../utils/format';
import StudentId from '../../components/ui/StudentId';

export default function SecReceipts() {
  const [payments, setPayments] = useState([]);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [preview, setPreview] = useState(null);

  async function load() {
    setErr(null);
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    const d = await api('/payments?' + qs.toString());
    setPayments((d.payments || []).filter((p) => p.receipt_number || p.receipt_generated));
  }

  useEffect(() => {
    load().catch((e) => setErr(e.message));
  }, []);

  usePaymentRefresh(() => {
    load().catch(() => {});
  });

  async function previewReceipt(p) {
    try {
      const d = await api('/receipts/for-payment/' + p.id);
      setPreview(d.receipt);
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  return (
    <div>
      <div className="topbar">
        <div>
          <h2>Reçus</h2>
          <p className="muted page-subtitle">Consulter, imprimer ou réimprimer les reçus.</p>
        </div>
      </div>

      <Toast type="error" message={err} onClose={() => setErr(null)} />

      <div className="filters-bar card">
        <input placeholder="Rechercher un élève" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className="btn secondary btn-sm" onClick={() => load().catch(() => {})}>Rechercher</button>
      </div>

      <div className="card table-card">
        <table className="table table-simple">
          <thead>
            <tr>
              <th>Date</th>
              <th>Élève</th>
              <th>Montant</th>
              <th>N° reçu</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {payments.length === 0 && (
              <tr><td colSpan={5} className="empty-state">Aucun reçu. Les reçus sont créés automatiquement à chaque paiement.</td></tr>
            )}
            {payments.map((p) => (
              <tr key={p.id}>
                <td>{formatDateFr(p.payment_date)}</td>
                <td>{p.student_name} <StudentId id={p.student_id} /></td>
                <td>{formatMoney(p.amount)}</td>
                <td>{p.receipt_number || '—'}</td>
                <td>
                  <div className="action-group">
                    <button type="button" className="btn secondary btn-sm" onClick={() => previewReceipt(p)}>Voir</button>
                    <button type="button" className="btn btn-sm" onClick={() => printReceipt(p.id).catch((e) => setErr(e.message))}>Imprimer</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview && (
        <Modal title={`Reçu ${preview.receipt_number}`} onClose={() => setPreview(null)}>
          <div className="summary-list">
            <div><strong>Élève :</strong> {preview.student}</div>
            <div><strong>Niveau :</strong> {preview.level}</div>
            <div><strong>Montant :</strong> {formatMoney(preview.paid)}</div>
            <div><strong>Date :</strong> {formatDateFr(preview.payment_date)}</div>
          </div>
          <button
            type="button"
            className="btn btn-lg"
            style={{ marginTop: 16 }}
            onClick={() => {
              const id = payments.find((p) => p.receipt_number === preview.receipt_number)?.id;
              if (id) printReceipt(id).catch((e) => setErr(e.message));
            }}
          >
            Imprimer
          </button>
        </Modal>
      )}
    </div>
  );
}
