import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import MonthPicker from '../../components/shared/MonthPicker';
import LoadError from '../../components/shared/LoadError';
import BackButton from '../../components/shared/BackButton';
import PrintReportButton from '../../components/shared/PrintReportButton';
import { buildTeacherReportPath } from '../../utils/reportPdf';
import { openWhatsApp } from '../../utils/whatsapp';
import { printHtml } from '../../utils/printHtml';
import {
  buildProfsUnpaidCopyText,
  buildProfsUnpaidPdfHtml,
  buildProfsWhatsAppReminder,
  formatMonthFr,
} from '../../logic/profsOverview';

/**
 * Onglet « Profs » — accessible à la Secrétaire, la Direction et l’Associé (lecture seule).
 *
 * Pour la Secrétaire : AUCUN montant affiché, renvoyé, copié, imprimé ou envoyé sur WhatsApp.
 */
export default function ProfsSuiviPage({ embedded = false }) {
  const { user } = useAuth();
  const isSecretary = user?.role === 'SECRETAIRE';
  const isAssociate = user?.role === 'ASSOCIE';

  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedTeacherId, setSelectedTeacherId] = useState(null);
  const [levelFilter, setLevelFilter] = useState('all');
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await api(`/profs-suivi?month=${encodeURIComponent(month)}`);
      setData(res);
    } catch (e) {
      setErr(e.message || 'Impossible de charger les professeurs.');
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  const hideMoney = Boolean(isSecretary || data?.hide_money);
  const selectedTeacher = useMemo(
    () => (data?.cards || []).find((c) => Number(c.teacher_id) === Number(selectedTeacherId)) || null,
    [data, selectedTeacherId]
  );

  const filteredUnpaid = useMemo(() => {
    if (!selectedTeacher) return [];
    if (levelFilter === 'all') return selectedTeacher.unpaid || [];
    return (selectedTeacher.unpaid || []).filter((u) => Number(u.level_id) === Number(levelFilter));
  }, [selectedTeacher, levelFilter]);

  const unpaidGroupedByLevel = useMemo(() => {
    const map = new Map();
    for (const st of filteredUnpaid) {
      if (!map.has(st.level_name)) map.set(st.level_name, []);
      map.get(st.level_name).push(st);
    }
    return [...map.entries()];
  }, [filteredUnpaid]);

  function openUnpaid(teacherId, lvlId = 'all') {
    setSelectedTeacherId(teacherId);
    setLevelFilter(lvlId);
    setCopied(false);
  }

  async function copyUnpaidList() {
    if (!selectedTeacher) return;
    const text = buildProfsUnpaidCopyText({
      teacherName: selectedTeacher.teacher_name,
      month,
      unpaid: filteredUnpaid,
      hideMoney,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copiez la liste ci-dessous :', text);
    }
  }

  function exportUnpaidPdf() {
    if (!selectedTeacher) return;
    const html = buildProfsUnpaidPdfHtml({
      teacherName: selectedTeacher.teacher_name,
      month,
      unpaid: filteredUnpaid,
      hideMoney,
    });
    printHtml(html);
  }

  function pctColor(pct) {
    if (pct >= 80) return '#15803d';
    if (pct >= 50) return '#d97706';
    return '#dc2626';
  }

  return (
    <div>
      <div className="topbar" style={{ marginBottom: 14 }}>
        <div>
          {!embedded && <h2 style={{ margin: 0 }}>Profs · {formatMonthFr(month)}</h2>}
          <p className="muted page-subtitle" style={{ margin: 0 }}>
            Suivi des élèves payés et restants par professeur et par niveau (chaque élève compte une seule fois par
            professeur).
          </p>
        </div>
        <MonthPicker month={month} onChange={setMonth} />
      </div>

      {err && <LoadError message={err} onRetry={load} />}
      {loading && !data && <p className="muted">Chargement des professeurs…</p>}

      {data?.unassigned_subjects?.length > 0 && (
        <div className="card" style={{ borderColor: '#d97706', marginBottom: 14, padding: 12 }}>
          <strong>Matières sans professeur affecté :</strong>{' '}
          {data.unassigned_subjects.map((u) => `${u.level_name} (${u.subject_name})`).join(' · ')}
        </div>
      )}

      {selectedTeacher ? (
        <div>
          <div className="nav-back-row" style={{ marginBottom: 10 }}>
            <BackButton onClick={() => setSelectedTeacherId(null)} ariaLabel="Retour aux professeurs" />
          </div>

          <div className="topbar" style={{ marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0 }}>
                {selectedTeacher.teacher_name} — Non payés ({filteredUnpaid.length})
              </h3>
              <p className="muted" style={{ margin: '4px 0 0' }}>
                {selectedTeacher.unpaid_summary.with_other_subjects} ont aussi d’autres matières ·{' '}
                {selectedTeacher.unpaid_summary.paid_last_month} avaient payé le mois précédent
              </p>
            </div>
            <div className="action-group">
              <button type="button" className="btn secondary btn-sm allow-readonly" onClick={copyUnpaidList}>
                {copied ? 'Copié ✓' : 'Copier la liste (message)'}
              </button>
              <button type="button" className="btn secondary btn-sm allow-readonly" onClick={exportUnpaidPdf}>
                Télécharger en PDF
              </button>
            </div>
          </div>

          <div className="filters-bar card" style={{ marginBottom: 12 }}>
            <button
              type="button"
              className={`btn btn-sm allow-readonly ${levelFilter === 'all' ? '' : 'secondary'}`}
              onClick={() => setLevelFilter('all')}
            >
              Tous les niveaux ({selectedTeacher.unpaid.length})
            </button>
            {selectedTeacher.levels
              .filter((lv) => lv.remaining > 0)
              .map((lv) => (
                <button
                  key={lv.level_id}
                  type="button"
                  className={`btn btn-sm allow-readonly ${Number(levelFilter) === Number(lv.level_id) ? '' : 'secondary'}`}
                  onClick={() => setLevelFilter(lv.level_id)}
                >
                  {lv.level_name} ({lv.remaining})
                </button>
              ))}
          </div>

          {unpaidGroupedByLevel.length === 0 && (
            <div className="card empty-state">Tout le monde a payé pour ce filtre.</div>
          )}

          {unpaidGroupedByLevel.map(([levelName, list]) => (
            <div key={levelName} className="card table-card" style={{ marginBottom: 14 }}>
              <div style={{ padding: '10px 14px', fontWeight: 700, borderBottom: '1px solid var(--border)' }}>
                {levelName} · {list.length} non payé{list.length > 1 ? 's' : ''}
              </div>
              <table className="table table-simple">
                <thead>
                  <tr>
                    <th>Élève</th>
                    <th>Matières ({selectedTeacher.teacher_name})</th>
                    <th>Autres matières</th>
                    <th>Mois précédent</th>
                    <th>Téléphones</th>
                    {!isAssociate && <th>Relance</th>}
                  </tr>
                </thead>
                <tbody>
                  {list.map((st) => {
                    const phone = st.parent_phone || st.student_phone;
                    return (
                      <tr key={st.student_id}>
                        <td>
                          <strong>{st.full_name}</strong>
                        </td>
                        <td>{st.subjects_with_teacher.join(', ')}</td>
                        <td>
                          {st.other_subjects.length > 0 ? (
                            <span className="muted">
                              Rien payé · aussi{' '}
                              {st.other_subjects
                                .map((o) => `${o.subject_name}${o.teacher_name ? ` (${o.teacher_name})` : ''}`)
                                .join(', ')}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              st.prev_status === 'paid_prev'
                                ? 'ok'
                                : st.prev_status === 'new'
                                ? 'info'
                                : 'warning'
                            }`}
                          >
                            {st.prev_status_label}
                          </span>
                        </td>
                        <td>
                          {st.parent_phone && (
                            <div>
                              Parent :{' '}
                              <button
                                type="button"
                                className="link-btn"
                                onClick={() =>
                                  openWhatsApp(
                                    st.parent_phone,
                                    buildProfsWhatsAppReminder({ student: st, month, hideMoney })
                                  )
                                }
                              >
                                {st.parent_phone}
                              </button>
                            </div>
                          )}
                          {st.student_phone && (
                            <div>
                              Élève :{' '}
                              <button
                                type="button"
                                className="link-btn"
                                onClick={() =>
                                  openWhatsApp(
                                    st.student_phone,
                                    buildProfsWhatsAppReminder({ student: st, month, hideMoney })
                                  )
                                }
                              >
                                {st.student_phone}
                              </button>
                            </div>
                          )}
                          {!st.parent_phone && !st.student_phone && <span className="muted">Aucun numéro</span>}
                        </td>
                        {!isAssociate && (
                          <td>
                            {phone ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-whatsapp"
                                onClick={() =>
                                  openWhatsApp(
                                    phone,
                                    buildProfsWhatsAppReminder({ student: st, month, hideMoney })
                                  )
                                }
                              >
                                Relancer
                              </button>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid cols-2" style={{ gap: 14 }}>
          {(data?.cards || []).map((card) => (
            <div key={card.teacher_id} className="card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0 }}>{card.teacher_name}</h3>
                  <PrintReportButton
                    apiPath={buildTeacherReportPath(card.teacher_id, month)}
                    showPrint={false}
                    showDownload={true}
                    downloadLabel="Télécharger PDF"
                    className="btn secondary btn-sm"
                  />
                </div>
                <strong style={{ color: pctColor(card.pct) }}>{card.pct}% payé</strong>
              </div>

              <div className="muted" style={{ fontSize: 13, margin: '6px 0 8px' }}>
                <strong>{card.enrolled}</strong> inscrits · <strong>{card.paid}</strong> payés ·{' '}
                {card.remaining > 0 ? (
                  <button
                    type="button"
                    className="link-btn"
                    style={{ color: '#dc2626', fontWeight: 700 }}
                    onClick={() => openUnpaid(card.teacher_id, 'all')}
                  >
                    {card.remaining} reste{card.remaining > 1 ? 'nt' : ''}
                  </button>
                ) : (
                  <span style={{ color: '#15803d', fontWeight: 700 }}>0 reste</span>
                )}
              </div>

              <div
                style={{
                  height: 8,
                  borderRadius: 999,
                  background: 'var(--border, #e5e7eb)',
                  overflow: 'hidden',
                  marginBottom: 10,
                }}
              >
                <div
                  style={{
                    width: `${card.pct}%`,
                    height: '100%',
                    background: pctColor(card.pct),
                  }}
                />
              </div>

              <table className="table table-simple" style={{ fontSize: 13 }}>
                <thead>
                  <tr>
                    <th>Niveau</th>
                    <th>Élèves</th>
                    <th>Payés</th>
                    <th>Reste</th>
                  </tr>
                </thead>
                <tbody>
                  {card.levels.map((lv) => (
                    <tr key={lv.level_id}>
                      <td>{lv.level_name}</td>
                      <td>{lv.enrolled}</td>
                      <td>{lv.paid}</td>
                      <td>
                        {lv.remaining > 0 ? (
                          <button
                            type="button"
                            className="link-btn"
                            style={{ color: '#dc2626', fontWeight: 700 }}
                            onClick={() => openUnpaid(card.teacher_id, lv.level_id)}
                          >
                            {lv.remaining}
                          </button>
                        ) : (
                          <span style={{ color: '#15803d' }}>0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div style={{ marginTop: 10 }}>
                {card.remaining > 0 ? (
                  <button
                    type="button"
                    className="btn secondary btn-sm allow-readonly"
                    onClick={() => openUnpaid(card.teacher_id, 'all')}
                  >
                    Voir les {card.remaining} non payé{card.remaining > 1 ? 's' : ''} →
                  </button>
                ) : (
                  <span className="badge ok">Tout le monde a payé</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
