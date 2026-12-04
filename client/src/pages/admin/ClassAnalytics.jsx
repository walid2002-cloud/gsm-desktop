import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import ReportActions from '../../components/shared/ReportActions';
import { buildClassReportPath } from '../../utils/reportPdf';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMoney, formatMoneyExact } from '../../utils/format';
import ClassPaymentTables from '../../components/shared/ClassPaymentTables';
import DeleteStudentButton from '../../components/shared/DeleteStudentButton';
import { levelsGroupedForSelect } from '../../utils/cycles';

export default function AdmClassAnalytics() {
  const [levels, setLevels] = useState([]);
  const [levelId, setLevelId] = useState('');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [reportMode, setReportMode] = useState('month');
  const [data, setData] = useState(null);
  const [selectedSubject, setSelectedSubject] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    api('/levels').then((d) => setLevels(d.levels || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!levelId) return;
    setErr(null);
    api(`/class-analytics/synthesis?level_id=${levelId}&month=${month}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [levelId, month]);

  usePaymentRefresh(() => {
    if (!levelId) return;
    api(`/class-analytics/synthesis?level_id=${levelId}&month=${month}`)
      .then(setData)
      .catch(() => {});
  });

  async function reloadClass() {
    if (!levelId) return;
    const next = await api(`/class-analytics/synthesis?level_id=${levelId}&month=${month}`);
    setData(next);
    setSelectedSubject(null);
  }

  function deleteStudentButton(st) {
    return (
      <DeleteStudentButton
        student={st}
        onDeleted={reloadClass}
        onError={(e) => setErr(e.message || 'Erreur')}
      />
    );
  }

  const s = data?.summary;

  return (
    <div>
      <div className="topbar">
        <div>
          <h2 style={{ margin: 0 }}>Classes</h2>
          <p className="muted" style={{ margin: '6px 0 0' }}>Choisissez une classe pour voir élèves, profs et paiements.</p>
        </div>
      </div>

      <div className="card filters-bar" style={{ marginBottom: 16 }}>
        <select value={levelId} onChange={(e) => setLevelId(e.target.value)}>
          <option value="">— Choisir un niveau —</option>
          {levelsGroupedForSelect(levels).map((g) => (
            <optgroup key={g.cycle} label={g.label}>
              {g.levels.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        {levelId && (
          <>
            <select value={reportMode} onChange={(e) => setReportMode(e.target.value)} aria-label="Mode du rapport">
              <option value="month">Rapport du mois</option>
              <option value="current">État actuel</option>
            </select>
            <ReportActions apiPath={buildClassReportPath(levelId, month, reportMode)} />
          </>
        )}
        {levelId && (
          <Link to={`/adm/parametres?tab=classes`} className="btn secondary btn-sm">Configurer cette classe</Link>
        )}
      </div>

      {err && <div className="card toast-error">{err}</div>}

      {data?.pack_validation?.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h4 style={{ marginTop: 0 }}>Validation des packs</h4>
          {data.pack_validation.map((pv) => (
            <div key={pv.pack_id} className={`pack-validation-row ${pv.valid ? '' : 'pack-validation-error'}`}>
              <strong>{pv.pack_name}</strong>
              <span>Prix pack : {pv.pack_price} DH</span>
              <span>Total profs : {pv.total_teachers} DH</span>
              <span>Part école : {pv.school_share} DH</span>
              {!pv.valid && <span className="badge danger">{pv.error}</span>}
            </div>
          ))}
        </div>
      )}

      {s && (
        <>
          <div className="card level-header" style={{ marginBottom: 16 }}>
            <h3 style={{ margin: '0 0 12px' }}>{data.level.name}</h3>
            <div className="grid cols-4">
              <div className="card stat"><div className="label">Total élèves</div><div className="value">{s.total_students}</div></div>
              <div className="card stat"><div className="label">Ont payé</div><div className="value">{s.paid_students}</div></div>
              <div className="card stat"><div className="label">Pas encore payé</div><div className="value">{s.unpaid_current ?? s.unpaid_students}</div></div>
              <div className="card stat"><div className="label">Retard &gt; 1 mois</div><div className="value">{s.overdue_over_month ?? s.late_students}</div></div>
              <div className="card stat"><div className="label">Taux encaissement</div><div className="value">{Math.round(Number(s.collection_rate) || 0)} %</div></div>
              <div className="card stat"><div className="label">Encaissé</div><div className="value">{formatMoney(s.collected_total)}</div></div>
              <div className="card stat"><div className="label">Part profs</div><div className="value">{formatMoneyExact(s.teacher_share_total)}</div></div>
              <div className="card stat"><div className="label">Part GSM</div><div className="value">{formatMoneyExact(s.school_share_total)}</div></div>
              <div className="card stat"><div className="label">À encaisser</div><div className="value">{formatMoney(s.remaining_total)}</div></div>
            </div>
          </div>

          <ClassPaymentTables
            paid={data.payment_lists?.paid || []}
            unpaid={data.payment_lists?.unpaid || []}
            overdue={data.payment_lists?.overdue_over_month || []}
            renderPaidActions={deleteStudentButton}
            renderUnpaidActions={deleteStudentButton}
            renderOverdueActions={deleteStudentButton}
          />

          <div className="grid cols-2">
            {(data.subjects || []).map((sub) => (
              <div key={sub.subject_id} className="card subject-card clickable" onClick={() => setSelectedSubject(sub)}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start' }}>
                  <div>
                    <h4 style={{ margin: '0 0 4px' }}>{sub.subject_name}</h4>
                    <p className="muted" style={{ margin: 0 }}>
                      Prof : {sub.teacher_name} ·{' '}
                      {sub.needs_rate ? (
                        <span className="badge warning">{sub.remuneration_label}</span>
                      ) : (
                        sub.remuneration_label || '—'
                      )}
                    </p>
                  </div>
                  <span className="badge">{Math.round(Number(sub.collection_rate) || 0)}%</span>
                </div>
                <div className="progress-bar" style={{ margin: '12px 0' }}>
                  <div className="progress-fill" style={{ width: `${Math.min(100, Math.round(Number(sub.collection_rate) || 0))}%` }} />
                </div>
                <div className="grid cols-2" style={{ fontSize: 14 }}>
                  <div>{sub.enrolled_count} inscrits · {sub.paid_count} payés ce mois</div>
                  <div style={{ textAlign: 'right' }}>{formatMoneyExact(sub.collected_amount)} / {formatMoneyExact(sub.expected_amount)}</div>
                </div>
                <div className="muted" style={{ fontSize: 13, marginTop: 8 }}>
                  Dû au prof : <strong>{formatMoneyExact(sub.teacher_due ?? sub.teacher_share)}</strong> · Part GSM : {formatMoneyExact(sub.school_share)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {selectedSubject && (
        <div className="modal-overlay" onMouseDown={() => setSelectedSubject(null)}>
          <div className="card modal-panel" onMouseDown={(e) => e.stopPropagation()}>
            <h3>{selectedSubject.subject_name} — {selectedSubject.teacher_name}</h3>
            <p className="muted">
              Tarif : {selectedSubject.remuneration_label} · {selectedSubject.enrolled_count} inscrits · {selectedSubject.paid_count} payés / {selectedSubject.unpaid_count} non payés
            </p>
            <ClassPaymentTables
              paid={selectedSubject.payment_lists?.paid || []}
              unpaid={selectedSubject.payment_lists?.unpaid || []}
              overdue={selectedSubject.payment_lists?.overdue_over_month || []}
              renderPaidActions={deleteStudentButton}
              renderUnpaidActions={deleteStudentButton}
              renderOverdueActions={deleteStudentButton}
            />
            <button type="button" className="btn secondary" onClick={() => setSelectedSubject(null)}>Fermer</button>
          </div>
        </div>
      )}
    </div>
  );
}
