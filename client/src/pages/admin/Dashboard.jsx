import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import { useI18n } from '../../i18n/LanguageContext';
import { formatMoney } from '../../utils/format';

const RANGES = [
  { id: 'month', key: 'dash.monthly' },
  { id: 'quarter', key: 'dash.quarter' },
  { id: '6m', key: 'dash.sixMonths' },
  { id: 'year', key: 'dash.year' },
];

export default function AdmDashboard() {
  const nav = useNavigate();
  const { t } = useI18n();
  const [d, setD] = useState(null);
  const [byLevel, setByLevel] = useState([]);
  const [evolution, setEvolution] = useState(null);
  const [range, setRange] = useState('6m');
  const [cycle, setCycle] = useState('');

  const load = useCallback(async () => {
    const [dash, bl, evo] = await Promise.all([
      api('/dashboard'),
      api('/dashboard/by-level'),
      api(`/dashboard/student-evolution?range=${range}${cycle ? `&cycle=${cycle}` : ''}`),
    ]);
    setD(dash);
    setByLevel(bl.byLevel || []);
    setEvolution(evo);
  }, [range, cycle]);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  usePaymentRefresh(() => {
    load().catch(() => {});
  });

  const daily = Array.isArray(d?.dailyCollections) ? d.dailyCollections : [];
  const evoPoints = Array.isArray(evolution?.points) ? evolution.points : [];
  const maxDaily = Math.max(1, ...daily.map((x) => Number(x?.total) || 0));
  const maxEvo = Math.max(1, ...evoPoints.map((p) => Number(p?.count) || 0));
  const delta = evolution?.delta || 0;
  const deltaPct = evolution?.delta_pct || 0;

  return (
    <div>
      <div className="topbar">
        <h2 style={{ margin: 0 }}>{t('dash.title')}</h2>
      </div>
      <div className="grid cols-4">
        <button type="button" className="card stat stat-clickable" onClick={() => nav('/adm/finances?tab=encaissements')}>
          <div className="label">{t('dash.todayCollect')}</div>
          <div className="value">{formatMoney(d?.paymentsToday)}</div>
          <span className="stat-click-hint">{t('dash.see')}</span>
        </button>
        <div className="card stat">
          <div className="label">{t('dash.monthCollect')}</div>
          <div className="value">{formatMoney(d?.monthCollected)}</div>
        </div>
        <button type="button" className="card stat stat-clickable" onClick={() => nav('/adm/finances?tab=encaissements')}>
          <div className="label">Frais d’inscription encaissés</div>
          <div className="value">{formatMoney(d?.registrationFeesMonth)}</div>
          <span className="stat-click-hint">
            {d?.registrationFeesCount ?? 0} élève{(d?.registrationFeesCount ?? 0) !== 1 ? 's' : ''} ce mois-ci
          </span>
        </button>
        <div className="card stat">
          <div className="label">{t('dash.activeStudents')}</div>
          <div className="value">{d ? (d.activeStudents ?? 0) : '—'}</div>
        </div>
        <div className="card stat">
          <div className="label">{t('dash.enrolledMonth')}</div>
          <div className="value">{d?.enrolledThisMonth ?? 0}</div>
        </div>
        <div className="card stat">
          <div className="label">{t('dash.departedMonth')}</div>
          <div className="value">{d?.departedThisMonth ?? 0}</div>
        </div>
        <button type="button" className="card stat stat-warning stat-clickable" onClick={() => nav('/adm/finances?tab=encaissements')}>
          <div className="label">{t('dash.remaining')}</div>
          <div className="value">{formatMoney(d?.remainingToCollect)}</div>
          <span className="stat-click-hint">{t('dash.see')}</span>
        </button>
        <button type="button" className="card stat stat-danger stat-clickable" onClick={() => nav('/adm/eleves-en-retard')}>
          <div className="label">{t('dash.lateStudents')}</div>
          <div className="value">{d?.lateCount ?? 0}</div>
          <span className="stat-click-hint">{t('dash.seeList')}</span>
        </button>
        <div className="card stat">
          <div className="label">{t('dash.schoolShare')}</div>
          <div className="value">{formatMoney(d?.estimatedSchoolShareMonth)}</div>
        </div>
        <div className="card stat">
          <div className="label">{t('dash.teacherShare')}</div>
          <div className="value">{formatMoney(d?.estimatedTeacherShareMonth)}</div>
        </div>
        <div className="card stat">
          <div className="label">{t('dash.activeTeachers')}</div>
          <div className="value">{d ? (d.teacherPayroll?.active_teachers ?? 0) : '—'}</div>
        </div>
        <button type="button" className="card stat stat-warning stat-clickable" onClick={() => nav('/adm/profs-a-regler')}>
          <div className="label">{t('dash.toPayTeachers')}</div>
          <div className="value">{formatMoney(d?.teacherPayroll?.total_to_pay)}</div>
          <span className="stat-click-hint">{t('dash.see')}</span>
        </button>
        <button type="button" className="card stat stat-clickable" onClick={() => nav('/adm/profs-payes')}>
          <div className="label">{t('dash.teachersPaid')}</div>
          <div className="value">{d ? (d.teacherPayroll?.teachers_paid ?? 0) : '—'}</div>
          <span className="stat-click-hint">{t('dash.seeList')}</span>
        </button>
        <button type="button" className="card stat stat-warning stat-clickable" onClick={() => nav('/adm/charges')}>
          <div className="label">Charges du centre (mois)</div>
          <div className="value">{formatMoney(d?.chargesMonth)}</div>
          <span className="stat-click-hint">{t('dash.see')}</span>
        </button>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <div className="topbar" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>{t('dash.evolution')}</h3>
          <div className="filter-chips">
            {RANGES.map((r) => (
              <button key={r.id} type="button" className={`btn btn-sm ${range === r.id ? '' : 'secondary'}`} onClick={() => setRange(r.id)}>
                {t(r.key)}
              </button>
            ))}
            <select value={cycle} onChange={(e) => setCycle(e.target.value)}>
              <option value="">—</option>
              <option value="lycee">Lycée</option>
              <option value="college">Collège</option>
              <option value="primaire">Primaire</option>
              <option value="independant">Cours indépendants</option>
            </select>
          </div>
        </div>
        {evolution && (
          <p className={delta >= 0 ? 'evo-up' : 'evo-down'}>
            {delta >= 0 ? '+' : ''}
            {delta} {t('dash.activeStudents').toLowerCase()} · {delta >= 0 ? '+' : ''}
            {deltaPct} %
          </p>
        )}
        <div className="evo-chart">
          {evoPoints.map((p) => (
            <div key={p.period || p.id} className="evo-col" title={`${p.period || ''} : ${p.count ?? 0}`}>
              <div className="evo-bar-wrap">
                <div className="evo-bar" style={{ height: `${Math.max(8, ((Number(p.count) || 0) / maxEvo) * 100)}%` }} />
              </div>
              <span className="evo-count">{p.count ?? 0}</span>
              <span className="evo-label">{String(p.period || '').slice(5) || '—'}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid cols-2" style={{ marginTop: 20 }}>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t('dash.daily')}</h3>
          <div className="bar-chart">
            {daily.map((r) => (
              <div key={r.day} className="bar-row">
                <span className="bar-label">{String(r.day || '').slice(5)}</span>
                <div className="bar-track">
                  <div className="bar-fill" style={{ width: `${((Number(r.total) || 0) / maxDaily) * 100}%` }} />
                </div>
                <span className="bar-value">{Math.round(Number(r.total) || 0)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t('dash.byLevel')}</h3>
          <table className="table">
            <thead>
              <tr>
                <th>{t('late.class')}</th>
                <th>{t('dash.activeStudents')}</th>
              </tr>
            </thead>
            <tbody>
              {(Array.isArray(d?.byLevelStudents) ? d.byLevelStudents : []).map((r) => (
                <tr key={r.level_name}>
                  <td>{r.level_name}</td>
                  <td>{r.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <h3 style={{ marginTop: 0 }}>{t('dash.collectByLevel')}</h3>
        <table className="table">
          <thead>
            <tr>
              <th>{t('late.class')}</th>
              <th>{t('teacher.collected')}</th>
            </tr>
          </thead>
          <tbody>
            {byLevel.map((r) => (
              <tr key={r.level_name || r.id}>
                <td>{r.level_name}</td>
                <td>{Math.round(Number(r.total) || 0)} DH</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
