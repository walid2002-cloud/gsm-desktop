import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import BackButton from '../../components/shared/BackButton';
import Modal from '../../components/shared/Modal';
import { useDataRefresh, usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMoneyExact as formatMoney } from '../../utils/format';
import { buildSalaryReportHtml } from '../../logic/salaryReportHtml';
import { printHtml } from '../../utils/printHtml';
import { FileDown } from 'lucide-react';

const PAY_STATUS = {
  paye: { label: 'Payé', className: 'success' },
  partiel: { label: 'Partiellement payé', className: 'info' },
  non_paye: { label: 'À payer', className: 'warning' },
};

const VIEW_CONFIG = {
  remaining: {
    title: 'Professeurs à régler',
    subtitle: 'Professeurs avec un reste à payer pour le mois sélectionné.',
    filter: 'remaining',
    countKey: 'remaining_count',
    totalKey: 'remaining_total',
    countLabel: 'professeurs à régler',
    totalLabel: 'Total restant à payer',
    empty: 'Aucun professeur à régler pour ce mois.',
  },
  paid: {
    title: 'Professeurs payés',
    subtitle: 'Professeurs entièrement réglés pour le mois sélectionné.',
    filter: 'paid',
    countKey: 'paid_count',
    totalKey: null,
    countLabel: 'professeurs payés',
    totalLabel: null,
    empty: 'Aucun professeur entièrement payé pour ce mois.',
  },
  all: {
    title: 'Paie professeurs',
    subtitle: 'Vue complète de la paie professeurs pour le mois sélectionné.',
    filter: 'all',
    countKey: 'remaining_count',
    totalKey: 'remaining_total',
    countLabel: 'professeurs à régler',
    totalLabel: 'Total restant à payer',
    empty: 'Aucun professeur actif.',
  },
};

function formatMonthLabel(monthStr) {
  const [y, m] = monthStr.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

export default function TeachersPayrollPage({ defaultView = 'remaining', embedded = false }) {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const view = params.get('view') || defaultView;
  const config = VIEW_CONFIG[view] || VIEW_CONFIG.remaining;

  const { notifyPaymentRecorded } = useDataRefresh();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [period, setPeriod] = useState(null);
  const [err, setErr] = useState(null);
  const [payModal, setPayModal] = useState(null);
  const [payAmount, setPayAmount] = useState('');

  const load = useCallback(async () => {
    setErr(null);
    const data = await api(`/teacher-payments/monthly?month=${month}&filter=${config.filter}`);
    setRows(data.rows || []);
    setSummary(data.summary || null);
    setPeriod({ start: data.period_start, end: data.period_end });
  }, [month, config.filter]);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Erreur'));
  }, [load]);

  usePaymentRefresh(() => {
    load().catch(() => {});
  });

  const displayCount = useMemo(() => {
    if (!summary) return rows.length;
    if (view === 'paid') return summary.paid_count ?? rows.length;
    if (view === 'remaining' || view === 'all') return summary.remaining_count ?? rows.length;
    return rows.length;
  }, [summary, rows.length, view]);

  function openPay(row) {
    setPayModal(row);
    // Montant exact (centimes compris) : sinon il reste quelques centimes « à payer »
    setPayAmount(row.balance > 0 ? String(Math.round(Number(row.balance) * 100) / 100) : '');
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
      setPayModal(null);
      notifyPaymentRecorded();
      await load();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  async function downloadSlip(teacherId) {
    setErr(null);
    try {
      const board = await api(`/salaires?month=${month}`);
      if (!(board.cards || []).some((c) => Number(c.teacher_id) === Number(teacherId))) {
        setErr('Aucun élève payé ce mois pour ce professeur : pas de fiche à imprimer.');
        return;
      }
      printHtml(buildSalaryReportHtml(board, { teacherId, monthLabel: formatMonthLabel(month) }));
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  function openTeacherDetail(teacherId) {
    nav(`/adm/profs?tab=paie&teacher=${teacherId}&month=${month}`);
  }

  return (
    <div>
      <div className="topbar">
        <div>
          {!embedded && (
            <>
              <div className="nav-back-row">
                <BackButton onClick={() => nav('/adm')} label="Retour" ariaLabel="Retour au tableau de bord" />
              </div>
              <h2 style={{ margin: 0 }}>{config.title}</h2>
            </>
          )}
          <p className="muted page-subtitle">
            {formatMonthLabel(month)} — {config.subtitle}
          </p>
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label>Mois</label>
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
      </div>

      {err && <div className="card toast-error">{err}</div>}

      {summary && (
        <div className="grid cols-2 kpi-row">
          <div className="card stat stat-danger">
            <div className="label">
              {displayCount} {config.countLabel}
            </div>
            <div className="value">{displayCount}</div>
          </div>
          {config.totalKey && summary[config.totalKey] != null && (
            <div className="card stat stat-warning">
              <div className="label">{config.totalLabel}</div>
              <div className="value">{formatMoney(summary[config.totalKey])}</div>
            </div>
          )}
        </div>
      )}

      <div className="card table-card" style={{ overflowX: 'auto' }}>
        <table className="table table-simple">
          <thead>
            <tr>
              <th>Professeur</th>
              <th>Classes</th>
              <th>Matières</th>
              <th>Élèves payés</th>
              <th>Montant dû</th>
              <th>Déjà payé</th>
              <th>Reste</th>
              <th>Statut</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="empty-state">
                  {config.empty}
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const st = PAY_STATUS[r.status] || PAY_STATUS.non_paye;
              return (
                <tr key={r.teacher_id}>
                  <td>{r.teacher_name}</td>
                  <td>{r.level_names || '—'}</td>
                  <td>{r.subject_names || '—'}</td>
                  <td>{r.paid_student_count ?? r.student_count} élève{(r.paid_student_count ?? r.student_count) > 1 ? 's' : ''} payé{(r.paid_student_count ?? r.student_count) > 1 ? 's' : ''}</td>
                  <td>{formatMoney(r.teacher_share)}</td>
                  <td>{formatMoney(r.paid)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}><strong>{formatMoney(r.balance)}</strong></td>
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
                        className="btn secondary btn-sm allow-readonly"
                        style={{ borderRadius: 8, padding: '5px 12px', whiteSpace: 'nowrap' }}
                        onClick={() => downloadSlip(r.teacher_id)}
                        title="Fiche de paie PDF"
                        aria-label={`Fiche de paie PDF de ${r.teacher_name}`}
                      >
                        <FileDown size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn secondary btn-sm"
                        style={{ borderRadius: 8, padding: '5px 12px', whiteSpace: 'nowrap' }}
                        onClick={() => openTeacherDetail(r.teacher_id)}
                      >
                        Voir
                      </button>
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
            <p>
              <strong>Professeur :</strong> {payModal.teacher_name}
            </p>
            <p>
              <strong>Mois :</strong> {formatMonthLabel(month)}
            </p>
            <p>
              <strong>Montant dû :</strong> {formatMoney(payModal.teacher_share)}
            </p>
            <p>
              <strong>Déjà payé :</strong> {formatMoney(payModal.paid)}
            </p>
            <p>
              <strong>Reste :</strong> {formatMoney(payModal.balance)}
            </p>
          </div>
          <form onSubmit={confirmPay}>
            <div className="field">
              <label>Montant versé</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-lg">
              Confirmer le paiement
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
