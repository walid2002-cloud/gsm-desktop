import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';
import Modal from '../../components/shared/Modal';
import { useDataRefresh } from '../../context/DataRefreshContext';
import PrintReportButton from '../../components/shared/PrintReportButton';
import { buildTeacherReportPath } from '../../utils/reportPdf';
import { formatMoneyExact as formatMoney } from '../../utils/format';

const PAY_STATUS = {
  paye: { label: 'Payé', className: 'success' },
  partiel: { label: 'Partiellement payé', className: 'info' },
  non_paye: { label: 'À payer', className: 'warning' },
};

function formatMonthLabel(monthStr) {
  const [y, m] = monthStr.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

export default function TeachersPayTab({ onOpenTeacher, initialMonth }) {
  const { notifyPaymentRecorded } = useDataRefresh();
  const [month, setMonth] = useState(initialMonth || new Date().toISOString().slice(0, 7));
  const [rows, setRows] = useState([]);
  const [stats, setStats] = useState(null);
  const [period, setPeriod] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [payModal, setPayModal] = useState(null);
  const [payAmount, setPayAmount] = useState('');

  async function load() {
    setErr(null);
    const d = await api('/teacher-payments/monthly?month=' + month);
    setRows(d.rows || []);
    setStats(d.stats || null);
    setPeriod({ start: d.period_start, end: d.period_end });
  }

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Erreur'));
  }, [month]);

  function openPay(row) {
    setPayModal(row);
    setPayAmount(row.balance > 0 ? String(Math.round(row.balance)) : '');
  }

  async function confirmPay(e) {
    e.preventDefault();
    if (!payModal || !period) return;
    setErr(null);
    try {
      await api('/teacher-payments', {
        method: 'POST',
        body: {
          teacher_id: payModal.teacher_id,
          amount: Number(payAmount),
          period_start: period.start,
          period_end: period.end,
        },
      });
      setMsg(`Paiement enregistré pour ${payModal.teacher_name}.`);
      setPayModal(null);
      notifyPaymentRecorded();
      await load();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  return (
    <div>
      {msg && <div className="card toast-success">{msg}</div>}
      {err && <div className="card toast-error">{err}</div>}

      <div className="filters-bar card" style={{ marginBottom: 16 }}>
        <div className="field" style={{ margin: 0 }}>
          <label>Mois</label>
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <p className="muted" style={{ margin: 0, alignSelf: 'end' }}>
          {formatMonthLabel(month)}
        </p>
      </div>

      {stats && (
        <div className="grid cols-4 kpi-row">
          <div className="card stat"><div className="label">Professeurs actifs</div><div className="value">{stats.active_teachers}</div></div>
          <div className="card stat stat-warning"><div className="label">Total à payer</div><div className="value">{formatMoney(stats.total_to_pay)}</div></div>
          <div className="card stat"><div className="label">Déjà payés</div><div className="value">{stats.teachers_paid}</div></div>
          <div className="card stat stat-danger"><div className="label">Restant à régler</div><div className="value">{stats.teachers_remaining}</div></div>
        </div>
      )}

      <div className="card table-card">
        <table className="table table-simple">
          <thead>
            <tr>
              <th>Professeur</th>
              <th>Élèves payés</th>
              <th>Encaissé</th>
              <th>Rémunération due</th>
              <th>Déjà payé</th>
              <th>Reste</th>
              <th>Statut</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="empty-state">Aucun professeur actif.</td></tr>}
            {rows.map((r) => {
              const st = PAY_STATUS[r.status] || PAY_STATUS.non_paye;
              return (
                <tr key={r.teacher_id}>
                  <td>{r.teacher_name}</td>
                  <td>{r.student_count}</td>
                  <td>{formatMoney(r.collected)}</td>
                  <td>{formatMoney(r.teacher_share)}</td>
                  <td>{formatMoney(r.paid)}</td>
                  <td>{formatMoney(r.balance)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span className={`badge ${st.className}`} style={{ whiteSpace: 'nowrap' }}>{st.label}</span>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <div
                      className="action-group"
                      style={{ display: 'inline-flex', flexWrap: 'nowrap', alignItems: 'center', gap: 6 }}
                    >
                      {r.balance > 0.02 && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ borderRadius: 8, padding: '5px 12px', whiteSpace: 'nowrap' }}
                          onClick={() => openPay(r)}
                        >
                          Payer
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn secondary btn-sm"
                        style={{ borderRadius: 8, padding: '5px 12px', whiteSpace: 'nowrap' }}
                        onClick={() => onOpenTeacher?.(r.teacher_id, month)}
                      >
                        Voir
                      </button>
                      <PrintReportButton apiPath={buildTeacherReportPath(r.teacher_id, month)} label="Imprimer" />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {payModal && period && (
        <Modal title="Payer le professeur" onClose={() => setPayModal(null)}>
          <div className="payment-summary">
            <p><strong>Professeur :</strong> {payModal.teacher_name}</p>
            <p><strong>Mois :</strong> {formatMonthLabel(month)}</p>
            <p><strong>Montant dû :</strong> {formatMoney(payModal.teacher_share)}</p>
            <p><strong>Déjà payé :</strong> {formatMoney(payModal.paid)}</p>
            <p><strong>Reste :</strong> {formatMoney(payModal.balance)}</p>
          </div>
          <form onSubmit={confirmPay}>
            <div className="field">
              <label>Montant versé</label>
              <input type="number" min="0" step="1" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-lg">Confirmer le paiement</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
