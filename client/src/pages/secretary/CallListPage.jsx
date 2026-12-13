import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import Modal, { Toast } from '../../components/shared/Modal';
import PaymentModal from '../../components/shared/PaymentModal';
import { useDataRefresh, usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatDateFr } from '../../utils/whatsapp';
import { formatMoney } from '../../utils/format';
import StudentId from '../../components/ui/StudentId';

const CALL_STATUSES = [
  { id: 'a_appeler', label: 'À appeler' },
  { id: 'appele', label: 'Appelé' },
  { id: 'a_rappeler', label: 'À rappeler' },
];

export default function CallListPage() {
  const { notifyPaymentRecorded } = useDataRefresh();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [edit, setEdit] = useState(null);
  const [history, setHistory] = useState(null);
  const [payModal, setPayModal] = useState(null);
  const [stopModal, setStopModal] = useState(null);

  const load = useCallback(async () => {
    const d = await api('/secretary/call-list');
    setData(d);
  }, []);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Erreur'));
  }, [load]);

  usePaymentRefresh(() => {
    load().catch(() => {});
  });

  async function saveCall(e) {
    e.preventDefault();
    if (!edit) return;
    try {
      await api('/secretary/call-list', {
        method: 'POST',
        body: {
          student_id: edit.student_id,
          subscription_id: edit.subscription_id,
          due_date: edit.due_date,
          status: edit.status,
          call_date: edit.call_date,
          note: edit.note,
        },
      });
      setMsg('Suivi d’appel enregistré.');
      setEdit(null);
      await load();
    } catch (ex) {
      setErr(ex.message || 'Erreur');
    }
  }

  async function openHistory(studentId) {
    try {
      const d = await api(`/secretary/call-list/${studentId}/history`);
      setHistory(d.logs || []);
    } catch (ex) {
      setErr(ex.message || 'Erreur');
    }
  }

  async function confirmStop(e) {
    e.preventDefault();
    if (!stopModal) return;
    try {
      await api(`/students/${stopModal.student_id}/stop-continuing`, {
        method: 'POST',
        body: {
          confirm: true,
          reason: stopModal.reason,
          stopped_at: stopModal.stopped_at,
        },
      });
      notifyPaymentRecorded();
      setMsg(`${stopModal.full_name} : ne souhaite plus continuer.`);
      setStopModal(null);
      await load();
    } catch (ex) {
      setErr(ex.message || 'Erreur');
    }
  }

  const rows = data?.students || [];

  return (
    <div>
      <div className="topbar">
        <div>
          <h2 style={{ margin: 0 }}>À réclamer</h2>
          <p className="muted page-subtitle">
            Retard de plus de 7 jours. Ces élèves sont à réclamer. Ils sortent de la liste dès que le mois est encaissé.
          </p>
        </div>
        <button type="button" className="btn secondary btn-sm" onClick={() => load().catch((e) => setErr(e.message))}>
          Actualiser
        </button>
      </div>

      <Toast type="success" message={msg} onClose={() => setMsg(null)} />
      <Toast type="error" message={err} onClose={() => setErr(null)} />

      <div className="card stat" style={{ marginBottom: 16, maxWidth: 280 }}>
        <div className="label">À réclamer</div>
        <div className="value">{data?.count ?? rows.length}</div>
      </div>

      <div className="card table-card">
        <table className="table table-simple">
          <thead>
            <tr>
              <th>Nom</th>
              <th>Classe</th>
              <th>Téléphone</th>
              <th>Montant dû</th>
              <th>Échéance</th>
              <th>Jours de retard</th>
              <th>Suivi</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="empty-state">
                  Aucun élève à réclamer.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.student_id} className="row-late">
                <td>{r.full_name} <StudentId id={r.student_id} levelName={r.level_name} /></td>
                <td>{r.level_name}</td>
                <td>{r.phone || '—'}</td>
                <td>{formatMoney(r.amount_due)}</td>
                <td>{formatDateFr(r.due_date)}</td>
                <td>
                  {r.days_late} jour{r.days_late > 1 ? 's' : ''}
                </td>
                <td>
                  <span className={`badge ${r.call_status === 'appele' ? 'success' : r.call_status === 'a_rappeler' ? 'warning' : 'danger'}`}>
                    {r.call_status_label}
                  </span>
                  {r.call_date ? <div className="muted">{formatDateFr(r.call_date)}</div> : null}
                  {r.call_note ? <div className="muted">{r.call_note}</div> : null}
                </td>
                <td>
                  <div className="action-group">
                    <button
                      type="button"
                      className="btn secondary btn-sm"
                      onClick={() =>
                        setEdit({
                          ...r,
                          status: r.call_status || 'a_appeler',
                          call_date: r.call_date || new Date().toISOString().slice(0, 10),
                          note: r.call_note || '',
                        })
                      }
                    >
                      Suivi
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        setPayModal({
                          subscriptionId: r.subscription_id,
                          studentId: r.student_id,
                          studentName: r.full_name,
                          levelName: r.level_name,
                          studentPhone: r.student_phone || '',
                          monthlyPrice: r.total_price || r.amount_due,
                          expectedAmount: r.amount_due,
                        })
                      }
                    >
                      Encaisser
                    </button>
                    <button type="button" className="btn secondary btn-sm" onClick={() => openHistory(r.student_id)}>
                      Historique
                    </button>
                    <button
                      type="button"
                      className="btn danger-outline btn-sm"
                      onClick={() =>
                        setStopModal({
                          student_id: r.student_id,
                          full_name: r.full_name,
                          reason: '',
                          stopped_at: new Date().toISOString().slice(0, 10),
                        })
                      }
                    >
                      Ne souhaite plus continuer
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {edit && (
        <Modal title={`Appel — ${edit.full_name}`} onClose={() => setEdit(null)}>
          <form onSubmit={saveCall}>
            <div className="field">
              <label>Statut</label>
              <select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                {CALL_STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Date</label>
              <input
                type="date"
                value={edit.call_date || ''}
                onChange={(e) => setEdit({ ...edit, call_date: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label>Note courte</label>
              <input
                maxLength={280}
                value={edit.note || ''}
                onChange={(e) => setEdit({ ...edit, note: e.target.value })}
                placeholder="Ex. pas de réponse, rappeler demain"
              />
            </div>
            <button type="submit" className="btn">
              Enregistrer
            </button>
          </form>
        </Modal>
      )}

      {history && (
        <Modal title="Historique des appels" onClose={() => setHistory(null)}>
          {history.length === 0 ? (
            <p className="muted">Aucun appel enregistré.</p>
          ) : (
            <table className="table table-simple">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Statut</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td>{formatDateFr(h.call_date || h.created_at)}</td>
                    <td>{CALL_STATUSES.find((s) => s.id === h.status)?.label || h.status}</td>
                    <td>{h.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      )}

      {stopModal && (
        <Modal title={`Ne souhaite plus continuer — ${stopModal.full_name}`} onClose={() => setStopModal(null)}>
          <p className="muted">
            Confirmation manuelle après contact. L’élève et son historique financier sont conservés. Ce statut n’est
            jamais déduit d’un retard.
          </p>
          <form onSubmit={confirmStop}>
            <div className="field">
              <label>Date</label>
              <input
                type="date"
                value={stopModal.stopped_at}
                onChange={(e) => setStopModal({ ...stopModal, stopped_at: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label>Motif *</label>
              <input
                value={stopModal.reason}
                onChange={(e) => setStopModal({ ...stopModal, reason: e.target.value })}
                required
                placeholder="Ex. ne veut plus les cours, déménagement…"
              />
            </div>
            <button type="submit" className="btn">
              Confirmer
            </button>
          </form>
        </Modal>
      )}

      {payModal && (
        <PaymentModal
          open
          onClose={() => setPayModal(null)}
          subscriptionId={payModal.subscriptionId}
          studentId={payModal.studentId}
          studentName={payModal.studentName}
          levelName={payModal.levelName}
          studentPhone={payModal.studentPhone}
          monthlyPrice={payModal.monthlyPrice}
          expectedAmount={payModal.expectedAmount}
          onSuccess={async () => {
            setPayModal(null);
            notifyPaymentRecorded();
            await load();
          }}
        />
      )}
    </div>
  );
}
