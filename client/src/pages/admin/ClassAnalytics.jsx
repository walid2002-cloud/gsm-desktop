import DonutChart from '../../components/ui/DonutChart';
import RevenueByLevel from '../../components/ui/RevenueByLevel';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import ReportActions from '../../components/shared/ReportActions';
import { buildClassReportPath } from '../../utils/reportPdf';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMoney, formatMoneyExact } from '../../utils/format';
import { formatMonthLabel } from '../../utils/month';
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
  const [overview, setOverview] = useState(null);

  useEffect(() => {
    api('/levels').then((d) => setLevels(d.levels || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (levelId) return;
    api(`/class-analytics/monthly-overview?month=${month}`).then(setOverview).catch(() => setOverview(null));
  }, [levelId, month]);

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

      {!levelId && <RevenueByLevel overview={overview} month={month} onOpen={(id) => setLevelId(String(id))} />}

      {s && (
        <>
          <div className="class-donuts">
            <DonutChart
              title={`Argent du mois · ${data.level.name}`}
              aside={`Taux d’encaissement ${Math.round(Number(s.collection_rate) || 0)} %`}
              centerLabel="Encaissé"
              centerValue={formatMoney(s.collected_total).replace(' DH', '')}
              centerUnit="DH"
              format={formatMoneyExact}
              segments={[
                { label: 'Part profs', value: s.teacher_share_total, color: '#5150ef', sub: 'Revient aux professeurs' },
                { label: 'Part GSM', value: s.school_share_total, color: '#4aa37c', sub: 'Revient au centre' },
                { label: 'À encaisser', value: s.remaining_total, color: '#e1a540', sub: 'Reste à récupérer ce mois' },
              ]}
              footer={`Attendu ce mois : ${formatMoney(Number(s.collected_total || 0) + Number(s.remaining_total || 0))}`}
            />
            <DonutChart
              title="Élèves"
              size={180}
              thickness={26}
              aside={`${s.total_students} élèves dans la classe`}
              centerLabel="Ont payé"
              centerValue={`${s.paid_students}/${s.total_students}`}
              centerUnit="élèves"
              segments={[
                { label: 'Ont payé', value: s.paid_students, color: '#4aa37c', sub: 'À jour ce mois' },
                { label: 'Pas encore payé', value: Math.max(0, Number(s.unpaid_current ?? s.unpaid_students) || 0), color: '#e1a540', sub: 'Échéance du mois' },
                { label: 'Retard > 1 mois', value: s.overdue_over_month ?? s.late_students, color: '#e8506f', sub: 'À relancer en priorité' },
              ]}
            />
          </div>
          {(data.subjects || []).length > 0 && (
            <DonutChart
              title="Encaissé par matière"
              aside={formatMonthLabel(month)}
              centerLabel="Matières"
              centerValue={String((data.subjects || []).length)}
              format={formatMoneyExact}
              size={200}
              segments={(data.subjects || []).map((sub) => ({
                label: sub.subject_name,
                value: sub.collected_amount,
                sub: `${sub.teacher_name || '—'} · ${sub.paid_count}/${sub.enrolled_count} payés · dû au prof ${formatMoneyExact(sub.teacher_due ?? sub.teacher_share)}`,
              }))}
              onSelect={(seg, i) => setSelectedSubject(data.subjects[i])}
              footer="Cliquez sur une matière pour voir le détail des élèves."
            />
          )}

          <ClassPaymentTables
            paid={data.payment_lists?.paid || []}
            unpaid={data.payment_lists?.unpaid || []}
            overdue={data.payment_lists?.overdue_over_month || []}
            renderPaidActions={deleteStudentButton}
            renderUnpaidActions={deleteStudentButton}
            renderOverdueActions={deleteStudentButton}
          />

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
