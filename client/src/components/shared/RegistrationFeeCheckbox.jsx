import React, { useRef, useState } from 'react';
import { api } from '../../api/client';

/**
 * Case « Frais d’inscription · 50 DH » pour le mois affiché.
 * - Décochée par défaut.
 * - Protection anti double-clic côté client + unicité côté serveur.
 * - Décocher demande confirmation et annule uniquement cet encaissement de frais (avec trace).
 */
export default function RegistrationFeeCheckbox({
  studentId,
  studentName,
  month,
  checked = false,
  readOnly = false,
  compact = false,
  onChanged,
  onError,
}) {
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);

  async function handleToggle(e) {
    e.stopPropagation();
    if (readOnly || busy || lockRef.current) return;
    const nextPaid = !checked;
    if (!nextPaid) {
      const ok = window.confirm(
        `Annuler les frais d’inscription (50 DH) de ${studentName || 'cet élève'} pour ${month} ?\n\nSeul l’encaissement de frais sera annulé (avec trace dans le journal).`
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
          month,
          paid: nextPaid,
        },
      });
      await onChanged?.(nextPaid);
    } catch (err) {
      onError?.(err.message || 'Impossible de mettre à jour les frais d’inscription.');
    } finally {
      setBusy(false);
      lockRef.current = false;
    }
  }

  if (readOnly) {
    return (
      <span className={`badge ${checked ? 'ok' : 'neutral'}`} title="Frais d’inscription (50 DH)">
        {checked ? 'Frais 50 DH ✓' : 'Frais —'}
      </span>
    );
  }

  return (
    <label
      className={`reg-fee-check ${checked ? 'is-paid' : ''}`}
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
        checked={Boolean(checked)}
        disabled={busy}
        onChange={handleToggle}
      />
      <span>{compact ? 'Frais · 50 DH' : 'Frais d’inscription · 50 DH'}</span>
    </label>
  );
}
