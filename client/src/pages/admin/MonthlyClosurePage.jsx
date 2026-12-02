import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import MonthPicker from '../../components/shared/MonthPicker';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMonthLabel } from '../../utils/month';

const DH = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR')} DH`;

function Stat({ label, value, hint, tone }) {
  return (
    <div className={`card stat${tone ? ` stat-${tone}` : ''}`}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

function formatDateTime(value) {
  if (!value) return '—';
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

export default function MonthlyClosurePage() {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setErr(null);
    api(`/monthly-closure/${month}`)
      .then(setState)
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [month]);

  useEffect(load, [load]);
  usePaymentRefresh(load);

  useEffect(() => {
    setMsg(null);
  }, [month]);

  async function doClose() {
    setBusy(true);
    setErr(null);
    try {
      setState(await api(`/monthly-closure/${month}/close`, { method: 'POST' }));
      setConfirmClose(false);
      setMsg(`${formatMonthLabel(month)} est clôturé. Les montants sont figés.`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function doReopen() {
    setBusy(true);
    setErr(null);
    try {
      setState(await api(`/monthly-closure/${month}/reopen`, { method: 'POST', body: { reason } }));
      setReopenOpen(false);
      setReason('');
      setMsg(`${formatMonthLabel(month)} est réouvert. Les corrections sont de nouveau possibles.`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const s = state?.summary;
  const isClosed = !!state?.is_closed;
  const live = state?.live_summary;
  const drift = isClosed && live && Math.abs((live.collected_total || 0) - (s?.collected_total || 0)) > 0.5;

  return (
    <div>
      <div className="topbar" style={{ gap: 12, alignItems: 'center' }}>
        <MonthPicker month={month} onChange={setMonth} />
        {isClosed ? (
          <span className="badge danger">Clôturé</span>
        ) : state?.closure?.status === 'reopened' ? (
          <span className="badge warning">Réouvert</span>
        ) : (
          <span className="badge success">Ouvert</span>
        )}
      </div>

      {msg && <div className="card toast-success">{msg}</div>}
      {err && <div className="card toast-error">{err}</div>}

      {loading && !s && <div className="card">Chargement…</div>}

      {s && (
        <>
          {isClosed && (
            <div className="card" style={{ marginBottom: 16 }}>
              <strong>Mois clôturé le {formatDateTime(state.closure?.closed_at)}.</strong>
              <p className="muted" style={{ margin: '6px 0 0' }}>
                Les montants affichés sont figés. Aucun paiement daté de ce mois ne peut être enregistré
                tant qu'il n'est pas réouvert.
              </p>
              {drift && (
                <p className="muted" style={{ margin: '6px 0 0' }}>
                  Valeur actuelle hors clôture : {DH(live.collected_total)} encaissés.
                </p>
              )}
            </div>
          )}

          <div className="grid cols-4" style={{ marginBottom: 16 }}>
            <Stat label="Total attendu" value={DH(s.expected_total)} />
            <Stat label="Total encaissé" value={DH(s.collected_total)} />
            <Stat
              label="Reste à encaisser"
              value={DH(s.remaining_total)}
              hint={`${s.collection_rate}% encaissé`}
              tone={s.remaining_total > 0 ? 'warning' : undefined}
            />
            <Stat label="Élèves payés" value={s.students_paid} hint={`sur ${s.students_total} élèves`} />
            <Stat label="Partiellement payés" value={s.students_partial} />
            <Stat label="En retard" value={s.students_late} tone={s.students_late ? 'danger' : undefined} />
            <Stat label="Part professeurs" value={DH(s.teacher_share_total)} />
            <Stat label="Part GSM" value={DH(s.school_share_total)} />
            <Stat label="Professeurs payés" value={s.teachers_paid_count} />
            <Stat
              label="Professeurs restant à payer"
              value={s.teachers_remaining_count}
              hint={DH(s.teachers_remaining_total)}
              tone={s.teachers_remaining_count ? 'warning' : undefined}
            />
          </div>

          <div
            className="card"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}
          >
            {!isClosed ? (
              <>
                <div>
                  <h3 style={{ margin: 0 }}>Clôturer {formatMonthLabel(month)}</h3>
                  <p className="muted" style={{ margin: '4px 0 0' }}>
                    Fige les montants du mois et bloque les nouvelles écritures financières.
                  </p>
                </div>
                <button type="button" className="btn" disabled={busy} onClick={() => setConfirmClose(true)}>
                  Clôturer le mois
                </button>
              </>
            ) : (
              <>
                <div>
                  <h3 style={{ margin: 0 }}>Correction exceptionnelle</h3>
                  <p className="muted" style={{ margin: '4px 0 0' }}>
                    La réouverture demande un motif et reste tracée dans le journal d'activité.
                  </p>
                </div>
                <button type="button" className="btn secondary" disabled={busy} onClick={() => setReopenOpen(true)}>
                  Réouvrir le mois
                </button>
              </>
            )}
          </div>

          {state.events?.length > 0 && (
            <div className="card" style={{ marginTop: 16 }}>
              <h3 style={{ marginTop: 0 }}>Historique des clôtures</h3>
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Action</th>
                    <th>Utilisateur</th>
                    <th>Motif</th>
                  </tr>
                </thead>
                <tbody>
                  {state.events.map((e) => (
                    <tr key={e.id}>
                      <td>{formatDateTime(e.created_at)}</td>
                      <td>{e.action === 'close' ? 'Clôture' : 'Réouverture'}</td>
                      <td>{e.user_name || '—'}</td>
                      <td>{e.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {confirmClose && s && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="card modal-panel" style={{ maxWidth: 560 }}>
            <h3 style={{ marginTop: 0 }}>Clôturer {formatMonthLabel(month)} ?</h3>
            <p>Les montants suivants seront figés définitivement :</p>
            <ul style={{ lineHeight: 1.9 }}>
              <li>Total encaissé : <strong>{DH(s.collected_total)}</strong></li>
              <li>Reste à encaisser : <strong>{DH(s.remaining_total)}</strong></li>
              <li>Part professeurs : <strong>{DH(s.teacher_share_total)}</strong></li>
              <li>Part GSM : <strong>{DH(s.school_share_total)}</strong></li>
              <li>Professeurs restant à payer : <strong>{s.teachers_remaining_count}</strong></li>
            </ul>
            <p className="muted">
              Plus aucun paiement daté de ce mois ne pourra être enregistré. Pour corriger ensuite, il faudra
              réouvrir le mois en indiquant un motif.
            </p>
            <div className="action-group">
              <button type="button" className="btn" disabled={busy} onClick={doClose}>
                {busy ? 'Clôture…' : 'Confirmer la clôture'}
              </button>
              <button type="button" className="btn secondary" disabled={busy} onClick={() => setConfirmClose(false)}>
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      {reopenOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="card modal-panel" style={{ maxWidth: 520 }}>
            <h3 style={{ marginTop: 0 }}>Réouvrir {formatMonthLabel(month)}</h3>
            <div className="field">
              <label htmlFor="reopen-reason">Motif de la réouverture (obligatoire)</label>
              <textarea
                id="reopen-reason"
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Correction d'un paiement enregistré avec un mauvais montant"
              />
            </div>
            <div className="action-group">
              <button type="button" className="btn" disabled={busy || reason.trim().length < 5} onClick={doReopen}>
                {busy ? 'Réouverture…' : 'Confirmer la réouverture'}
              </button>
              <button type="button" className="btn secondary" disabled={busy} onClick={() => setReopenOpen(false)}>
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
