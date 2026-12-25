import React, { useCallback, useEffect, useState } from 'react';
import { useInstantCache } from '../../hooks/useInstantCache';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import { useI18n } from '../../i18n/LanguageContext';
import { formatMoney } from '../../utils/format';
import {
  AlarmClock,
  Banknote,
  ChevronDown,
  ChevronUp,
  CalendarCheck,
  GraduationCap,
  HandCoins,
  Landmark,
  Receipt,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import CountUp from '../../components/ui/CountUp';
import DashboardHero from '../../components/ui/DashboardHero';
import StatCard from '../../components/ui/StatCard';

const RANGES = [
  { id: 'month', key: 'dash.monthly' },
  { id: 'quarter', key: 'dash.quarter' },
  { id: '6m', key: 'dash.sixMonths' },
  { id: 'year', key: 'dash.year' },
];

export default function AdmDashboard() {
  const nav = useNavigate();
  const { t } = useI18n();
  const [d, setD] = useInstantCache('adm-dashboard');
  const [byLevel, setByLevel] = useInstantCache('adm-by-level', []);
  const [evolution, setEvolution] = useInstantCache(`adm-evolution`);
  const [showDetails, setShowDetails] = useState(false);
  const [range, setRange] = useState('6m');
  const [cycle, setCycle] = useState('');

  // Chaque bloc s'affiche dès que ses données arrivent (au lieu d'attendre le plus lent).
  const load = useCallback(async () => {
    await Promise.allSettled([
      api('/dashboard').then(setD),
      api('/dashboard/by-level').then((bl) => setByLevel(bl.byLevel || [])),
      api(`/dashboard/student-evolution?range=${range}${cycle ? `&cycle=${cycle}` : ''}`).then(setEvolution),
    ]);
  }, [range, cycle, setD, setByLevel, setEvolution]);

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
      <DashboardHero
        subtitle={t('dash.title')}
        highlights={[
          {
            label: t('dash.monthCollect'),
            value: d ? <CountUp value={d.monthCollected} format={formatMoney} /> : '…',
            onClick: () => nav('/adm/finances?tab=encaissements'),
          },
          { label: t('dash.activeStudents'), value: d ? <CountUp value={d.activeStudents} /> : '…', onClick: () => nav('/adm/eleves') },
          { label: t('dash.lateStudents'), value: d ? <CountUp value={d.lateCount} /> : '…', onClick: () => nav('/adm/eleves-en-retard') },
        ]}
        actions={
          <>
            <button type="button" className="btn btn-hero" onClick={() => nav('/adm/finances?tab=encaissements')}>
              <Wallet size={16} /> Finances
            </button>
            <button type="button" className="btn btn-hero-ghost" onClick={() => nav('/adm/eleves-en-retard')}>
              <AlarmClock size={16} /> {t('dash.lateStudents')}
            </button>
          </>
        }
      />
      <div className="grid cols-4 stagger">
        <StatCard icon={Banknote} tone="green" loading={!d} label={t('dash.todayCollect')} value={d?.paymentsToday} format={formatMoney} hint={t('dash.see')} onClick={() => nav('/adm/finances?tab=encaissements')} />
        <StatCard icon={UserPlus} tone="pink" loading={!d} label={t('dash.enrolledMonth')} value={d?.enrolledThisMonth} />
        <StatCard icon={HandCoins} tone="amber" loading={!d} className="stat-warning" label={t('dash.toPayTeachers')} value={d?.teacherPayroll?.total_to_pay} format={formatMoney} hint={t('dash.see')} onClick={() => nav('/adm/profs-a-regler')} />
        <StatCard icon={Landmark} tone="violet" loading={!d} label={t('dash.schoolShare')} value={d?.estimatedSchoolShareMonth} format={formatMoney} />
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
            <div className="seg-control" role="group" aria-label="Cycle">
              {[
                ['', 'Tous'],
                ['lycee', 'Lycée'],
                ['college', 'Collège'],
                ['primaire', 'Primaire'],
                ['independant', 'Indépendants'],
              ].map(([v, label]) => (
                <button
                  key={v || 'all'}
                  type="button"
                  className={`seg-btn ${cycle === v ? 'active' : ''}`}
                  aria-pressed={cycle === v}
                  onClick={() => setCycle(v)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {evolution && (
          <p className={delta >= 0 ? 'evo-up' : 'evo-down'}>
            {delta >= 0 ? '+' : ''}
            {delta} {t('dash.activeStudents').toLowerCase()} · {delta >= 0 ? '+' : ''}
            {deltaPct} %
          </p>
        )}
        <div className={`evo-chart${evolution ? '' : ' is-loading'}`} key={`${range}-${cycle}`}>
          {!evolution &&
            Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="evo-col">
                <div className="evo-bar-wrap">
                  <div className="skeleton evo-skeleton" style={{ height: `${30 + ((i * 13) % 55)}%` }} />
                </div>
              </div>
            ))}
          {evoPoints.map((p, i) => (
            <div key={p.period || p.id} className="evo-col" title={`${p.period || ''} : ${p.count ?? 0}`}>
              <div className="evo-bar-wrap">
                <div
                  className="evo-bar"
                  style={{ height: `${Math.max(8, ((Number(p.count) || 0) / maxEvo) * 100)}%`, animationDelay: `${i * 70}ms` }}
                />
              </div>
              <span className="evo-count">
                <CountUp value={p.count} />
              </span>
              <span className="evo-label">{String(p.period || '').slice(5) || '—'}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="details-toggle-row">
        <button type="button" className="btn secondary" onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails}>
          {showDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          {showDetails ? 'Masquer les détails' : 'Plus de détails'}
        </button>
      </div>
      {showDetails && (
        <div className="details-panel">
          <div className="grid cols-4 stagger">
            <StatCard icon={Receipt} tone="blue" label="Frais d’inscription encaissés" value={d?.registrationFeesMonth} format={formatMoney} hint={`${d?.registrationFeesCount ?? 0} élève${(d?.registrationFeesCount ?? 0) !== 1 ? 's' : ''} ce mois-ci`} onClick={() => nav('/adm/finances?tab=encaissements')} />
            <StatCard icon={GraduationCap} tone="blue" label={t('dash.activeTeachers')} value={d?.teacherPayroll?.active_teachers} />
            <StatCard icon={UserCheck} tone="green" label={t('dash.teachersPaid')} value={d?.teacherPayroll?.teachers_paid} hint={t('dash.seeList')} onClick={() => nav('/adm/profs-payes')} />
            <StatCard icon={CalendarCheck} tone="slate" label="Charges du centre (mois)" value={d?.chargesMonth} format={formatMoney} hint={t('dash.see')} onClick={() => nav('/adm/charges')} />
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
      )}
    </div>
  );
}
