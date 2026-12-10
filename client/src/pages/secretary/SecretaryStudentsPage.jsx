import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import Modal, { Toast } from '../../components/shared/Modal';
import BackButton from '../../components/shared/BackButton';
import EnrollmentModal from '../../components/shared/EnrollmentModal';
import AddStudentWithEnrollmentModal from '../../components/shared/AddStudentWithEnrollmentModal';
import PaymentModal from '../../components/shared/PaymentModal';
import ImportStudentsModal from '../../components/import/ImportStudentsModal';
import { PAY_LABEL, badgeClassForPayment } from '../../components/shared/constants';
import { formatDateFr } from '../../utils/whatsapp';
import ReportActions from '../../components/shared/ReportActions';
import { buildCenterReportPath, buildClassReportPath, buildStudentReportPath } from '../../utils/reportPdf';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import MonthPicker from '../../components/shared/MonthPicker';
import ClassPaymentTables from '../../components/shared/ClassPaymentTables';
import DeleteStudentButton from '../../components/shared/DeleteStudentButton';
import LoadError from '../../components/shared/LoadError';
import { formatMoney } from '../../utils/format';
import { isIndependentLevel, levelsGroupedForSelect } from '../../utils/cycles';
import EditStudentModal from '../../components/shared/EditStudentModal';
import RegistrationFeeCheckbox from '../../components/shared/RegistrationFeeCheckbox';
import { detectFormulaFromSubscription } from '../../logic/formulas';

