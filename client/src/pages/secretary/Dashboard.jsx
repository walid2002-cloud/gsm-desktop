import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import PaymentModal from '../../components/shared/PaymentModal';
import BulkCollectBar from '../../components/shared/BulkCollectBar';
import LoadError from '../../components/shared/LoadError';
import { formatLevelShort } from '../../components/shared/constants';
import { useDataRefresh, usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMoney } from '../../utils/format';
import { collectPayments, expectedCollectAmount } from '../../utils/collectPayments';

export default function SecDashboard() {
  const nav = useNavigate();
  const { notifyPaymentRecorded } = useDataRefresh();
  const [d, setD] = useState(null);
  const [todayTasks, setTodayTasks] = useState([]);
  const [payModal, setPayModal] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [collecting, setCollecting] = useState(false);
  const [flash, setFlash] = useState(null);
  const [err, setErr] = useState(null);

  const loadDashboard = useCallback(async () => {
    setErr(null);
    const [dashR, overdueR, todayR] = await Promise.allSettled([
      api('/dashboard'),
      api('/alerts?status=overdue'),
      api('/alerts?status=due_today'),
    ]);
    if (dashR.status !== 'fulfilled') {
      setD(null);
      throw dashR.reason || new Error('Impossible de charger l’accueil.');
    }
    setD(dashR.value);
    const overdueRes = overdueR.status === 'fulfilled' ? overdueR.value : {};
    const todayRes = todayR.status === 'fulfilled' ? todayR.value : {};
    setTodayTasks([
      ...(overdueRes.alerts || overdueRes.items || overdueRes.overdue || []),
      ...(todayRes.alerts || todayRes.items || []),
    ]);
    if (overdueR.status === 'rejected' || todayR.status === 'rejected') {
      setErr('Certaines alertes n’ont pas pu être chargées.');
    }
  }, []);

  useEffect(() => {
    loadDashboard().catch((e) => setErr(e.message || 'Impossible de charger les données. Réessayer.'));
  }, [loadDashboard]);

  usePaymentRefresh(() => {
    loadDashboard().catch(() => {});
  });

  const collectable = useMemo(
    () =>
      todayTasks.map((a) => ({
        key: a.subscription_id,
        subscription_id: a.subscription_id,
        amount: expectedCollectAmount(a),
      })),
    [todayTasks]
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
      const errHint = res.errors?.[0]?.error ? ` · ${res.errors[0].error}` : '';
      setFlash(
        `${res.recorded} paiement${res.recorded > 1 ? 's' : ''} enregistré${res.recorded > 1 ? 's' : ''} — ${formatMoney(res.total)}` +
          (res.failed ? ` · ${res.failed} erreur${res.failed > 1 ? 's' : ''}${errHint}` : '')
      );
      await loadDashboard().catch(() => {});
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
          <h2>Accueil</h2>
          <p className="muted page-subtitle">Ce que vous devez faire aujourd'hui.</p>
        </div>
      </div>

      {err && <LoadError message={err} onRetry={() => loadDashboard().catch((e) => setErr(e.message))} />}

      <div className="grid cols-5 kpi-row">
        <div className="card stat"><div className="label">Élèves actifs</div><div className="value">{d == null ? '—' : (d.activeStudents ?? 0)}</div></div>
        <button type="button" className="card stat stat-clickable" onClick={() => nav('/sec/paiements')}>
          <div className="label">Paiements aujourd&apos;hui</div>
          <div className="value">{d?.paymentsTodayCount ?? 0}</div>
          <span className="stat-click-hint">Voir</span>
        </button>
        <button type="button" className="card stat stat-clickable" onClick={() => nav('/sec/paiements')}>
          <div className="label">Montant encaissé aujourd&apos;hui</div>
          <div className="value">{formatMoney(d?.paymentsTodayAmount)}</div>
          <span className="stat-click-hint">Voir</span>
        </button>
        <button type="button" className="card stat stat-warning stat-clickable" onClick={() => nav('/sec/alertes')}>
          <div className="label">À payer aujourd&apos;hui</div>
          <div className="value">{d?.dueTodayCount ?? 0}</div>
          <span className="stat-click-hint">Voir la liste</span>
        </button>
        <button type="button" className="card stat stat-danger stat-clickable" onClick={() => nav('/sec/alertes')}>
          <div className="label">À réclamer</div>
          <div className="value">{d?.lateCount ?? 0}</div>
          <span className="stat-click-hint">Voir la liste</span>
        </button>
      </div>

      {flash && (
        <div className="card success-banner" style={{ marginBottom: 16 }}>
          {flash}
          <button type="button" className="btn secondary btn-sm" style={{ marginLeft: 12 }} onClick={() => setFlash(null)}>OK</button>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>À faire aujourd'hui</h3>
        <p className="muted" style={{ marginTop: 0 }}>Cochez les élèves du mois, puis encaissez tout d’un coup.</p>
        {todayTasks.length === 0 && <p className="muted empty-state">Rien d'urgent pour le moment.</p>}
        {todayTasks.length > 0 && (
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
        <ul className="task-list task-list-scroll">
          {todayTasks.map((a) => {
            const amount = expectedCollectAmount(a);
            return (
              <li key={a.subscription_id} className={a.alertStatus === 'late' ? 'task-late' : 'task-today'}>
                <label className="task-select">
                  <input
                    type="checkbox"
                    checked={selected.has(a.subscription_id)}
                    onChange={() => {
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (next.has(a.subscription_id)) next.delete(a.subscription_id);
                        else next.add(a.subscription_id);
                        return next;
                      });
                    }}
                  />
                  <span>
                    <strong>{a.full_name}</strong> — {formatLevelShort(a.level_name)} — {formatMoney(amount)}
                    {a.alertStatus === 'late' && ' — à réclamer'}
                    {a.payment_status === 'partiel' && ' — partiel'}
                  </span>
                </label>
                <div className="action-group">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      setPayModal({
                        subscriptionId: a.subscription_id,
                        studentId: a.student_id,
                        studentName: a.full_name,
                        studentPhone: a.student_phone || a.phone || '',
                        monthlyPrice: a.total_price || amount,
                        expectedAmount: amount,
                      })
                    }
                  >
                    Encaisser
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="shortcuts-grid">
        <Link to="/sec/eleves" className="btn btn-lg">Ajouter élève</Link>
        <Link to="/sec/paiements" className="btn btn-lg secondary">Encaisser un paiement</Link>
        <Link to="/sec/alertes" className="btn btn-lg secondary">Voir les alertes</Link>
      </div>

      {payModal && (
        <PaymentModal
          open
          onClose={() => setPayModal(null)}
          subscriptionId={payModal.subscriptionId}
          studentId={payModal.studentId}
          studentName={payModal.studentName}
          studentPhone={payModal.studentPhone}
          monthlyPrice={payModal.monthlyPrice}
          expectedAmount={payModal.expectedAmount}
          onSuccess={loadDashboard}
        />
      )}
    </div>
  );
}
