import React, { useEffect, useState } from 'react';
import Modal from '../shared/Modal';
import ReportActions from '../shared/ReportActions';
import PrintReportButton from '../shared/PrintReportButton';
import { buildTeacherReportPath } from '../../utils/reportPdf';
import { api, apiDownload } from '../../api/client';
import { useI18n } from '../../i18n/LanguageContext';
import { formatDateFr, latePaymentReminderMessage, openWhatsApp } from '../../utils/whatsapp';
import { CYCLE_LABELS } from '../../utils/cycles';
import { formatMoneyExact as formatMoney } from '../../utils/format';

const PAY_STATUS = {
  paye: { label: 'Payé', className: 'success' },
  partiel: { label: 'Partiel', className: 'info' },
  non_paye: { label: 'À payer', className: 'warning' },
};

function groupTeacherStudents(students) {
  const cycles = new Map();
  for (const row of students) {
    const cycleId = row.cycle || 'lycee';
    if (!cycles.has(cycleId)) cycles.set(cycleId, new Map());
    const levels = cycles.get(cycleId);
    if (!levels.has(row.level_name)) levels.set(row.level_name, new Map());
    const subjects = levels.get(row.level_name);
    if (!subjects.has(row.subject_name)) subjects.set(row.subject_name, []);
    subjects.get(row.subject_name).push(row);
  }
  return [...cycles.entries()].map(([id, levels]) => ({
    id,
    label: CYCLE_LABELS[id] || id,
    levels: [...levels.entries()].map(([name, subjects]) => ({
      name,
      subjects: [...subjects.entries()].map(([subjectName, list]) => ({ name: subjectName, students: list })),
    })),
  }));
}

