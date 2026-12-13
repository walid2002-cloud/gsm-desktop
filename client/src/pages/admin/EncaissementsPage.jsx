import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import BackButton from '../../components/shared/BackButton';
import MonthPicker from '../../components/shared/MonthPicker';
import { PAY_LABEL, badgeClassForPayment } from '../../components/shared/constants';
import { formatMonthLabel } from '../../utils/month';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMoney } from '../../utils/format';
import { CYCLE_LABELS, CYCLE_ORDER } from '../../utils/cycles';
import StudentId from '../../components/ui/StudentId';
import StatCard from '../../components/ui/StatCard';
import RevenueByLevel from '../../components/ui/RevenueByLevel';
import { AlarmClock, Banknote, ChevronRight, Receipt, Target, Wallet } from 'lucide-react';

function CycleClassCards({ levels, onOpen }) {
  if (!levels?.length) return null;
  return (
    <div className="class-cards">
      {levels.map((lv) => (
        <button type="button" key={lv.level_id} className="class-card class-card-v2" onClick={() => onOpen(lv.level_id)}>
          <div className="class-card-head">
            <h4>{lv.level_name}</h4>
            <span className="muted">{lv.total_students} élèves</span>
          </div>
          <div className="class-card-stats">
            <div><span className="muted">Attendu</span><strong>{formatMoney(lv.expected_total)}</strong></div>
            <div><span className="muted">Encaissé</span><strong>{formatMoney(lv.collected_total)}</strong></div>
            <div><span className="muted">Reste</span><strong>{formatMoney(lv.remaining_total)}</strong></div>
          </div>
          <div className="progress-bar class-card-progress" aria-hidden="true">
            <div
              className="progress-fill"
              style={{ width: `${Math.min(100, Math.round((Number(lv.collected_total || 0) / Math.max(1, Number(lv.expected_total || 0))) * 100))}%` }}
            />
          </div>
          <p className="class-card-meta muted">
            <span>
              {lv.paid_students} à jour · {lv.late_students} en retard
            </span>
            <span className="class-card-open">
              Voir <ChevronRight size={15} />
            </span>
          </p>
        </button>
      ))}
    </div>
  );
}

