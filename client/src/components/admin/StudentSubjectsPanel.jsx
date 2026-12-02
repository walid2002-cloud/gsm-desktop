import React, { useMemo, useState } from 'react';
import Modal from '../shared/Modal';
import { api } from '../../api/client';
import { formatDateFr } from '../../utils/whatsapp';

const STATUS_BADGE = {
  active: 'success',
  stopped: 'warning',
  cancelled: 'danger',
  previous: 'info',
  never: 'muted',
};

const FILTERS = [
  { id: 'all', label: 'Tous' },
  { id: 'active', label: 'En cours' },
  { id: 'never', label: 'Jamais suivies' },
  { id: 'stopped', label: 'Arrêtées' },
  { id: 'cancelled', label: 'Annulées' },
];

function eventLabel(ev) {
  if (ev.type === 'start') return 'Début';
  if (ev.type === 'stopped') return 'Arrêtée';
  if (ev.type === 'cancelled') return 'Annulée';
  if (ev.type === 'ended') return 'Fin période';
  return ev.type;
}

export default function StudentSubjectsPanel({
  analysis,
  studentId,
  activeSubscriptionId,
  onWhatsApp,
  onAddToEnrollment,
  onRefresh,
}) {
  const [filter, setFilter] = useState('all');
  const [historyOpen, setHistoryOpen] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmAdd, setConfirmAdd] = useState(null);

  const summary = analysis?.summary || {};
  const subjects = analysis?.subjects || [];

  const filtered = useMemo(() => {
    if (filter === 'all') return subjects;
    if (filter === 'stopped') return subjects.filter((s) => s.status === 'stopped' || s.status === 'previous');
    return subjects.filter((s) => s.status === filter);
  }, [subjects, filter]);

  const current = subjects.filter((s) => s.status === 'active');
  const others = filtered.filter((s) => s.status !== 'active');

  async function openHistory(subject) {
    setHistoryOpen(subject);
    setHistoryLoading(true);
    setHistoryData(null);
    try {
      const d = await api(`/retargeting/student/${studentId}/subjects/${subject.id}/history`);
      setHistoryData(d);
    } catch {
      setHistoryData(null);
    } finally {
      setHistoryLoading(false);
    }
  }

  async function disableRetargeting(subject) {
    try {
      await api(`/retargeting/history/${studentId}/${subject.id}`, {
        method: 'PATCH',
        body: { status: 'cancelled', exclude_retarget: true },
      });
      onRefresh?.();
    } catch {
      /* ignore */
    }
  }

  async function markCancelled(subject) {
    try {
      await api(`/retargeting/history/${studentId}/${subject.id}`, {
        method: 'PATCH',
        body: { status: 'cancelled' },
      });
      onRefresh?.();
    } catch {
      /* ignore */
    }
  }

  function handleWhatsApp(subject, mode = 'propose') {
    onWhatsApp?.(studentId, subject.id, mode);
  }

  if (!analysis) return null;

  return (
    <section className="profile-block subjects-opportunities">
      <h4>Matières &amp; opportunités</h4>
      <p className="muted subjects-level-hint">Niveau : {analysis.level_name}</p>

      <div className="subjects-summary-chips">
        <span className="summary-chip">{summary.active || 0} en cours</span>
        <span className="summary-chip">{summary.never || 0} jamais suivies</span>
        <span className="summary-chip">{(summary.stopped || 0) + (summary.previous || 0)} anciennes</span>
        <span className="summary-chip">{summary.cancelled || 0} annulées</span>
      </div>

      <div className="subjects-filter-row">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`btn btn-xs ${filter === f.id ? '' : 'secondary'}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {current.length > 0 && (filter === 'all' || filter === 'active') && (
        <div className="subjects-group">
          <h5>Matières actuelles</h5>
          <div className="subject-cards">
            {current.map((s) => (
              <div key={s.id} className="subject-row-card subject-row-active">
                <div className="subject-row-main">
                  <strong>{s.name}</strong>
                  <span className={`badge ${STATUS_BADGE.active}`}>{s.status_label}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {others.length > 0 && (
        <div className="subjects-group">
          <h5>{filter === 'all' ? 'Autres matières du niveau' : 'Matières filtrées'}</h5>
          <div className="subject-cards">
            {others.map((s) => (
              <div key={s.id} className={`subject-row-card subject-row-${s.status}`}>
                <div className="subject-row-main">
                  <strong>{s.name}</strong>
                  <span className={`badge ${STATUS_BADGE[s.status] || 'muted'}`}>{s.status_label}</span>
                </div>
                {s.ended_at && (
                  <p className="subject-row-meta muted">
                    {s.status === 'cancelled' ? 'Annulée' : 'Arrêtée'} le {formatDateFr(s.ended_at)}
                  </p>
                )}
                {s.timeline_summary && s.status !== 'never' && !s.ended_at && (
                  <p className="subject-row-meta muted">Dernière période : {s.timeline_summary}</p>
                )}
                {s.exclude_retarget && s.status === 'cancelled' && (
                  <p className="subject-row-meta muted">Ne plus cibler</p>
                )}
                <div className="subject-row-actions">
                  {s.can_propose && !s.exclude_retarget && (
                    <button type="button" className="btn btn-xs" onClick={() => handleWhatsApp(s, 'propose')}>
                      WhatsApp
                    </button>
                  )}
                  {(s.status === 'stopped' || s.status === 'previous') && !s.exclude_retarget && (
                    <>
                      <button type="button" className="btn btn-xs secondary" onClick={() => openHistory(s)}>
                        Voir historique
                      </button>
                      <button type="button" className="btn btn-xs" onClick={() => handleWhatsApp(s, 'repropose')}>
                        Reproposer
                      </button>
                    </>
                  )}
                  {s.status === 'cancelled' && !s.exclude_retarget && (
                    <button type="button" className="btn btn-xs secondary" onClick={() => disableRetargeting(s)}>
                      Ne plus cibler
                    </button>
                  )}
                  {s.can_add && activeSubscriptionId && (
                    <button
                      type="button"
                      className="btn btn-xs secondary"
                      onClick={() => setConfirmAdd(s)}
                    >
                      Ajouter à l&apos;inscription
                    </button>
                  )}
                  {s.status === 'never' && (
                    <button type="button" className="btn btn-xs secondary" onClick={() => markCancelled(s)}>
                      Marquer annulée
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subjects.length === 0 && <p className="muted">Aucune matière configurée pour ce niveau.</p>}

      {historyOpen && (
        <Modal title={`Historique — ${historyOpen.name}`} onClose={() => setHistoryOpen(null)}>
          {historyLoading && <p className="muted">Chargement…</p>}
          {!historyLoading && historyData?.timeline && (
            <>
              <ul className="subject-timeline">
                {(historyData.timeline.events || []).map((ev, i) => (
                  <li key={i}>
                    <span className="timeline-date">{formatDateFr(ev.date)}</span>
                    <span className="timeline-label">{eventLabel(ev)}</span>
                  </li>
                ))}
                {historyData.timeline.events?.length === 0 && historyData.timeline.first_start && (
                  <li>
                    <span className="timeline-date">{formatDateFr(historyData.timeline.first_start)}</span>
                    <span className="timeline-label">Début</span>
                  </li>
                )}
                {historyData.timeline.events?.length === 0 && !historyData.timeline.first_start && (
                  <li className="muted">Aucun historique enregistré.</li>
                )}
              </ul>
              {historyData.timeline.last_monthly_price != null && (
                <p className="muted">
                  Prix mensuel abonnement (dernière période) :{' '}
                  {Number(historyData.timeline.last_monthly_price).toFixed(0)} DH
                </p>
              )}
            </>
          )}
        </Modal>
      )}

      {confirmAdd && (
        <Modal
          title="Ajouter une matière"
          onClose={() => setConfirmAdd(null)}
        >
          <p>
            Ajouter <strong>{confirmAdd.name}</strong> à l&apos;abonnement de{' '}
            <strong>{analysis.student?.full_name}</strong> ?
          </p>
          <p className="muted">Vous pourrez confirmer le nouveau prix mensuel et la date de début.</p>
          <div className="subject-row-actions" style={{ marginTop: '1rem' }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                onAddToEnrollment?.(confirmAdd);
                setConfirmAdd(null);
              }}
            >
              Continuer
            </button>
            <button type="button" className="btn secondary" onClick={() => setConfirmAdd(null)}>
              Annuler
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