function formatMonthLabel(monthStr) {
  if (!monthStr) return '—';
  const [y, m] = monthStr.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

export default function TeacherDetailModal({ data, month, onClose, onEdit, onDisable, onPay }) {
  const { t } = useI18n();
  const [roster, setRoster] = useState(null);
  const [sort, setSort] = useState('az');
  const [payStatus, setPayStatus] = useState('');
  const [period, setPeriod] = useState('month');

  useEffect(() => {
    if (!data?.teacher?.id) return;
    const params = new URLSearchParams({ month: month || new Date().toISOString().slice(0, 7), period, sort });
    if (payStatus) params.set('pay_status', payStatus);
    api(`/teachers/${data.teacher.id}/students?${params}`)
      .then(setRoster)
      .catch(() => setRoster(null));
  }, [data?.teacher?.id, month, sort, payStatus, period]);

  if (!data?.teacher) return null;
  const teacher = data.teacher;
  const fin = data.finances || {};
  const st = PAY_STATUS[fin.status] || PAY_STATUS.non_paye;

  async function downloadRoster() {
    const params = new URLSearchParams({ month: month || new Date().toISOString().slice(0, 7), period, sort });
    if (payStatus) params.set('pay_status', payStatus);
    await apiDownload(`/teachers/${teacher.id}/students.xlsx?${params}`, `GSM_Eleves_${teacher.full_name}.xlsx`);
  }

  return (
    <Modal wide title={teacher.full_name} onClose={onClose}>
      <section className="profile-block">
        <h4>{t('teacher.identity')}</h4>
        <div className="detail-grid">
          <div><span className="muted">{t('teacher.phone')}</span><br />{teacher.phone || '—'}</div>
          <div><span className="muted">{t('teacher.email')}</span><br />{teacher.email || '—'}</div>
          <div><span className="muted">{t('teacher.status')}</span><br />{teacher.status === 'active' ? t('teacher.active') : t('teacher.inactive')}</div>
          <div><span className="muted">%</span><br />{teacher.default_percentage != null ? `${teacher.default_percentage} %` : '—'}</div>
        </div>
      </section>

      <section className="profile-block">
        <h4>{t('teacher.assignments')}</h4>
        {(data.assignments || []).length === 0 && <p className="muted">Aucune affectation.</p>}
        <table className="table table-simple">
          <thead><tr><th>Classe</th><th>Matière</th><th>Tarif</th><th>Inscrits</th><th>Payés</th></tr></thead>
          <tbody>
            {(data.assignments || []).map((a) => (
              <tr key={`${a.level_id}-${a.subject_id}`}>
                <td>{a.level_name}</td>
                <td>{a.subject_name}</td>
                <td>{a.remuneration_label || (a.percentage != null ? `${a.percentage} %` : '—')}</td>
                <td>{a.student_count}</td>
                <td>{a.paid_student_count ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="profile-block">
        <h4>{t('teacher.students')} — {formatMonthLabel(month)}</h4>
        <div className="toolbar-row" style={{ marginBottom: 10 }}>
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="month">{t('teacher.thisMonth')}</option>
            <option value="previous">{t('teacher.prevMonth')}</option>
            <option value="quarter">{t('teacher.quarter')}</option>
            <option value="6m">{t('teacher.sixMonths')}</option>
            <option value="year">{t('teacher.year')}</option>
          </select>
          <select value={payStatus} onChange={(e) => setPayStatus(e.target.value)}>
            <option value="">{t('late.all')}</option>
            <option value="paye">{t('teacher.paid')}</option>
            <option value="partiel">{t('teacher.partial')}</option>
            <option value="non_paye">{t('teacher.unpaid')}</option>
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="az">{t('teacher.sortAZ')}</option>
            <option value="za">{t('teacher.sortZA')}</option>
            <option value="last_payment">{t('teacher.lastPay')}</option>
            <option value="oldest_payment">{t('teacher.oldestPay')}</option>
            <option value="paid_desc">{t('teacher.paidHigh')}</option>
            <option value="paid_asc">{t('teacher.paidLow')}</option>
          </select>
          <button type="button" className="btn secondary btn-sm" onClick={downloadRoster}>
            {t('teacher.download')}
          </button>
          <PrintReportButton
            apiPath={buildTeacherReportPath(teacher.id, month)}
            showPrint={false}
            downloadLabel="PDF des élèves"
          />
        </div>
        {roster && (
          <div className="grid cols-4 kpi-row" style={{ marginBottom: 12 }}>
            <div className="card stat"><div className="label">Élèves</div><div className="value">{roster.summary?.total ?? 0}</div></div>
            <div className="card stat"><div className="label">Payés</div><div className="value">{roster.summary?.paid ?? 0}</div></div>
            <div className="card stat"><div className="label">Non payés</div><div className="value">{roster.summary?.unpaid ?? 0}</div></div>
            <div className="card stat"><div className="label">Partiels</div><div className="value">{roster.summary?.partial ?? 0}</div></div>
          </div>
        )}
        {roster && (
          <div className="grid cols-2 kpi-row" style={{ marginBottom: 12 }}>
            <div className="card stat"><div className="label">Encaissé</div><div className="value">{formatMoney((roster.students || []).reduce((s, r) => s + (Number(r.paid_amount) || 0), 0))}</div></div>
            <div className="card stat"><div className="label">Dû au professeur</div><div className="value">{formatMoney((roster.students || []).reduce((s, r) => s + (Number(r.teacher_share) || 0), 0))}</div></div>
          </div>
        )}
        {(roster?.students || []).length === 0 && <p className="muted empty-state">Aucun élève pour ce professeur.</p>}
        {groupTeacherStudents(roster?.students || []).map((cycle) => (
          <section key={cycle.id} className="cycle-section">
            <h4>{cycle.label}</h4>
            {cycle.levels.map((lv) => (
              <div key={lv.name} style={{ marginBottom: 16 }}>
                <h5 style={{ margin: '8px 0' }}>{lv.name}</h5>
                {lv.subjects.map((sub) => (
                  <div key={sub.name}>
                    <p className="muted">{sub.name} — {sub.students.length} élève{sub.students.length > 1 ? 's' : ''}</p>
                    <table className="table table-simple">
                      <thead>
                        <tr>
                          <th>{t('late.name')}</th>
                          <th>{t('late.paid')}</th>
                          <th>{t('late.status')}</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {sub.students.map((row) => (
                          <tr key={`${row.student_id}-${row.subject_id}`}>
                            <td>{row.full_name}</td>
                            <td>{formatMoney(row.paid_amount)}</td>
                            <td>{PAY_STATUS[row.payment_status]?.label || row.payment_status}</td>
                            <td>
                              <button
                                type="button"
                                className="btn secondary btn-sm btn-whatsapp"
                                onClick={() =>
                                  openWhatsApp(
                                    row.student_phone || row.parent_phone,
                                    latePaymentReminderMessage(row.full_name, row.remaining_amount, row.due_date)
                                  )
                                }
                              >
                                {t('whatsapp')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            ))}
          </section>
        ))}
      </section>

      <section className="profile-block">
        <h4>Répartition par classe — {formatMonthLabel(month)}</h4>
        <table className="table table-simple">
          <thead>
            <tr><th>Classe / Matière</th><th>Inscrits</th><th>Payés</th><th>Encaissé</th><th>Rémunération</th></tr>
          </thead>
          <tbody>
            {(data.assignments || []).map((a) => (
              <tr key={`f-${a.level_id}-${a.subject_id}`}>
                <td>{a.level_name} — {a.subject_name}<br /><span className="muted">{a.remuneration_label}</span></td>
                <td>{a.student_count}</td>
                <td>{a.paid_student_count ?? 0}</td>
                <td>{formatMoney(a.collected)}</td>
                <td><strong>{formatMoney(a.teacher_share)}</strong></td>
              </tr>
            ))}
            <tr>
              <td><strong>TOTAL</strong></td>
              <td>{data.students?.total_distinct ?? 0}</td>
              <td><strong>{formatMoney(fin.collected)}</strong></td>
              <td><strong>{formatMoney(fin.teacher_share)}</strong></td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="profile-block">
        <h4>Finances du mois</h4>
        <div className="detail-grid">
          <div><span className="muted">Encaissé (élèves)</span><br /><strong>{formatMoney(fin.collected)}</strong></div>
          <div><span className="muted">Part professeur</span><br /><strong>{formatMoney(fin.teacher_share)}</strong></div>
          <div><span className="muted">Déjà payé</span><br />{formatMoney(fin.paid)}</div>
          <div><span className="muted">Reste</span><br /><strong>{formatMoney(fin.balance)}</strong></div>
        </div>
        <p style={{ marginTop: 8 }}>
          Statut : <span className={`badge ${st.className}`}>{st.label}</span>
        </p>
      </section>

      <section className="profile-block">
        <h4>Historique de paie</h4>
        {(data.payment_history || []).length === 0 && <p className="muted">Aucun versement enregistré.</p>}
        {(data.payment_history || []).length > 0 && (
          <table className="table table-simple">
            <thead>
              <tr><th>Mois</th><th>Dû</th><th>Versements</th><th>Reste</th><th>Statut</th></tr>
            </thead>
            <tbody>
              {data.payment_history.map((p) => {
                const pst = PAY_STATUS[p.status_label] || PAY_STATUS.non_paye;
                const monthLabel = p.period_start?.slice(0, 7);
                return (
                  <tr key={p.id}>
                    <td>{formatMonthLabel(monthLabel)}</td>
                    <td>{formatMoney(p.amount_due)}</td>
                    <td>{formatMoney(p.amount_paid_total)}</td>
                    <td>{formatMoney(p.remaining)}</td>
                    <td><span className={`badge ${pst.className}`}>{pst.label}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <div className="profile-footer">
        <ReportActions apiPath={buildTeacherReportPath(teacher.id, month)} />
        <button type="button" className="btn secondary" onClick={() => onEdit?.(teacher)}>{t('teacher.edit')}</button>
        <button type="button" className="btn secondary" onClick={() => onDisable?.(teacher)}>
          {teacher.status === 'active' ? t('teacher.disable') : t('teacher.enable')}
        </button>
        {(fin.balance || 0) > 0.02 && (
          <button type="button" className="btn" onClick={() => onPay?.(teacher, fin)}>{t('teacher.pay')}</button>
        )}
      </div>
    </Modal>
  );
}