export default function EncaissementsPage() {
  const [view, setView] = useState('monthly');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [overview, setOverview] = useState(null);
  const [regFees, setRegFees] = useState({ total: 0, count: 0 });
  const [classData, setClassData] = useState(null);
  const [selectedLevelId, setSelectedLevelId] = useState(null);
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState(null);

  const refreshView = useCallback(async () => {
    if (view === 'class' && selectedLevelId) {
      const data = await api(`/class-analytics/synthesis?level_id=${selectedLevelId}&month=${month}`);
      setClassData(data);
    } else if (view === 'monthly') {
      const data = await api(`/class-analytics/monthly-overview?month=${month}`);
      setOverview(data);
    } else if (view === 'history') {
      const [y, m] = month.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      const d = await api(`/payments?from=${month}-01&to=${month}-${String(lastDay).padStart(2, '0')}`);
      setHistory(d.payments || []);
    }
  }, [view, selectedLevelId, month]);

  usePaymentRefresh(() => {
    refreshView().catch(() => {});
  });

  useEffect(() => {
    if (view !== 'monthly') return;
    setErr(null);
    api(`/class-analytics/monthly-overview?month=${month}`)
      .then(setOverview)
      .catch((e) => setErr(e.message));
    api(`/registration-fees?month=${encodeURIComponent(month)}`)
      .then(setRegFees)
      .catch(() => setRegFees({ total: 0, count: 0 }));
  }, [month, view]);

  useEffect(() => {
    if (view !== 'class' || !selectedLevelId) return;
    setErr(null);
    api(`/class-analytics/synthesis?level_id=${selectedLevelId}&month=${month}`)
      .then(setClassData)
      .catch((e) => setErr(e.message));
  }, [view, selectedLevelId, month]);

  useEffect(() => {
    if (view !== 'history') return;
    const [y, m] = month.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    const from = `${month}-01`;
    const to = `${month}-${String(lastDay).padStart(2, '0')}`;
    api(`/payments?from=${from}&to=${to}`)
      .then((d) => setHistory(d.payments || []))
      .catch((e) => setErr(e.message));
  }, [view, month]);

  function openClass(levelId) {
    setSelectedLevelId(levelId);
    setView('class');
  }

  function goBack() {
    if (view === 'class') {
      setView('monthly');
      setClassData(null);
      setSelectedLevelId(null);
    }
  }

  const s = overview?.summary;

  return (
    <div>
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

      {err && <div className="card toast-error">{err}</div>}

      {view === 'monthly' && s && (
        <>
          <div className="grid cols-5 kpi-row stagger">
            <StatCard icon={Target} tone="slate" label="Total attendu (cours)" value={s.expected_total} format={formatMoney} />
            <StatCard icon={Banknote} tone="green" label="Encaissé (cours)" value={s.collected_total} format={formatMoney} hint={`${Math.round(Number(s.collection_rate) || 0)} % encaissé`} />
            <StatCard icon={Receipt} tone="blue" label={`Frais d’inscription (${regFees.count || 0})`} value={regFees.total || 0} format={formatMoney} />
            <StatCard icon={Wallet} tone="amber" className="stat-warning" label="Reste (cours)" value={s.remaining_total} format={formatMoney} />
            <StatCard icon={AlarmClock} tone="red" className="stat-danger" label="En retard" value={s.students_late} format={(n) => `${Math.round(n)} élèves`} />
          </div>

          <RevenueByLevel overview={overview} month={month} onOpen={openClass} />

          {CYCLE_ORDER.map((cycle) => {
            const levels = overview.cycles?.[cycle] || [];
            if (!levels.length) return null;
            return (
              <section key={cycle} className="cycle-section">
                <h3>{CYCLE_LABELS[cycle]}</h3>
                <CycleClassCards levels={levels} onOpen={openClass} />
              </section>
            );
          })}
        </>
      )}

      {view === 'class' && classData && (
        <>
          <div className="breadcrumb muted">
            Finances &gt; {formatMonthLabel(month)} &gt; {classData.level.name}
          </div>
          <div className="grid cols-4 kpi-row">
            <div className="card stat"><div className="label">Élèves</div><div className="value">{classData.summary.total_students}</div></div>
            <div className="card stat"><div className="label">Attendu</div><div className="value">{formatMoney(classData.summary?.expected_total)}</div></div>
            <div className="card stat"><div className="label">Encaissé</div><div className="value">{formatMoney(classData.summary?.collected_total)}</div></div>
            <div className="card stat stat-warning"><div className="label">Reste</div><div className="value">{formatMoney(classData.summary?.remaining_total)}</div></div>
          </div>

          <div className="card table-card">
            <table className="table table-simple">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Prix mensuel</th>
                  <th>Payé ce mois</th>
                  <th>Reste</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {(classData.students || []).map((st) => (
                  <tr key={st.student_id}>
                    <td>{st.full_name} <StudentId id={st.student_id} levelName={classData.level?.name} /></td>
                    <td>{formatMoney(st.monthly_price)}</td>
                    <td>{formatMoney(st.paid_this_month)}</td>
                    <td>{formatMoney(st.remaining_this_month)}</td>
                    <td>
                      <span className={`badge ${badgeClassForPayment(st.payment_status)}`}>
                        {PAY_LABEL[st.payment_status] || st.payment_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'history' && (
        <div className="card table-card">
          <p className="muted">Transactions de {formatMonthLabel(month)}</p>
          <table className="table table-simple">
            <thead>
              <tr>
                <th>Date</th>
                <th>Élève</th>
                <th>Classe</th>
                <th>Montant</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 && <tr><td colSpan={4} className="empty-state">Aucune transaction.</td></tr>}
              {history.map((p) => (
                <tr key={p.id}>
                  <td>{p.payment_date}</td>
                  <td>{p.student_name}</td>
                  <td>{p.level_name}</td>
                  <td>{formatMoney(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
