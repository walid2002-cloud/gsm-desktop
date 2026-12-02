import React, { useState } from 'react';
import Modal from './Modal';
import { api } from '../../api/client';
import { printReceipt } from '../../utils/receiptPrint';
import { useDataRefresh } from '../../context/DataRefreshContext';
import { formatMoney } from '../../utils/format';

export default function PaymentModal({ open, onClose, subscriptionId, studentName, levelName, expectedAmount, onSuccess }) {
  const { notifyPaymentRecorded } = useDataRefresh();
  const [amount, setAmount] = useState('');
  const [err, setErr] = useState(null);
  const [success, setSuccess] = useState(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const expected = Number(expectedAmount || 0);

  function resetAndClose() {
    setAmount('');
    setErr(null);
    setSuccess(null);
    onClose();
  }

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      const payAmount = amount !== '' ? Number(amount) : expected;
      const res = await api('/payments', {
        method: 'POST',
        body: {
          subscription_id: Number(subscriptionId),
          amount: payAmount,
          payment_method: 'especes',
          payment_date: new Date().toISOString().slice(0, 10),
          is_monthly_renewal: true,
        },
      });
      notifyPaymentRecorded();
      try {
        if (onSuccess) await onSuccess();
      } catch {
        /* le paiement est déjà enregistré ; le rafraîchissement global prend le relais */
      }
      setSuccess({ paymentId: res.payment_id, receiptNumber: res.receipt_number });
    } catch (e) {
      setErr(e.message || 'Erreur');
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <Modal title="Paiement enregistré" onClose={resetAndClose}>
        <p className="success-banner">Le paiement a bien été enregistré. Le reçu a été créé automatiquement.</p>
        {success.receiptNumber && <p className="muted">Reçu n° {success.receiptNumber}</p>}
        <div className="modal-actions-lg">
          <button type="button" className="btn btn-lg" onClick={() => printReceipt(success.paymentId)}>
            Imprimer le reçu
          </button>
          <button type="button" className="btn secondary btn-lg" onClick={resetAndClose}>
            Fermer
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Encaisser" onClose={resetAndClose}>
      {err && <p className="form-error">{err}</p>}
      <div className="payment-summary">
        <p><strong>Élève :</strong> {studentName}</p>
        {levelName && <p><strong>Classe :</strong> {levelName}</p>}
        <p><strong>Montant attendu :</strong> {formatMoney(expected)}</p>
      </div>
      <form onSubmit={submit}>
        <div className="field">
          <label>Montant payé</label>
          <input
            type="number"
            min="0"
            step="1"
            placeholder={String(expected.toFixed(0))}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <div className="field">
          <label>Date</label>
          <input type="date" value={new Date().toISOString().slice(0, 10)} readOnly />
        </div>
        <button type="submit" className="btn btn-lg" disabled={loading}>
          {loading ? 'Enregistrement…' : 'Valider le paiement'}
        </button>
      </form>
    </Modal>
  );
}
