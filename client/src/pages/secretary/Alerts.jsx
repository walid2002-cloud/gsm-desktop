import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import BackButton from '../../components/shared/BackButton';
import PaymentModal from '../../components/shared/PaymentModal';
import BulkCollectBar from '../../components/shared/BulkCollectBar';
import { Toast } from '../../components/shared/Modal';
import { useDataRefresh, usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatDateFr } from '../../utils/whatsapp';
import { formatMoney } from '../../utils/format';
import { collectPayments, expectedCollectAmount } from '../../utils/collectPayments';
import StudentId from '../../components/ui/StudentId';

const TABS = [
  { id: 'late', label: 'À réclamer', className: 'alert-late', countKey: 'late' },
  { id: 'today', label: "Aujourd'hui", className: 'alert-today', countKey: 'today' },
  { id: 'upcoming', label: 'À venir', className: 'alert-upcoming', countKey: 'upcoming' },
];

export default function SecAlerts() {
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState(null);
  const [filter, setFilter] = useState('today');
  const [selectedLevel, setSelectedLevel] = useState(null);
  const [err, setErr] = useState(null);
  const [payModal, setPayModal] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [collecting, setCollecting] = useState(false);
  const [flash, setFlash] = useState(null);
  const { notifyPaymentRecorded } = useDataRefresh();

  const load = useCallback(async () => {
    setErr(null);
    const d = await api('/alerts');
    setRows(d.alerts || []);
    setCounts(d.counts || null);
  }, []);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Erreur'));
  }, [load]);

  usePaymentRefresh(() => {
    load().catch(() => {});
  });

  const filtered = useMemo(
    () => rows.filter((r) => r.alertStatus === filter),
    [rows, filter]
  );

  const byLevel = useMemo(() => {
    const map = new Map();
    for (const r of filtered) {
      const key = r.level_name || '—';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr'));
  }, [filtered]);

  const levelAlerts = selectedLevel
    ? byLevel.find(([name]) => name === selectedLevel)?.[1] || []
    : [];

  const collectable = useMemo(
    () =>
      levelAlerts.map((r) => ({
        key: r.subscription_id,
        subscription_id: r.subscription_id,
        amount: expectedCollectAmount(r),
      })),
    [levelAlerts]
  );
  const selectedItems = collectable.filter((it) => selected.has(it.key));
  const selectedTotal = selectedItems.reduce((s, it) => s + it.amount, 0);
  const allSelected = collectable.length > 0 && selectedItems.length === collectable.length;

  async function collectRows(items) {
    if (!items.length) return;
    setCollecting(true);
    setErr(null);
    try {
      const res = await collectPayments(items);
      notifyPaymentRecorded();
      setSelected(new Set());
      setFlash(
        `${res.recorded} paiement${res.recorded > 1 ? 's' : ''} — ${formatMoney(res.total)}` +
          (res.failed ? ` · ${res.failed} erreur${res.failed > 1 ? 's' : ''}` : '')
      );
      await load().catch(() => {});
    } catch (e) {
      setErr(e.message || 'Impossible d’encaisser');
    } finally {
      setCollecting(false);
    }
  }

  return (
    <div>
      <div className="topbar">
        <div>
          <h2>Alertes</h2>
          <p className="muted page-subtitle">À réclamer : retard de plus de 7 jours. Le livre de classe sert pour les autres.</p>
        </div>
        <button type="button" className="btn secondary btn-sm" onClick={() => load().catch(() => {})}>Actualiser</button>
      </div>

      {counts && (
        <div className="grid cols-3 kpi-row">
          <div className="card stat stat-danger"><div className="label">À réclamer</div><div className="value">{counts.late}</div></div>
          <div className="card stat stat-warning"><div className="label">Aujourd&apos;hui</div><div className="value">{counts.today}</div></div>
          <div className="card stat"><div className="label">À venir</div><div className="value">{counts.upcoming}</div></div>
        </div>
      )}

      <div className="alert-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`alert-tab ${t.className} ${filter === t.id ? 'active' : ''}`}
            onClick={() => { setFilter(t.id); setSelectedLevel(null); }}
          >
            {t.label}
            <span className="tab-count">{counts?.[t.countKey] ?? 0}</span>
          </button>
        ))}
      </div>

      <Toast type="error" message={err} onClose={() => setErr(null)} />
      {flash && (
        <div className="card success-banner" style={{ marginBottom: 16 }}>
          {flash}
          <button type="button" className="btn secondary btn-sm" style={{ marginLeft: 12 }} onClick={() => setFlash(null)}>OK</button>
        </div>
      )}

      {selectedLevel ? (
        <>
          <div className="nav-back-row">
            <BackButton onClick={() => { setSelectedLevel(null); setSelected(new Set()); }} ariaLabel="Retour aux classes" />
          </div>
          <h3>{selectedLevel}</h3>
          <div className="card alert-list">
            {levelAlerts.length === 0 && <p className="empty-state">Aucune alerte.</p>}
            {levelAlerts.length > 0 && (
              <BulkCollectBar
                totalCount={collectable.length}
                selectedCount={selectedItems.length}
                selectedTotal={selectedTotal}
                allSelected={allSelected}
                loading={collecting}
                onToggleAll={() =>
                  setSelected(allSelected ? new Set() : new Set(collectable.map((it) => it.key)))
                }
                onCollect={() => collectRows(selectedItems)}
              />
            )}
            {levelAlerts.map((r) => {
              const amount = expectedCollectAmount(r);
              return (
                <div key={r.subscription_id} className="alert-row">
                  <label className="task-select">
                    <input
                      type="checkbox"
                      checked={selected.has(r.subscription_id)}
                      onChange={() => {
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (next.has(r.subscription_id)) next.delete(r.subscription_id);
                          else next.add(r.subscription_id);
                          return next;
                        });
                      }}
                    />
                    <div className="alert-row-main">
                      <strong>{r.full_name}</strong> <StudentId id={r.student_id} levelName={r.level_name} />
                      <span>{formatMoney(amount)}</span>
                      <span>Échéance : {formatDateFr(r.due_date)}</span>
                      {r.isPartial && <span className="muted"> — partiel</span>}
                    </div>
                  </label>
                  <div className="action-group">
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() =>
                        setPayModal({
                          subscriptionId: r.subscription_id,
                          studentId: r.student_id,
                          studentName: r.full_name,
                          levelName: r.level_name,
                          studentPhone: r.student_phone || '',
                          monthlyPrice: r.total_price || amount,
                          expectedAmount: amount,
                        })
                      }
                    >
                      Encaisser
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="class-cards">
          {byLevel.length === 0 && <p className="empty-state">Aucune alerte dans cette catégorie.</p>}
          {byLevel.map(([levelName, alerts]) => {
            const total = alerts.reduce((s, r) => s + expectedCollectAmount(r), 0);
            return (
              <div key={levelName} className="class-card">
                <h4>{levelName}</h4>
                <p className="muted">{alerts.length} élève{alerts.length > 1 ? 's' : ''} · {formatMoney(total)}</p>
                <div className="action-group">
                  <button type="button" className="btn btn-sm" onClick={() => { setSelectedLevel(levelName); setSelected(new Set()); }}>
                    Voir
                  </button>
                  <button
                    type="button"
                    className="btn secondary btn-sm"
                    disabled={collecting}
                    onClick={() =>
                      collectRows(alerts.map((r) => ({ subscription_id: r.subscription_id, amount: expectedCollectAmount(r) })))
                    }
                  >
                    Encaisser tout
                  </button>
                </div>
              </div>
            );
          })}
        </div>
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
          onSuccess={load}
        />
      )}
    </div>
  );
}