export default function SecretaryStudentsPage() {
  const location = useLocation();
  const nav = useNavigate();

  const [view, setView] = useState('overview');
  const [selectedCycle, setSelectedCycle] = useState(null);
  const [selectedLevelId, setSelectedLevelId] = useState(null);
  const [overview, setOverview] = useState(null);
  const [levelData, setLevelData] = useState(null);
  const [levels, setLevels] = useState([]);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [stopOpen, setStopOpen] = useState(false);
  const [stopForm, setStopForm] = useState({ reason: '', stopped_at: '' });

  const [profile, setProfile] = useState(null);
  const [profileFromClass, setProfileFromClass] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editRow, setEditRow] = useState(null);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [quickPay, setQuickPay] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [subjectPicker, setSubjectPicker] = useState(null);
  const [levelSubjectChoices, setLevelSubjectChoices] = useState([]);
  const [regFeesByStudent, setRegFeesByStudent] = useState({});

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    setErr(null);
    try {
      const [ov, lv] = await Promise.all([api('/secretary/students-overview'), api('/levels')]);
      if (!ov || !Array.isArray(ov.cycles)) {
        throw new Error('Réponse élèves invalide. Réessayez ou contactez l’administrateur.');
      }
      setOverview(ov);
      setLevels(lv.levels || []);
    } catch (e) {
      setOverview(null);
      throw e;
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadLevel = useCallback(async (levelId, m = month) => {
    const [data, feesRes] = await Promise.all([
      api(`/secretary/levels/${levelId}?month=${m}`),
      api(`/registration-fees?month=${encodeURIComponent(m)}`).catch(() => ({ byStudent: {} })),
    ]);
    setLevelData(data);
    setRegFeesByStudent(feesRes.paidEverByStudent || feesRes.byStudent || {});
  }, [month]);

  useEffect(() => {
    loadOverview().catch((e) => setErr(e.message || 'Impossible de charger les élèves. Réessayer.'));
  }, [loadOverview]);

  usePaymentRefresh(() => {
    loadOverview().catch((e) => setErr(e.message || 'Impossible de recharger les élèves.'));
    if (selectedLevelId) loadLevel(selectedLevelId, month).catch((e) => setErr(e.message || 'Erreur'));
  });

  useEffect(() => {
    if (view === 'class' && selectedLevelId) {
      loadLevel(selectedLevelId, month).catch((e) => setErr(e.message || 'Erreur'));
    }
  }, [view, selectedLevelId, month, loadLevel]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const fromQuery = Number(params.get('student'));
    const id = fromQuery || location.state?.openStudentId;
    if (!id) return;
    openProfile(id, true);
    nav(location.pathname, { replace: true, state: null });
  }, [location.state, location.search]);

  const cycleData = useMemo(
    () => overview?.cycles?.find((c) => c.id === selectedCycle) || null,
    [overview, selectedCycle]
  );

  function enterCycle(cycleId) {
    setView('cycle');
    setSelectedCycle(cycleId);
    setSelectedLevelId(null);
    setLevelData(null);
  }

  function openClass(levelId) {
    setSelectedLevelId(levelId);
    setView('class');
  }

  function goBack() {
    if (profile) {
      setProfile(null);
      return;
    }
    if (view === 'class') {
      setView('cycle');
      setLevelData(null);
      setSelectedLevelId(null);
    } else if (view === 'cycle') {
      setView('overview');
      setSelectedCycle(null);
    }
  }

  async function openProfile(id, fromSearch = false, { openEnroll = false } = {}) {
    if (!id) {
      setErr('Élève introuvable.');
      return;
    }
    setErr(null);
    try {
      const d = await api(`/students/${id}/detail-full`);
      if (!d?.student?.id) {
        throw new Error('Fiche élève invalide. Réessayez.');
      }
      setProfile(d);
      setProfileFromClass(fromSearch ? false : view === 'class');
      if (openEnroll) setEnrollOpen(true);
    } catch (e) {
      setProfile(null);
      setErr(e.message || 'Impossible d’ouvrir la fiche élève.');
    }
  }

  async function refreshAll() {
    await loadOverview();
    if (selectedLevelId) await loadLevel(selectedLevelId);
  }

  async function handleStudentCreated(result) {
    setMsg(
      result.first_payment_amount
        ? `Élève inscrit — ${Math.round(Number(result.first_payment_amount) || 0)} DH encaissés.`
        : 'Élève créé avec succès.'
    );
    if (result.level_id) {
      openClass(result.level_id);
    }
    await refreshAll();
  }

  function handleViewCreatedStudent(result) {
    const id = result.student_id || result.id;
    if (id) openProfile(id, false);
  }

  async function saveEdit(e) {
    e.preventDefault();
    if (!editRow) return;
    try {
      const level = levels.find((l) => l.id === Number(editRow.level_id));
      await api(`/students/${editRow.id}`, {
        method: 'PATCH',
        body: {
          full_name: editRow.full_name,
          student_phone: editRow.student_phone,
          level_id: Number(editRow.level_id),
          cycle: level?.cycle || editRow.cycle,
          enrollment_date: editRow.enrollment_date || null,
        },
      });
      setMsg('Élève mis à jour.');
      setEditOpen(false);
      if (profile?.student?.id === editRow.id) await openProfile(editRow.id);
      await refreshAll();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  function deleteStudentButton(st) {
    return (
      <DeleteStudentButton
        student={st}
        className="btn danger-outline"
        onDeleted={async () => {
          setProfile(null);
          setMsg(`${st.full_name} supprimé.`);
          await refreshAll();
        }}
        onError={(e) => setErr(e.message || 'Erreur')}
      />
    );
  }

  function openEdit(st) {
    setEditRow({
      id: st.student_id || st.id,
      full_name: st.full_name || '',
      student_phone: st.student_phone || st.phone || '',
      level_id: st.level_id || selectedLevelId,
      cycle: st.cycle || levelData?.level?.cycle,
      enrollment_date: st.enrollment_date || null,
    });
    setEditOpen(true);
  }

  function editStudentButton(st) {
    return (
      <button type="button" className="btn secondary" onClick={() => openEdit(st)}      >
        Modifier l’élève
      </button>
    );
  }

  async function archiveStudent(s) {
    if (!window.confirm(`Archiver ${s.full_name} ?`)) return;
    try {
      await api(`/students/${s.id}`, { method: 'PATCH', body: { status: 'archive' } });
      setMsg(`${s.full_name} archivé.`);
      setProfile(null);
      await refreshAll();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  const activeSub = profile?.subscriptions?.find((s) => s.status === 'active');
  const profileStudent = profile?.student;

  async function openAddSubject(st) {
    if (!st?.subscription_id) {
      await openProfile(st.student_id || st.id, false, { openEnroll: true });
      return;
    }
    const levelId = selectedLevelId || profileStudent?.level_id;
    try {
      const d = await api(`/subjects/by-level/${levelId}`);
      setLevelSubjectChoices(d.subjects || []);
      setSubjectPicker(st);
    } catch (e) {
      setErr(e.message || 'Impossible de charger les matières.');
    }
  }

  async function saveSubjectIds(st, ids, message) {
    await api(`/subscriptions/${st.subscription_id}`, { method: 'PATCH', body: { subject_ids: ids } });
    setSubjectPicker(null);
    setMsg(message);
    await refreshAll();
    const sid = st.student_id || st.id;
    if (profile?.student?.id === sid) await openProfile(sid);
  }

  async function addChosenSubject(subject) {
    const st = subjectPicker;
    if (!st) return;
    const ids = [...new Set([...(st.subject_lines || []).map((l) => Number(l.subject_id)), Number(subject.id)])];
    try {
      await saveSubjectIds(st, ids, `${subject.name} ajoutée pour ${st.full_name}.`);
    } catch (e) {
      setErr(e.message || 'Impossible d’ajouter la matière.');
    }
  }

  async function removeSubject(st, line) {
    const lines = st.subject_lines || [];
    if (lines.length <= 1) {
      setErr('Gardez au moins une matière. Pour tout retirer, modifiez l’inscription.');
      return;
    }
    if (!window.confirm(`Retirer ${line.subject_name} pour ${st.full_name} ?`)) return;
    const ids = lines.map((l) => Number(l.subject_id)).filter((id) => id !== Number(line.subject_id));
    try {
      await saveSubjectIds(st, ids, `${line.subject_name} retirée pour ${st.full_name}.`);
    } catch (e) {
      setErr(e.message || 'Impossible de retirer la matière.');
    }
  }

  function subjectControls(st) {
    const lines = st.subject_lines || [];
    return (
      <div className="student-subject-lines">
        {lines.length === 0 && <span className="muted">Aucune matière</span>}
        {lines.map((l) => (
          <div key={l.subject_id} className="student-subject-chip">
            <span className="student-subject-chip-text">
              <span className="student-subject-name">{l.subject_name}</span>
              {l.teacher_name ? <span className="student-subject-teacher">{l.teacher_name}</span> : null}
            </span>
            {st.subscription_id ? (
              <button
                type="button"
                className="student-subject-remove"
                onClick={() => removeSubject(st, l)}
                aria-label={`Retirer ${l.subject_name}`}
                title="Retirer"
              >
                ×
              </button>
            ) : null}
          </div>
        ))}
        <button type="button" className="student-subject-add" onClick={() => openAddSubject(st)}>
          + Ajouter une matière
        </button>
      </div>
    );
  }
  const lastPayment = activeSub?.payments?.[0];
  const lastReceipt = activeSub?.payments?.find((p) => p.receipt_number);
  const showBack = view !== 'overview' || profile;

  return (
    <div>
      <div className="topbar">
        <div>
          <h2>Élèves</h2>
          {view === 'overview' && overview && (
            <p className="muted page-subtitle">Total élèves actifs : {overview.total_active}</p>
          )}
          {view === 'class' && levelData && (
            <p className="muted page-subtitle">
              {levelData.level?.name} — {levelData.summary?.total ?? levelData.summary?.total_students ?? 0} élèves
            </p>
          )}
        </div>
        {view === 'overview' && (
          <div className="topbar-actions">
            <ReportActions apiPath={buildCenterReportPath(month)} downloadLabel="PDF du centre" />
            <button type="button" className="btn secondary" onClick={() => setImportOpen(true)}>
              Importer des élèves
            </button>
            <button type="button" className="btn btn-lg" onClick={() => { setErr(null); setAddOpen(true); }}>
              Ajouter élève
            </button>
          </div>
        )}
      </div>

      {showBack && (
        <div className="nav-back-row">
          <BackButton onClick={goBack} ariaLabel="Retour" />
        </div>
      )}

      <Toast type="success" message={msg} onClose={() => setMsg(null)} />
      {view !== 'overview' && <Toast type="error" message={err} onClose={() => setErr(null)} />}

      {view === 'overview' && err && (
        <LoadError
          message={err}
          onRetry={() =>
            loadOverview().catch((e) => setErr(e.message || 'Impossible de charger les élèves. Réessayer.'))
          }
        />
      )}

      {view === 'overview' && loadingOverview && !overview && !err && (
        <p className="muted empty-state">Chargement des élèves…</p>
      )}

      {view === 'overview' && overview && !err && (
        <>
          {Number(overview.total_active) === 0 && (
            <div className="card empty-state" style={{ marginBottom: 16 }}>
              Aucun élève enregistré
            </div>
          )}
          {(overview.cycles || []).length === 0 ? (
            <div className="card empty-state">Aucun cycle / niveau configuré.</div>
          ) : (
            <div className="cycle-grid">
              {(overview.cycles || []).map((c) => (
                <button key={c.id} type="button" className="card cycle-card" onClick={() => enterCycle(c.id)}>
                  <h3>{c.label}</h3>
                  <p className="muted">{c.student_count} élève{c.student_count !== 1 ? 's' : ''}</p>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {view === 'cycle' && cycleData && (
        <section>
          <h3>{cycleData.label}</h3>
          {(cycleData.levels || []).length === 0 ? (
            <div className="card empty-state">Aucun élève enregistré</div>
          ) : (
            <div className="class-cards">
              {(cycleData.levels || []).map((lv) => (
                <div key={lv.id} className="class-card">
                  <h4>{lv.name}</h4>
                  <p className="muted">{lv.student_count} élève{lv.student_count !== 1 ? 's' : ''}</p>
                  <button type="button" className="btn btn-sm" onClick={() => openClass(lv.id)}>Voir</button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {view === 'class' && levelData && !profile && (
        <>
          <div className="report-toolbar" style={{ marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <MonthPicker month={month} onChange={setMonth} />
            <ReportActions apiPath={buildClassReportPath(selectedLevelId, month, 'month')} downloadLabel="PDF de la classe" />
          </div>
          <div className="grid cols-4 kpi-row">
            <div className="card stat"><div className="label">Ont payé</div><div className="value">{levelData.summary?.paid ?? levelData.summary?.paid_students ?? 0}</div></div>
            <div className="card stat"><div className="label">Pas encore payé</div><div className="value">{levelData.summary?.unpaid_current ?? levelData.summary?.unpaid ?? 0}</div></div>
            <div className="card stat stat-danger"><div className="label">Retard &gt; 1 mois</div><div className="value">{levelData.summary?.overdue_over_month ?? levelData.summary?.late ?? 0}</div></div>
            <div className="card stat stat-warning"><div className="label">À encaisser</div><div className="value">{formatMoney(levelData.summary?.remaining_to_collect)}</div></div>
          </div>

          {(levelData.summary?.no_subscription > 0 || (levelData.not_enrolled || []).length > 0) && (
            <div className="card" style={{ marginBottom: 16, borderLeft: '4px solid var(--warning, #d97706)' }}>
              <strong>Élèves pas encore inscrits</strong>
              <p className="muted" style={{ marginBottom: 8 }}>
                Ces élèves sont dans la classe mais n’ont pas d’inscription (matières / tarif). Ils n’apparaissent pas dans les tableaux de paiement tant qu’ils ne sont pas inscrits.
              </p>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {(levelData.not_enrolled || []).map((st) => (
                  <li key={st.student_id || st.id}>
                    {st.full_name}{' '}
                    <button
                      type="button"
                      className="btn secondary btn-sm"
                      onClick={() => openProfile(st.student_id || st.id, false, { openEnroll: true })}
                    >
                      Voir / Inscrire
                    </button>{' '}
                    {editStudentButton(st)}{' '}
                    {deleteStudentButton(st)}
                    {subjectControls(st)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="muted" style={{ marginTop: 0 }}>
            En haut, les élèves déjà payés ce mois. Pour les autres, Encaisser permet de corriger le prix et d’ajouter le numéro.
          </p>
          <ClassPaymentTables
            paid={levelData.payment_lists?.paid || []}
            unpaid={levelData.payment_lists?.unpaid || []}
            overdue={levelData.payment_lists?.overdue_over_month || []}
            renderNameExtra={(st) => {
              const sid = Number(st.student_id || st.id);
              return (
                <>
                  {subjectControls(st)}
                  <div style={{ marginTop: 4 }}>
                    <RegistrationFeeCheckbox
                      studentId={sid}
                      studentName={st.full_name}
                      month={month}
                      checked={Boolean(regFeesByStudent[sid] && String(regFeesByStudent[sid].month).slice(0, 7) === String(month).slice(0, 7))}
                      paidRecord={regFeesByStudent[sid] || null}
                      compact
                      onChanged={() => loadLevel(selectedLevelId, month)}
                      onError={(m) => setErr(m)}
                    />
                  </div>
                </>
              );
            }}
            renderPaidActions={(st) => (
              <div className="action-group student-row-actions">
                <button type="button" className="btn secondary" onClick={() => openProfile(st.student_id || st.id)}>
                  Voir
                </button>
                {editStudentButton(st)}
                {deleteStudentButton(st)}
              </div>
            )}
            renderUnpaidActions={(st) => (
              <div className="action-group student-row-actions">
                <button type="button" className="btn secondary" onClick={() => openProfile(st.student_id || st.id)}>
                  Voir
                </button>
                {editStudentButton(st)}
                {deleteStudentButton(st)}
                {st.subscription_id && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setQuickPay({
                        subscriptionId: st.subscription_id,
                        studentId: st.student_id,
                        studentName: st.full_name,
                        levelName: levelData.level.name,
                        studentPhone: st.phone || st.student_phone || '',
                        monthlyPrice: st.monthly_price,
                        expectedAmount: st.amount_due || st.monthly_price,
                      })
                    }
                  >
                    Encaisser
                  </button>
                )}
              </div>
            )}
            renderOverdueActions={(st) => (
              <div className="action-group student-row-actions">
                <button type="button" className="btn secondary" onClick={() => openProfile(st.student_id || st.id)}>
                  Voir
                </button>
                {editStudentButton(st)}
                {deleteStudentButton(st)}
                {st.subscription_id && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setQuickPay({
                        subscriptionId: st.subscription_id,
                        studentId: st.student_id,
                        studentName: st.full_name,
                        levelName: levelData.level.name,
                        studentPhone: st.phone || st.student_phone || '',
                        monthlyPrice: st.monthly_price,
                        expectedAmount: st.amount_due || st.monthly_price,
                      })
                    }
                  >
                    Encaisser
                  </button>
                )}
              </div>
            )}
          />
        </>
      )}

      <AddStudentWithEnrollmentModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        levels={levels}
        onViewStudent={handleViewCreatedStudent}
        onRefresh={handleStudentCreated}
      />

      {editOpen && editRow && (
        <EditStudentModal
          open={editOpen}
          onClose={() => {
            setEditOpen(false);
            setEditRow(null);
          }}
          student={editRow}
          levels={levels}
          currentMonth={month}
          onSuccess={async (message) => {
            setMsg(message || 'Élève modifié.');
            await loadOverview();
            if (selectedLevelId) await loadLevel(selectedLevelId, month);
            if (profile?.student?.id === editRow.id) await openProfile(editRow.id, profileFromClass);
          }}
        />
      )}

      {profile && profileStudent && (
        <Modal wide title={profileStudent.full_name} onClose={() => setProfile(null)}>
          {profileFromClass && (
            <div className="nav-back-row nav-back-row-in-modal">
              <BackButton onClick={() => setProfile(null)} ariaLabel={`Retour à ${levelData?.level?.name || 'la classe'}`} />
            </div>
          )}
          <div className="profile-header">
            <p className="profile-level">
              {profileStudent.level_name}
              {profileStudent.notes ? ` · ${profileStudent.notes}` : ''}
            </p>
            <p className="profile-phone">{profileStudent.student_phone || '—'}</p>
          </div>

          <section className="profile-block">
            <h4>Inscription</h4>
            {activeSub ? (
              <>
                {(() => {
                  const f = detectFormulaFromSubscription(
                    activeSub,
                    (activeSub.subject_lines || []).map((l) => l.subject_name)
                  );
                  return f ? (
                    <p style={{ marginTop: 0 }}>
                      <span className="badge info">{f.displayLabel || f.label}</span>
                    </p>
                  ) : null;
                })()}
                {subjectControls({
                  ...profileStudent,
                  student_id: profileStudent.id,
                  subscription_id: activeSub.id,
                  subject_lines: activeSub.subject_lines || [],
                })}
                <p><strong>{formatMoney(activeSub.total_price)} / mois</strong></p>
                <p>Prochaine échéance : {formatDateFr(activeSub.due_date)}</p>
                <p>
                  Statut :{' '}
                  <span className={`badge ${badgeClassForPayment(activeSub.payment_status)}`}>
                    {PAY_LABEL[activeSub.payment_status]}
                  </span>
                </p>
                <button type="button" className="btn secondary" onClick={() => setEnrollOpen(true)}>
                  Modifier inscription
                </button>
              </>
            ) : (
              <>
                <p className="muted">Cet élève n&apos;est pas encore inscrit.</p>
                <button type="button" className="btn" onClick={() => setEnrollOpen(true)}>Inscrire cet élève</button>
              </>
            )}
          </section>

          {activeSub && (
            <section className="profile-block">
              <h4>Paiement du mois</h4>
              <p>Dernier paiement : {lastPayment ? `${formatDateFr(lastPayment.payment_date)} — ${formatMoney(lastPayment.amount)}` : '—'}</p>
              <p>Prochaine échéance : {formatDateFr(activeSub.due_date)}</p>
              <button type="button" className="btn btn-lg btn-success" onClick={() => setPayOpen(true)}>Encaisser</button>
            </section>
          )}

          {activeSub && (
            <section className="profile-block">
              <h4>Reçus</h4>
              <p>Dernier reçu : {lastReceipt?.receipt_number || '—'}</p>
              <Link to="/sec/recus" className="btn secondary btn-sm" onClick={() => setProfile(null)}>Voir les reçus</Link>
            </section>
          )}

          {profileStudent.continuation_status === 'stopped' && (
            <section className="profile-block">
              <h4>Ne souhaite plus continuer</h4>
              <p>Depuis le {formatDateFr(profileStudent.stopped_at)}</p>
              <p>{profileStudent.stopped_reason || '—'}</p>
            </section>
          )}

          <div className="profile-footer">
            <ReportActions apiPath={buildStudentReportPath(profileStudent.id)} />
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setEditRow({ ...profileStudent, level_id: profileStudent.level_id });
                setEditOpen(true);
              }}
            >
              Modifier l’élève
            </button>
            {profileStudent.continuation_status !== 'stopped' && (
              <button
                type="button"
                className="btn danger-outline"
                onClick={() => {
                  setStopForm({ reason: '', stopped_at: new Date().toISOString().slice(0, 10) });
                  setStopOpen(true);
                }}
              >
                Ne souhaite plus continuer
              </button>
            )}
            <button type="button" className="btn danger-outline" onClick={() => archiveStudent(profileStudent)}>
              Archiver
            </button>
            {deleteStudentButton(profileStudent)}
          </div>
        </Modal>
      )}

      {subjectPicker && (
        <Modal title={`Ajouter une matière — ${subjectPicker.full_name}`} onClose={() => setSubjectPicker(null)}>
          <p className="muted">
            Le prix mensuel reste {formatMoney(subjectPicker.monthly_price)}. Il est réparti sur les matières.
          </p>
          {levelSubjectChoices.filter((s) => s && !(subjectPicker.subject_lines || []).some((l) => Number(l.subject_id) === Number(s.id))).length === 0 && (
            <p>Toutes les matières de cette classe sont déjà inscrites.</p>
          )}
          <div className="action-group">
            {levelSubjectChoices
              .filter((s) => s && !(subjectPicker.subject_lines || []).some((l) => Number(l.subject_id) === Number(s.id)))
              .map((s) => (
                <button key={s.id} type="button" className="btn secondary" onClick={() => addChosenSubject(s)}>
                  {s.name}
                </button>
              ))}
          </div>
        </Modal>
      )}

      <EnrollmentModal
        open={enrollOpen}
        onClose={() => setEnrollOpen(false)}
        student={profileStudent}
        editSubscriptionId={activeSub?.id}
        onSuccess={async () => {
          setMsg('Inscription enregistrée.');
          if (profileStudent?.id) await openProfile(profileStudent.id);
          await refreshAll();
        }}
      />

      <PaymentModal
        open={payOpen}
        onClose={() => setPayOpen(false)}
        subscriptionId={activeSub?.id}
        studentId={profileStudent?.id}
        studentName={profileStudent?.full_name}
        levelName={profileStudent?.level_name || levelData?.level?.name}
        studentPhone={profileStudent?.student_phone || ''}
        monthlyPrice={activeSub?.total_price}
        expectedAmount={activeSub?.total_price}
        onSuccess={async () => {
          setPayOpen(false);
          if (profileStudent?.id) await openProfile(profileStudent.id);
          await refreshAll();
        }}
      />

      <PaymentModal
        open={!!quickPay}
        onClose={() => setQuickPay(null)}
        subscriptionId={quickPay?.subscriptionId}
        studentId={quickPay?.studentId}
        studentName={quickPay?.studentName}
        levelName={quickPay?.levelName}
        studentPhone={quickPay?.studentPhone}
        monthlyPrice={quickPay?.monthlyPrice}
        expectedAmount={quickPay?.expectedAmount}
        onSuccess={async () => {
          setQuickPay(null);
          await refreshAll();
        }}
      />

      <ImportStudentsModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSuccess={async () => {
          setMsg('Import terminé.');
          await refreshAll();
        }}
      />

      {stopOpen && profileStudent && (
        <Modal title={`Ne souhaite plus continuer — ${profileStudent.full_name}`} onClose={() => setStopOpen(false)}>
          <p className="muted">
            Confirmation manuelle après contact. L’élève et l’historique financier sont conservés.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api(`/students/${profileStudent.id}/stop-continuing`, {
                  method: 'POST',
                  body: { confirm: true, reason: stopForm.reason, stopped_at: stopForm.stopped_at },
                });
                setMsg(`${profileStudent.full_name} : ne souhaite plus continuer.`);
                setStopOpen(false);
                await openProfile(profileStudent.id);
                await refreshAll();
              } catch (ex) {
                setErr(ex.message || 'Erreur');
              }
            }}
          >
            <div className="field">
              <label>Date</label>
              <input
                type="date"
                value={stopForm.stopped_at}
                onChange={(e) => setStopForm({ ...stopForm, stopped_at: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label>Motif *</label>
              <input
                value={stopForm.reason}
                onChange={(e) => setStopForm({ ...stopForm, reason: e.target.value })}
                required
              />
            </div>
            <button type="submit" className="btn">Confirmer</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
