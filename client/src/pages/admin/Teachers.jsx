import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import Modal, { Toast } from '../../components/shared/Modal';
import BackButton from '../../components/shared/BackButton';
import MonthPicker from '../../components/shared/MonthPicker';
import TeacherDetailModal from '../../components/admin/TeacherDetailModal';
import TeachersPayTab from './TeachersPayTab';
import ImportTeachersModal from '../../components/import/ImportTeachersModal';
import { monthToPeriod } from '../../utils/month';
import { useDataRefresh } from '../../context/DataRefreshContext';
import PrintReportButton from '../../components/shared/PrintReportButton';
import { buildCenterReportPath, buildClassReportPath, buildTeacherReportPath } from '../../utils/reportPdf';
import ReportActions from '../../components/shared/ReportActions';
import TeacherFormModal from '../../components/admin/TeacherFormModal';
import ClassPaymentTables from '../../components/shared/ClassPaymentTables';
import DeleteStudentButton from '../../components/shared/DeleteStudentButton';
import { CYCLE_LABELS, CYCLE_ORDER } from '../../utils/cycles';
import { formatMoney, formatMoneyExact } from '../../utils/format';

export default function AdmTeachers() {
  const { notifyPaymentRecorded } = useDataRefresh();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'classes';
  const month = params.get('month') || new Date().toISOString().slice(0, 7);

  const [view, setView] = useState('overview');
  const [selectedCycle, setSelectedCycle] = useState(null);
  const [selectedLevelId, setSelectedLevelId] = useState(null);
  const [levelsOverview, setLevelsOverview] = useState(null);
  const [classData, setClassData] = useState(null);
  const [teachers, setTeachers] = useState([]);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const [addOpen, setAddOpen] = useState(false);
  const [editTeacher, setEditTeacher] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [assignOpen, setAssignOpen] = useState(null);
  const [assignForm, setAssignForm] = useState({
    teacher_id: '',
    remuneration_mode: 'fixed_per_student',
    percentage_override: '',
    fixed_amount_per_student: '',
  });
  const [subjectDetail, setSubjectDetail] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailMonth, setDetailMonth] = useState(month);
  const [payFromDetail, setPayFromDetail] = useState(null);
  const [importOpen, setImportOpen] = useState(false);

  function setMonth(m) {
    const next = new URLSearchParams(params);
    next.set('month', m);
    setParams(next);
  }

  async function loadTeachers() {
    const d = await api('/teachers');
    setTeachers(d.teachers || []);
  }

  async function loadCatalog() {
    const d = await api('/teachers/catalog');
    setCatalog(d);
  }

  async function loadOverview() {
    const d = await api('/class-analytics/levels-overview');
    setLevelsOverview(d);
  }

  async function loadClass(levelId, m = month) {
    const d = await api(`/class-analytics/synthesis?level_id=${levelId}&month=${m}`);
    setClassData(d);
  }

  function deleteStudentButton(st) {
    return (
      <DeleteStudentButton
        student={st}
        onDeleted={async () => {
          setSubjectDetail(null);
          if (classData?.level?.id) await loadClass(classData.level.id);
        }}
        onError={(e) => setErr(e.message || 'Erreur')}
      />
    );
  }

  useEffect(() => {
    if (tab !== 'classes') return;
    loadOverview().catch((e) => setErr(e.message));
    loadTeachers().catch(() => {});
    loadCatalog().catch(() => {});
  }, [tab]);

  useEffect(() => {
    if (view === 'class' && selectedLevelId) {
      loadClass(selectedLevelId).catch((e) => setErr(e.message));
    }
  }, [view, selectedLevelId, month]);

  function enterCycle(cycleId) {
    setView('cycle');
    setSelectedCycle(cycleId);
    setSelectedLevelId(null);
    setClassData(null);
  }

  function openClass(levelId, cycleId) {
    setSelectedLevelId(levelId);
    setSelectedCycle(cycleId);
    setView('class');
  }

  function goBack() {
    if (view === 'class') {
      setView('cycle');
      setClassData(null);
      setSelectedLevelId(null);
    } else if (view === 'cycle') {
      setView('overview');
      setSelectedCycle(null);
    }
  }

  async function onTeacherSaved() {
    setMsg('Professeur enregistré.');
    await loadTeachers();
    await loadOverview();
    if (selectedLevelId) await loadClass(selectedLevelId);
    if (detail?.teacher?.id) await openDetail(detail.teacher.id);
  }

  async function submitAssign(e) {
    e.preventDefault();
    if (!assignOpen || !assignForm.teacher_id) return setErr('Choisissez un professeur.');
    try {
      const t = teachers.find((x) => x.id === Number(assignForm.teacher_id));
      await api('/class-analytics/assign-teacher', {
        method: 'POST',
        body: {
          level_id: selectedLevelId,
          subject_id: assignOpen.subject_id,
          teacher_id: Number(assignForm.teacher_id),
          remuneration_mode: assignForm.remuneration_mode,
          percentage_override:
            assignForm.remuneration_mode === 'percentage' && assignForm.percentage_override !== ''
              ? Number(assignForm.percentage_override)
              : assignForm.remuneration_mode === 'percentage'
                ? t?.default_percentage ?? null
                : null,
          fixed_amount_per_student:
            assignForm.remuneration_mode === 'fixed_per_student' && assignForm.fixed_amount_per_student !== ''
              ? Number(assignForm.fixed_amount_per_student)
              : null,
        },
      });
      setMsg('Professeur affecté.');
      setAssignOpen(null);
      setAssignForm({ teacher_id: '', remuneration_mode: 'fixed_per_student', percentage_override: '', fixed_amount_per_student: '' });
      await loadClass(selectedLevelId);
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  async function openDetail(id, m = detailMonth) {
    setDetailMonth(m);
    const d = await api(`/teachers/${id}/detail?month=${m}`);
    setDetail(d);
  }

  const cycleLevels = selectedCycle ? levelsOverview?.cycles?.[selectedCycle] || [] : [];

  return (
    <div>
      <div className="topbar">
        <div>
          <h2 style={{ margin: 0 }}>Professeurs</h2>
          <p className="muted page-subtitle">Affectation des professeurs par classe et matière</p>
        </div>
        {tab === 'classes' && (
          <div className="topbar-actions">
            <button type="button" className="btn secondary" onClick={() => setImportOpen(true)}>
              Importer des professeurs
            </button>
            <ReportActions apiPath={buildCenterReportPath(month)} downloadLabel="PDF du centre" />
            <button type="button" className="btn btn-lg" onClick={() => { setEditTeacher(null); setAddOpen(true); }}>
              + Ajouter professeur
            </button>
          </div>
        )}
      </div>

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'classes' ? 'active' : ''}`} onClick={() => setParams({ tab: 'classes', month })}>
          Par classe
        </button>
        <button type="button" className={`tab-btn ${tab === 'paie' ? 'active' : ''}`} onClick={() => setParams({ tab: 'paie', month })}>
          Paie profs
        </button>
      </div>

      <Toast type="success" message={msg} onClose={() => setMsg(null)} />
      <Toast type="error" message={err} onClose={() => setErr(null)} />

      {tab === 'paie' && (
        <TeachersPayTab initialMonth={month} onOpenTeacher={(id, m) => openDetail(id, m).catch((e) => setErr(e.message))} />
      )}

      {tab === 'classes' && (
        <>
          {(view === 'cycle' || view === 'class') && (
            <div className="subview-toolbar">
              <BackButton onClick={goBack} ariaLabel="Retour" />
              {view === 'class' && <MonthPicker month={month} onChange={setMonth} />}
            </div>
          )}

          {view === 'overview' && (
            <div className="cycle-grid">
              {CYCLE_ORDER.map((cycle) => {
                const count = levelsOverview?.cycles?.[cycle]?.length || 0;
                if (!count) return null;
                return (
                  <button key={cycle} type="button" className="card cycle-card" onClick={() => enterCycle(cycle)}>
                    <h3>{CYCLE_LABELS[cycle]}</h3>
                    <p className="muted">{count} classes</p>
                  </button>
                );
              })}
            </div>
          )}

          {view === 'cycle' && (
            <section>
              <h3>{CYCLE_LABELS[selectedCycle]}</h3>
              <div className="class-cards">
                {cycleLevels.map((lv) => (
                  <div key={lv.level_id} className="class-card">
                    <h4>{lv.level_name}</h4>
                    <p className="muted">{lv.subject_count} matières · {lv.teacher_count} professeurs</p>
                    <p className="muted">{lv.student_count} élèves</p>
                    <button type="button" className="btn btn-sm" onClick={() => openClass(lv.level_id, selectedCycle)}>
                      Voir
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {view === 'class' && classData && (
            <>
              <div className="breadcrumb muted">
                Professeurs &gt; {CYCLE_LABELS[selectedCycle]} &gt; {classData.level.name}
              </div>
              <div className="grid cols-4 kpi-row">
                <div className="card stat"><div className="label">Effectif</div><div className="value">{classData.summary.total_students}</div></div>
                <div className="card stat"><div className="label">Matières</div><div className="value">{classData.summary.subject_count}</div></div>
                <div className="card stat"><div className="label">Professeurs</div><div className="value">{classData.summary.teacher_count}</div></div>
                <div className="card stat"><div className="label">Encaissé</div><div className="value">{formatMoney(classData.summary?.collected_total)}</div></div>
              </div>
              <div className="grid cols-3 kpi-row">
                <div className="card stat"><div className="label">Parts profs</div><div className="value">{formatMoneyExact(classData.summary?.teacher_share_total)}</div></div>
                <div className="card stat"><div className="label">Part école</div><div className="value">{formatMoneyExact(classData.summary?.school_share_total)}</div></div>
              </div>

              <div className="card table-card">
                <table className="table table-simple">
                  <thead>
                    <tr>
                      <th>Matière</th>
                      <th>Professeur</th>
                      <th>Rémunération</th>
                      <th>Inscrits</th>
                      <th>Payés</th>
                      <th>Dû au prof</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(classData.subjects || []).map((sub) => (
                      <tr key={sub.subject_id}>
                        <td>{sub.subject_name}</td>
                        <td>{sub.teacher_id ? sub.teacher_name : <span className="muted">Aucun professeur</span>}</td>
                        <td>{sub.teacher_id ? (
                          sub.needs_rate
                            ? <span className="badge warning">{sub.remuneration_label}</span>
                            : (
                              <>
                                {sub.remuneration_label || '—'}
                                {sub.assignment_notes && !String(sub.remuneration_label || '').includes(sub.assignment_notes) ? (
                                  <div className="muted">mention : {sub.assignment_notes}</div>
                                ) : null}
                              </>
                            )
                        ) : '—'}</td>
                        <td>{sub.enrolled_count}</td>
                        <td>{sub.paid_count ?? 0}</td>
                        <td>{sub.teacher_id ? formatMoneyExact(sub.teacher_due ?? sub.teacher_share) : '—'}</td>
                        <td>
                          <div className="action-group">
                            {sub.teacher_id ? (
                              <>
                                <button type="button" className="btn secondary btn-sm" onClick={() => setSubjectDetail(sub)}>
                                  Voir
                                </button>
                                <PrintReportButton
                                  apiPath={buildTeacherReportPath(sub.teacher_id, month, {
                                    levelId: classData.level.id,
                                    subjectId: sub.subject_id,
                                  })}
                                  showPrint={false}
                                  downloadLabel="PDF"
                                />
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => {
                                    setAssignOpen(sub);
                                    setAssignForm({
                                      teacher_id: String(sub.teacher_id),
                                      remuneration_mode: sub.remuneration_mode || 'fixed_per_student',
                                      percentage_override: sub.teacher_percentage != null ? String(sub.teacher_percentage) : '',
                                      fixed_amount_per_student: sub.fixed_amount_per_student != null ? String(sub.fixed_amount_per_student) : '',
                                    });
                                  }}
                                >
                                  Modifier
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setAssignOpen(sub);
                                  setAssignForm({
                                    teacher_id: sub.teacher_id ? String(sub.teacher_id) : '',
                                    remuneration_mode: sub.remuneration_mode || 'fixed_per_student',
                                    percentage_override: sub.teacher_percentage != null ? String(sub.teacher_percentage) : '',
                                    fixed_amount_per_student: sub.fixed_amount_per_student != null ? String(sub.fixed_amount_per_student) : '',
                                  });
                                }}
                              >
                                Affecter
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ClassPaymentTables
                paid={classData.payment_lists?.paid || []}
                unpaid={classData.payment_lists?.unpaid || []}
                overdue={classData.payment_lists?.overdue_over_month || []}
                renderPaidActions={deleteStudentButton}
                renderUnpaidActions={deleteStudentButton}
                renderOverdueActions={deleteStudentButton}
              />
              <div className="action-group" style={{ marginTop: 8 }}>
                <PrintReportButton
                  className="btn secondary"
                  apiPath={buildClassReportPath(classData.level.id, month, 'month')}
                  showPrint={false}
                  downloadLabel="PDF de la classe"
                />
              </div>
            </>
          )}
        </>
      )}

      <TeacherFormModal
        open={addOpen}
        onClose={() => { setAddOpen(false); setEditTeacher(null); }}
        teacher={editTeacher?.teacher || null}
        assignments={editTeacher?.assignments || []}
        catalog={catalog}
        onSuccess={() => onTeacherSaved().catch((e) => setErr(e.message))}
      />

      {assignOpen && (
        <Modal title={`Affecter — ${assignOpen.subject_name}`} onClose={() => setAssignOpen(null)}>
          <form onSubmit={submitAssign}>
            <div className="field">
              <label>Professeur *</label>
              <select value={assignForm.teacher_id} onChange={(e) => setAssignForm({ ...assignForm, teacher_id: e.target.value })} required>
                <option value="">— Choisir —</option>
                {teachers.filter((t) => t.status === 'active').map((t) => (
                  <option key={t.id} value={t.id}>{t.full_name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Mode rémunération *</label>
              <select
                value={assignForm.remuneration_mode}
                onChange={(e) => setAssignForm({ ...assignForm, remuneration_mode: e.target.value })}
              >
                <option value="fixed_per_student">Montant fixe / élève</option>
                <option value="percentage">Pourcentage</option>
              </select>
            </div>
            {assignForm.remuneration_mode === 'fixed_per_student' ? (
              <div className="field">
                <label>Montant par élève payé (DH) *</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={assignForm.fixed_amount_per_student}
                  onChange={(e) => setAssignForm({ ...assignForm, fixed_amount_per_student: e.target.value })}
                  placeholder={assignOpen.fixed_amount_per_student ? String(assignOpen.fixed_amount_per_student) : 'Ex. 100'}
                  required
                />
              </div>
            ) : (
              <div className="field">
                <label>Pourcentage *</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={assignForm.percentage_override}
                  onChange={(e) => setAssignForm({ ...assignForm, percentage_override: e.target.value })}
                  placeholder="Ex. 30"
                  required
                />
              </div>
            )}
            <button type="button" className="btn secondary btn-sm" style={{ marginBottom: 12 }} onClick={() => { setAssignOpen(null); setAddOpen(true); }}>
              + Créer un professeur
            </button>
            <button type="submit" className="btn">Valider</button>
          </form>
        </Modal>
      )}

      {subjectDetail && classData && (
        <Modal wide title={`${subjectDetail.subject_name} — ${classData.level.name}`} onClose={() => setSubjectDetail(null)}>
          {(() => {
            const paid = subjectDetail.payment_lists?.paid || (subjectDetail.students || []).filter((s) => s.bucket === 'paid');
            const unpaid = subjectDetail.payment_lists?.unpaid || (subjectDetail.students || []).filter((s) => s.bucket === 'unpaid');
            const overdue =
              subjectDetail.payment_lists?.overdue_over_month ||
              (subjectDetail.students || []).filter((s) => s.bucket === 'overdue_over_month');
            const collected = [...paid, ...unpaid, ...overdue].reduce((s, r) => s + Number(r.paid_amount ?? r.paid_this_month ?? 0), 0);
            const teacherShare = [...paid, ...unpaid, ...overdue].reduce((s, r) => s + Number(r.teacher_share || 0), 0);
            return (
              <>
          <div className="detail-grid" style={{ marginBottom: 16 }}>
            <div><span className="muted">Professeur</span><br />{subjectDetail.teacher_name}</div>
            <div><span className="muted">Rémunération</span><br />{subjectDetail.remuneration_label || '—'}</div>
            <div><span className="muted">Élèves</span><br />{paid.length + unpaid.length + overdue.length}</div>
            <div><span className="muted">Payés / non payés</span><br />{paid.length} / {unpaid.length}</div>
            <div><span className="muted">Encaissé matière</span><br />{formatMoneyExact(collected)}</div>
            <div><span className="muted">Part professeur</span><br />{formatMoneyExact(teacherShare)}</div>
          </div>
          <ClassPaymentTables
            paid={paid}
            unpaid={unpaid}
            overdue={overdue}
            showTeacherShare
            renderPaidActions={deleteStudentButton}
            renderUnpaidActions={deleteStudentButton}
            renderOverdueActions={deleteStudentButton}
          />
              </>
            );
          })()}
          <div className="action-group" style={{ marginTop: 12 }}>
            {subjectDetail.teacher_id && (
              <>
                <PrintReportButton
                  className="btn secondary"
                  apiPath={buildTeacherReportPath(subjectDetail.teacher_id, month, {
                    levelId: classData.level.id,
                    subjectId: subjectDetail.subject_id,
                  })}
                  showPrint={false}
                  downloadLabel="PDF du professeur"
                />
                <button type="button" className="btn secondary" onClick={() => openDetail(subjectDetail.teacher_id).catch((e) => setErr(e.message))}>
                  Voir fiche professeur
                </button>
              </>
            )}
          </div>
        </Modal>
      )}

      {detail && (
        <TeacherDetailModal
          data={detail}
          month={detailMonth}
          onClose={() => setDetail(null)}
          onEdit={() => {
            setEditTeacher(detail);
            setAddOpen(true);
          }}
          onDisable={async (t) => {
            await api(`/teachers/${t.id}`, { method: 'PATCH', body: { status: t.status === 'active' ? 'inactive' : 'active' } });
            setMsg('Statut mis à jour.');
            await openDetail(t.id);
          }}
          onPay={(t, fin) => setPayFromDetail({ teacher: t, finances: fin })}
        />
      )}

      {payFromDetail && detail && (
        <Modal title="Payer le professeur" onClose={() => setPayFromDetail(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amount = Number(e.target.amount.value);
              const p = monthToPeriod(detailMonth);
              const btn = e.currentTarget.querySelector('button[type="submit"]');
              if (btn) btn.disabled = true;
              try {
                await api('/teacher-payments', {
                  method: 'POST',
                  body: {
                    teacher_id: payFromDetail.teacher.id,
                    amount,
                    period_start: detail.period_start || p.period_start,
                    period_end: detail.period_end || p.period_end,
                  },
                });
                notifyPaymentRecorded();
                setMsg('Paiement enregistré.');
                setPayFromDetail(null);
                await openDetail(payFromDetail.teacher.id);
              } catch (ex) {
                setErr(ex.message || 'Erreur');
              } finally {
                if (btn) btn.disabled = false;
              }
            }}
          >
            <div className="field">
              <label>Montant versé</label>
              <input name="amount" type="number" min="0" defaultValue={Math.round(payFromDetail.finances.balance || 0)} required />
            </div>
            <button type="submit" className="btn btn-lg">Confirmer</button>
          </form>
        </Modal>
      )}
      <ImportTeachersModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSuccess={() => {
          setMsg('Import professeurs terminé.');
          loadOverview().catch(() => {});
          loadTeachers().catch(() => {});
          if (selectedLevelId) loadClass(selectedLevelId).catch(() => {});
        }}
      />
    </div>
  );
}
