import React, { useRef, useState } from 'react';
import { api } from '../../api/client';
import { useDataRefresh } from '../../context/DataRefreshContext';
import { formatMonthFr } from '../../logic/registrationFees';

/**
 * Case « Frais d’inscription · 50 DH » pour le mois affiché.
 * - Paiement unique par élève (tous mois confondus).
 * - Si déjà payé dans un autre mois : affiche « Déjà payé en <mois> », impossible de facturer à nouveau.
 * - Protection anti double-clic côté client + unicité côté serveur.
 * - Décocher demande confirmation et annule uniquement cet encaissement de frais (avec trace).
 * - En cas d'erreur, rétablit l'état précédent et appelle onError.
 */
export default function RegistrationFeeCheckbox({
  studentId,
  studentName,
  month,
  checked = false,
  paidRecord = null,
  readOnly = false,
  compact = false,
  onChanged,
  onError,
}) {
  const { notifyPaymentChange } = useDataRefresh();
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);

  const paidMonth = paidRecord?.month ? String(paidRecord.month).slice(0, 7) : null;
  const currentMonth = String(month || '').slice(0, 7);
  const paidInOtherMonth = Boolean(paidMonth && currentMonth && paidMonth !== currentMonth);
  const isCheckedThisMonth = Boolean(paidMonth ? paidMonth === currentMonth : checked);

  async function handleToggle(e) {
    e.stopPropagation();
    if (readOnly || busy || lockRef.current || paidInOtherMonth) return;
    const nextPaid = !isCheckedThisMonth;
    if (!nextPaid) {
      const ok = window.confirm(
        `Annuler les frais d’inscription (50 DH) de ${studentName || 'cet élève'} pour ${formatMonthFr(currentMonth)} ?\n\nSeul l’encaissement de frais sera annulé (avec trace conservée).`
      );
      if (!ok) return;
    }
    lockRef.current = true;
    setBusy(true);
    try {
      await api('/registration-fees/toggle', {
        method: 'POST',
        body: {
          student_id: Number(studentId),
          month: currentMonth,
          paid: nextPaid,
        },
      });
      await onChanged?.(nextPaid);
      notifyPaymentChange?.();
    } catch (err) {
      onError?.(err.message || 'Impossible de mettre à jour les frais d’inscription.');
    } finally {
      setBusy(false);
      lockRef.current = false;
    }
  }

  if (paidInOtherMonth) {
    return (
      <span
        className="badge neutral"
        title={`Frais d’inscription déjà réglés en ${formatMonthFr(paidMonth)}`}
        style={{ fontSize: compact ? 11 : 12, whiteSpace: 'nowrap' }}
      >
        Déjà payé en {formatMonthFr(paidMonth)}
      </span>
    );
  }

  if (readOnly) {
    return (
      <span className={`badge ${isCheckedThisMonth ? 'ok' : 'neutral'}`} title="Frais d’inscription (50 DH)">
        {isCheckedThisMonth ? 'Frais 50 DH ✓' : 'Frais —'}
      </span>
    );
  }

  return (
    <label
      className={`reg-fee-check ${isCheckedThisMonth ? 'is-paid' : ''}`}
      onClick={(e) => e.stopPropagation()}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        cursor: busy ? 'wait' : 'pointer',
        fontSize: compact ? 12 : 13,
        whiteSpace: 'nowrap',
      }}
    >
      <input
        type="checkbox"
        checked={isCheckedThisMonth}
        disabled={busy}
        onChange={handleToggle}
      />
      <span>{compact ? 'Frais · 50 DH' : 'Frais d’inscription · 50 DH'}</span>
    </label>
  );
}
