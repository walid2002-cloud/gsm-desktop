import ProgressRing from '../../components/ui/ProgressRing';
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
  const [studentsTeacherId, setStudentsTeacherId] = useState(null);
  const [stFilter, setStFilter] = useState('all');
  const [stLevel, setStLevel] = useState('all');
  const [stSearch, setStSearch] = useState('');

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

  const studentsTeacher = useMemo(
    () => (data?.cards || []).find((c) => Number(c.teacher_id) === Number(studentsTeacherId)) || null,
    [data, studentsTeacherId]
  );
  const studentsGrouped = useMemo(() => {
    if (!studentsTeacher) return [];
    const q = stSearch.trim().toLowerCase();
    const map = new Map();
    for (const st of studentsTeacher.students || []) {
      if (stFilter === 'paid' && !st.paid) continue;
      if (stFilter === 'unpaid' && st.paid) continue;
      if (stLevel !== 'all' && Number(st.level_id) !== Number(stLevel)) continue;
      if (q && !String(st.full_name).toLowerCase().includes(q)) continue;
      if (!map.has(st.level_name)) map.set(st.level_name, []);
      map.get(st.level_name).push(st);
    }
    return [...map.entries()];
  }, [studentsTeacher, stFilter, stLevel, stSearch]);

  function openStudents(teacherId) {
    setSelectedTeacherId(null);
    setStudentsTeacherId(teacherId);
    setStFilter('all');
    setStLevel('all');
    setStSearch('');
  }

  function openUnpaid(teacherId, lvlId = 'all') {
    setStudentsTeacherId(null);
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

      {studentsTeacher ? (
        <div>
          <div className="nav-back-row" style={{ marginBottom: 10 }}>
            <BackButton onClick={() => setStudentsTeacherId(null)} ariaLabel="Retour aux professeurs" />
          </div>
          <div className="topbar" style={{ marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0 }}>
                {studentsTeacher.teacher_name} — Ses élèves ({studentsTeacher.enrolled})
              </h3>
              <p className="muted" style={{ margin: '4px 0 0' }}>
                {studentsTeacher.paid} ont payé · {studentsTeacher.remaining} n’ont pas encore payé · {formatMonthFr(month)}
              </p>
            </div>
            <input
              type="search"
              className="input"
              placeholder="Chercher un élève…"
              value={stSearch}
              onChange={(e) => setStSearch(e.target.value)}
              style={{ maxWidth: 260 }}
              aria-label="Chercher un élève"
            />
          </div>
          <div className="filters-bar card" style={{ marginBottom: 12 }}>
            {[
              ['all', `Tous (${studentsTeacher.enrolled})`],
              ['paid', `Payés (${studentsTeacher.paid})`],
              ['unpaid', `Non payés (${studentsTeacher.remaining})`],
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`btn btn-sm allow-readonly ${stFilter === k ? '' : 'secondary'}`}
                onClick={() => setStFilter(k)}
              >
                {label}
              </button>
            ))}
            <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--border)', margin: '0 4px' }} aria-hidden="true" />
            <button
              type="button"
              className={`btn btn-sm allow-readonly ${stLevel === 'all' ? '' : 'secondary'}`}
              onClick={() => setStLevel('all')}
            >
              Tous les niveaux
            </button>
            {studentsTeacher.levels.map((lv) => (
              <button
                key={lv.level_id}
                type="button"
                className={`btn btn-sm allow-readonly ${Number(stLevel) === Number(lv.level_id) ? '' : 'secondary'}`}
                onClick={() => setStLevel(lv.level_id)}
              >
                {lv.level_name} ({lv.enrolled})
              </button>
            ))}
          </div>
          {studentsGrouped.length === 0 && <div className="card empty-state">Aucun élève pour ce filtre.</div>}
          {studentsGrouped.map(([levelName, list]) => (
            <div key={levelName} className="card table-card" style={{ marginBottom: 14 }}>
              <div style={{ padding: '10px 14px', fontWeight: 700, borderBottom: '1px solid var(--border)' }}>
                {levelName} · {list.length} élève{list.length > 1 ? 's' : ''}
              </div>
              <table className="table table-simple ps-students">
                <thead>
                  <tr>
                    <th style={{ width: 40 }}>#</th>
                    <th>Élève</th>
                    <th>{formatMonthFr(month)}</th>
                    <th className="ps-subj">Matières avec {studentsTeacher.teacher_name}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((st, i) => (
                    <tr key={st.student_id}>
                      <td className="muted">{i + 1}</td>
                      <td>
                        <strong>{st.full_name}</strong>
                      </td>
                      <td>
                        <span
                          className={`badge ${st.paid ? 'ok' : 'warning'}`}
                          style={st.paid ? { background: '#dcfce7', color: '#15803d', borderColor: '#bbf7d0' } : undefined}
                        >
                          {st.paid ? 'Payé' : 'Pas payé'}
                        </span>
                      </td>
                      <td className="ps-subj">{(st.subjects || []).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : selectedTeacher ? (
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
        <div className="grid cols-2 stagger" style={{ gap: 14 }}>
          {(data?.cards || []).map((card) => (
            <div key={card.teacher_id} className="card prof-card">
              <div className="prof-card-head">
                <span className="avatar">
                  {String(card.teacher_name || '?')
                    .replace(/^(prof|ma[iî]tre)\s+/i, '')
                    .slice(0, 2)
                    .toUpperCase()}
                </span>
                <div className="prof-card-title">
                  <h3>{card.teacher_name}</h3>
                  <div className="prof-card-chips">
                    <span className="chip-stat">{card.enrolled} inscrits</span>
                    <span className="chip-stat ok">{card.paid} payés</span>
                    {card.remaining > 0 ? (
                      <button type="button" className="chip-stat bad allow-readonly" onClick={() => openUnpaid(card.teacher_id, 'all')}>
                        {card.remaining} reste{card.remaining > 1 ? 'nt' : ''}
                      </button>
                    ) : (
                      <span className="chip-stat ok">0 reste</span>
                    )}
                  </div>
                </div>
                <ProgressRing pct={card.pct} color={pctColor(card.pct)} label={`${card.pct}% payé`} />
              </div>
              <div className="prof-card-tools">
                <PrintReportButton
                  apiPath={buildTeacherReportPath(card.teacher_id, month)}
                  showPrint={false}
                  showDownload={true}
                  downloadLabel="Télécharger PDF"
                  className="btn secondary btn-sm"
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

              <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {Array.isArray(card.students) && card.students.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm allow-readonly"
                    onClick={() => openStudents(card.teacher_id)}
                  >
                    Voir ses {card.enrolled} élèves →
                  </button>
                )}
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
