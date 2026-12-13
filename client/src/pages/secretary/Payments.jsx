import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import BackButton from '../../components/shared/BackButton';
import MonthPicker from '../../components/shared/MonthPicker';
import PaymentModal from '../../components/shared/PaymentModal';
import BulkCollectBar from '../../components/shared/BulkCollectBar';
import { Toast } from '../../components/shared/Modal';
import { PAY_LABEL, badgeClassForPayment } from '../../components/shared/constants';
import { printReceipt } from '../../utils/receiptPrint';
import { formatDateFr } from '../../utils/whatsapp';
import { useDataRefresh, usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMoney } from '../../utils/format';
import { collectPayments, expectedCollectAmount } from '../../utils/collectPayments';
import LoadError from '../../components/shared/LoadError';
import { CYCLE_LABELS, CYCLE_ORDER } from '../../utils/cycles';
import StudentId from '../../components/ui/StudentId';

const FILTERS = [
  { id: '', label: 'Tous' },
  { id: 'paye', label: 'Payés' },
  { id: 'non_paye', label: 'À payer' },
  { id: 'en_retard', label: 'En retard' },
];

export default function SecPayments() {
  const location = useLocation();
  const nav = useNavigate();
  const [view, setView] = useState('monthly');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [overview, setOverview] = useState(null);
  const [classData, setClassData] = useState(null);
  const [selectedLevelId, setSelectedLevelId] = useState(null);
  const [selectedCycle, setSelectedCycle] = useState(null);
  const [payFilter, setPayFilter] = useState('');
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState(null);
  const [payModal, setPayModal] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [collecting, setCollecting] = useState(false);
  const [flash, setFlash] = useState(null);
  const { notifyPaymentRecorded } = useDataRefresh();

  const [loadErr, setLoadErr] = useState(null);

  const refreshPaymentsView = useCallback(async () => {
    if (view === 'class' && selectedLevelId) {
      const data = await api(`/secretary/levels/${selectedLevelId}?month=${month}`);
      setClassData(data);
    } else if (view === 'monthly') {
      const data = await api(`/secretary/payments-overview?month=${month}`);
      setOverview(data);
    } else if (view === 'history') {
      const [y, m] = month.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      const d = await api(`/payments?from=${month}-01&to=${month}-${String(lastDay).padStart(2, '0')}`);
      setHistory(d.payments || []);
    }
  }, [view, selectedLevelId, month]);

  usePaymentRefresh(() => {
    refreshPaymentsView().catch(() => {});
  });

  useEffect(() => {
    if (view !== 'monthly') return;
    setLoadErr(null);
    api(`/secretary/payments-overview?month=${month}`)
      .then(setOverview)
      .catch((e) => setLoadErr(e.message));
  }, [month, view]);

  useEffect(() => {
    if (view !== 'class' || !selectedLevelId) return;
    setLoadErr(null);
    api(`/secretary/levels/${selectedLevelId}?month=${month}`)
      .then(setClassData)
      .catch((e) => setLoadErr(e.message));
  }, [view, selectedLevelId, month]);

  useEffect(() => {
    if (view !== 'history') return;
    setLoadErr(null);
    const [y, m] = month.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    api(`/payments?from=${month}-01&to=${month}-${String(lastDay).padStart(2, '0')}`)
      .then((d) => setHistory(d.payments || []))
      .catch((e) => setLoadErr(e.message));
  }, [view, month]);

  useEffect(() => {
    const st = location.state;
    if (!st?.subscription_id) return;
    setPayModal({
      subscriptionId: st.subscription_id,
      studentName: st.student_name || 'Élève',
      levelName: st.level_name,
      expectedAmount: st.amount,
    });
    nav(location.pathname, { replace: true, state: null });
  }, [location.state, nav, location.pathname]);

  function openClass(levelId, cycle) {
    setSelectedLevelId(levelId);
    setSelectedCycle(cycle);
    setView('class');
    setPayFilter('');
  }

  function goBack() {
    setView('monthly');
    setClassData(null);
    setSelectedLevelId(null);
    setSelectedCycle(null);
    setSelected(new Set());
  }

  const s = overview?.summary;
  const students = (classData?.students || []).filter((st) => {
    if (!payFilter) return true;
    if (payFilter === 'paye') return st.month_status === 'paye';
    if (payFilter === 'non_paye') return ['non_paye', 'partiel'].includes(st.month_status);
    if (payFilter === 'en_retard') return st.month_status === 'en_retard';
    return true;
  });

  const unpaid = students.filter((st) => st.active_subscription_id && st.month_status !== 'paye');
  const collectable = unpaid.map((st) => ({
    key: st.active_subscription_id,
    subscription_id: st.active_subscription_id,
    amount: expectedCollectAmount({
      remaining_this_month: st.remaining_this_month,
      monthly_price: st.monthly_price,
    }),
  }));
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
      await refreshPaymentsView().catch(() => {});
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
          <h2>Paiements</h2>
          <p className="muted page-subtitle">Suivi mensuel par classe et encaissement.</p>
        </div>
      </div>

      <Toast type="error" message={err} onClose={() => setErr(null)} />
      {flash && (
        <div className="card success-banner" style={{ marginBottom: 16 }}>
          {flash}
          <button type="button" className="btn secondary btn-sm" style={{ marginLeft: 12 }} onClick={() => setFlash(null)}>OK</button>
        </div>
      )}
      {loadErr && <LoadError message={loadErr} onRetry={() => refreshPaymentsView().catch((e) => setLoadErr(e.message))} />}

      <div className="subview-toolbar">
        {view === 'class' && <BackButton onClick={goBack} ariaLabel="Retour à la vue mensuelle" />}
        <MonthPicker month={month} onChange={setMonth} />
        <div className="tab-bar tab-bar-inline">
          <button type="button" className={`tab-btn ${view !== 'history' ? 'active' : ''}`} onClick={() => setView('monthly')}>
            Vue mensuelle
          </button>
          <button type="button" className={`tab-btn ${view === 'history' ? 'active' : ''}`} onClick={() => setView('history')}>
            Historique
          </button>
        </div>
      </div>

      {view === 'monthly' && s && (
        <>
          <div className="grid cols-4 kpi-row">
            <div className="card stat"><div className="label">Élèves (classes actives)</div><div className="value">{s.students_total}</div></div>
            <div className="card stat"><div className="label">Payés</div><div className="value">{s.students_paid}</div></div>
            <div className="card stat stat-warning"><div className="label">À payer</div><div className="value">{s.students_unpaid}</div></div>
            <div className="card stat stat-danger"><div className="label">En retard</div><div className="value">{s.students_late}</div></div>
          </div>
          <div className="grid cols-2 kpi-row">
            <div className="card stat"><div className="label">Encaissé</div><div className="value">{formatMoney(s.collected_total)}</div></div>
            <div className="card stat stat-warning"><div className="label">Reste à encaisser</div><div className="value">{formatMoney(s.remaining_total)}</div></div>
          </div>

          {CYCLE_ORDER.map((cycle) => {
            const levels = overview.cycles?.[cycle] || [];
            if (!levels.length) return null;
            return (
              <section key={cycle} className="cycle-section">
                <h3>{CYCLE_LABELS[cycle]}</h3>
                <div className="class-cards">
                  {levels.map((lv) => (
                    <div key={lv.level_id} className="class-card">
                      <h4>{lv.level_name}</h4>
                      <p className="muted">{lv.total_students} élèves · {lv.paid_students} payés · {lv.late_students} en retard</p>
                      <p className="muted">{formatMoney(lv.expected_total)} attendu · {formatMoney(lv.collected_total)} encaissé</p>
                      <button type="button" className="btn btn-sm" onClick={() => openClass(lv.level_id, cycle)}>Voir</button>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </>
      )}

      {view === 'class' && classData && (
        <>
          <div className="breadcrumb muted">
            Paiements &gt; {month} &gt; {classData.level.name}
          </div>
          <div className="grid cols-4 kpi-row">
            <div className="card stat"><div className="label">Élèves</div><div className="value">{classData.summary?.total ?? 0}</div></div>
            <div className="card stat"><div className="label">Payés</div><div className="value">{classData.summary?.paid ?? 0}</div></div>
            <div className="card stat stat-warning"><div className="label">À payer</div><div className="value">{classData.summary?.unpaid ?? 0}</div></div>
            <div className="card stat stat-danger"><div className="label">En retard</div><div className="value">{classData.summary?.late ?? 0}</div></div>
          </div>
          {(classData.summary?.no_subscription > 0 || (classData.not_enrolled || []).length > 0) && (
            <div className="card" style={{ marginBottom: 12, borderLeft: '4px solid var(--warning, #d97706)' }}>
              <strong>Élèves pas encore inscrits</strong>
              <p className="muted" style={{ marginBottom: 0 }}>
                {(classData.not_enrolled || []).map((s) => s.full_name).join(', ') || `${classData.summary.no_subscription} élève(s)`}
                {' — '}sans matières / tarif, hors encaissement.
              </p>
            </div>
          )}

          <div className="subjects-filter-row">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" className={`btn btn-xs ${payFilter === f.id ? '' : 'secondary'}`} onClick={() => setPayFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>

          <div className="card table-card">
            {unpaid.length > 0 && (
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
            <table className="table table-simple">
              <thead>
                <tr>
                  <th />
                  <th>Nom</th>
                  <th>Attendu</th>
                  <th>Payé</th>
                  <th>Statut</th>
                  <th>Échéance</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {students.length === 0 && (
                  <tr>
                    <td colSpan={7} className="empty-state">
                      Aucun élève pour ce filtre.
                    </td>
                  </tr>
                )}
                {students.map((st) => {
                  const canPay = st.active_subscription_id && st.month_status !== 'paye';
                  const amount = expectedCollectAmount({
                    remaining_this_month: st.remaining_this_month,
                    monthly_price: st.monthly_price,
                  });
                  return (
                    <tr key={st.id} className={st.month_status === 'en_retard' ? 'row-late' : ''}>
                      <td>
                        {canPay ? (
                          <input
                            type="checkbox"
                            checked={selected.has(st.active_subscription_id)}
                            onChange={() => {
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (next.has(st.active_subscription_id)) next.delete(st.active_subscription_id);
                                else next.add(st.active_subscription_id);
                                return next;
                              });
                            }}
                          />
                        ) : null}
                      </td>
                      <td>
                        <div className="student-cell-name">{st.full_name} <StudentId id={st.student_id} levelName={classData.level?.name} /></div>
                        <div className="muted">{st.student_phone || 'Sans numéro'}</div>
                      </td>
                      <td>{st.monthly_price != null ? formatMoney(st.monthly_price) : '—'}</td>
                      <td>{formatMoney(st.paid_this_month)}</td>
                      <td>
                        <span className={`badge ${badgeClassForPayment(st.month_status)}`}>
                          {PAY_LABEL[st.month_status] || st.month_status}
                        </span>
                      </td>
                      <td>{st.subscription_due ? formatDateFr(st.subscription_due) : '—'}</td>
                      <td>
                        {canPay ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setPayModal({
                                subscriptionId: st.active_subscription_id,
                                studentId: st.student_id || st.id,
                                studentName: st.full_name,
                                levelName: classData.level.name,
                                studentPhone: st.student_phone || '',
                                monthlyPrice: st.monthly_price,
                                expectedAmount: amount,
                              })
                            }
                          >
                            Encaisser
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'history' && (
        <div className="card table-card">
          <table className="table table-simple">
            <thead>
              <tr><th>Date</th><th>Élève</th><th>Classe</th><th>Montant</th><th>Reçu</th><th></th></tr>
            </thead>
            <tbody>
              {history.length === 0 && <tr><td colSpan={6} className="empty-state">Aucun paiement.</td></tr>}
              {history.map((p) => (
                <tr key={p.id}>
                  <td>{formatDateFr(p.payment_date)}</td>
                  <td>{p.student_name}</td>
                  <td>{p.level_name}</td>
                  <td>{formatMoney(p.amount)}</td>
                  <td>{p.receipt_number || '—'}</td>
                  <td>
                    {p.receipt_number && (
                      <button type="button" className="btn secondary btn-sm" onClick={() => printReceipt(p.id).catch((e) => setErr(e.message))}>
                        Imprimer
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
          onSuccess={refreshPaymentsView}
        />
      )}
    </div>
  );
}
