import React, { useEffect, useState } from 'react';
import Modal from './Modal';
import { api } from '../../api/client';
import { printReceipt } from '../../utils/receiptPrint';
import { useDataRefresh } from '../../context/DataRefreshContext';
import { formatMoney } from '../../utils/format';

export default function PaymentModal({
  open,
  onClose,
  subscriptionId,
  studentId,
  studentName,
  levelName,
  studentPhone,
  monthlyPrice,
  expectedAmount,
  onSuccess,
}) {
  const { notifyPaymentRecorded } = useDataRefresh();
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState(null);
  const [success, setSuccess] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const base = monthlyPrice != null && monthlyPrice !== '' ? monthlyPrice : expectedAmount;
    setPhone(studentPhone || '');
    setPrice(base != null && base !== '' ? String(Math.round(Number(base) || 0)) : '');
    setAmount('');
    setErr(null);
    setSuccess(null);
  }, [open, subscriptionId, studentPhone, monthlyPrice, expectedAmount]);

  if (!open) return null;

  function resetAndClose() {
    setAmount('');
    setErr(null);
    setSuccess(null);
    onClose();
  }

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    const monthly = Number(price);
    if (!(monthly > 0)) {
      setErr('Indiquez le prix du mois.');
      return;
    }
    const payAmount = amount !== '' ? Number(amount) : monthly;
    if (!(payAmount > 0)) {
      setErr('Indiquez le montant encaissé.');
      return;
    }
    setLoading(true);
    try {
      const res = await api('/payments', {
        method: 'POST',
        body: {
          subscription_id: Number(subscriptionId),
          student_id: studentId ? Number(studentId) : undefined,
          student_phone: phone.trim(),
          monthly_price: monthly,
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
    } catch (ex) {
      setErr(ex.message || 'Erreur');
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
        <p><strong>Prix actuel :</strong> {formatMoney(monthlyPrice ?? expectedAmount)}</p>
      </div>
      <form onSubmit={submit}>
        <div className="field">
          <label>Numéro de téléphone</label>
          <input
            type="tel"
            inputMode="tel"
            placeholder="06…"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <div className="field">
          <label>Prix du mois (DH)</label>
          <input
            type="number"
            min="1"
            step="1"
            required
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </div>
        <div className="field">
          <label>Montant encaissé (DH)</label>
          <input
            type="number"
            min="1"
            step="1"
            placeholder={price || '0'}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <p className="muted">Laissez vide pour encaisser le prix du mois.</p>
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
