import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import Modal, { Toast } from '../../components/shared/Modal';
import BackButton from '../../components/shared/BackButton';
import EnrollmentModal from '../../components/shared/EnrollmentModal';
import AdminStudentDetailModal from '../../components/admin/AdminStudentDetailModal';
import ImportStudentsModal from '../../components/import/ImportStudentsModal';
import {
  PAY_LABEL,
  badgeClassForPayment,
} from '../../components/shared/constants';
import { formatDateFr } from '../../utils/whatsapp';
import ReportActions from '../../components/shared/ReportActions';
import { buildCenterReportPath, buildClassReportPath } from '../../utils/reportPdf';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import LoadError from '../../components/shared/LoadError';
import DeleteStudentButton from '../../components/shared/DeleteStudentButton';
import { CYCLE_LABELS, isIndependentLevel, levelsGroupedForSelect } from '../../utils/cycles';
import { useAuth } from '../../auth/AuthContext';
import EditStudentModal from '../../components/shared/EditStudentModal';
import AddStudentWithEnrollmentModal from '../../components/shared/AddStudentWithEnrollmentModal';
import PaymentModal from '../../components/shared/PaymentModal';
import RegistrationFeeCheckbox from '../../components/shared/RegistrationFeeCheckbox';
import { detectFormulaFromSubscription } from '../../logic/formulas';
import StudentId from '../../components/ui/StudentId';
import ProgressRing from '../../components/ui/ProgressRing';
import { AlertTriangle } from 'lucide-react';

function monthTitle(ym) {
  const [y, m] = String(ym || '').split('-');
  if (!y || !m) return 'Mois';
  const name = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('fr-FR', { month: 'long' });
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export default function AdminStudentsPage() {
  const { user } = useAuth();
  const readOnly = user?.role === 'ASSOCIE';
  const [view, setView] = useState('overview');
  const [selectedCycle, setSelectedCycle] = useState(null);
  const [selectedLevelId, setSelectedLevelId] = useState(null);
  const [overview, setOverview] = useState(null);
  const [levelData, setLevelData] = useState(null);
  const [levels, setLevels] = useState([]);
  const [payFilter, setPayFilter] = useState('');
  const [combinedStudents, setCombinedStudents] = useState([]);
  const [combinedFormulaFilter, setCombinedFormulaFilter] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  const [detail, setDetail] = useState(null);
  const [detailContext, setDetailContext] = useState(null);
  const listScrollRef = useRef(null);
  const scrollCacheRef = useRef({});
  const [editOpen, setEditOpen] = useState(false);
  const [editRow, setEditRow] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [payTarget, setPayTarget] = useState(null);
  const [enrollStudent, setEnrollStudent] = useState(null);
  const [editEnrollment, setEditEnrollment] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [reportMonth, setReportMonth] = useState(new Date().toISOString().slice(0, 7));
  const [regFeesByStudent, setRegFeesByStudent] = useState({});

  const [addForm, setAddForm] = useState({
    full_name: '',
    student_phone: '',
    cycle: 'lycee',
    level_id: '',
    enrollment_date: new Date().toISOString().slice(0, 10),
  });

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    setErr(null);
    try {
      const [ov, lv] = await Promise.all([api('/students/overview'), api('/levels')]);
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

  const loadLevel = useCallback(async (levelId, month) => {
    const m = month || new Date().toISOString().slice(0, 7);
    const [data, feesRes] = await Promise.all([
      api(`/students/level/${levelId}?month=${encodeURIComponent(m)}`),
      api(`/registration-fees?month=${encodeURIComponent(m)}`).catch(() => ({ byStudent: {} })),
    ]);
    setLevelData(data);
    setRegFeesByStudent(feesRes.paidEverByStudent || feesRes.byStudent || {});
  }, []);

  useEffect(() => {
    loadOverview().catch((e) => setErr(e.message || 'Impossible de charger les élèves. Réessayer.'));
  }, [loadOverview]);

  const classChips = useMemo(
    () => (overview?.cycles || []).flatMap((cycle) => cycle.levels || []),
    [overview]
  );

  useEffect(() => {
    if (!readOnly || !overview || selectedLevelId) return;
    const first = classChips.find((level) => level.student_count > 0) || classChips[0];
    if (first) {
      setView('class');
      setSelectedLevelId(first.id);
    }
  }, [readOnly, overview, selectedLevelId, classChips]);

  usePaymentRefresh(() => {
    loadOverview().catch((e) => setErr(e.message || 'Impossible de recharger les élèves.'));
    if (selectedLevelId) loadLevel(selectedLevelId, reportMonth).catch(() => {});
  });

  useEffect(() => {
    if (view === 'class' && selectedLevelId) {
      loadLevel(selectedLevelId, reportMonth).catch((e) => setErr(e.message || 'Erreur'));
    }
  }, [view, selectedLevelId, loadLevel, reportMonth]);

  useEffect(() => {
    if (view === 'class' && levelData?.level?.cycle) {
      setSelectedCycle(levelData.level.cycle);
    }
  }, [view, levelData]);

  useEffect(() => {
    if (view !== 'class' || !selectedLevelId || !levelData) return;
    const saved = scrollCacheRef.current[selectedLevelId];
    if (saved == null) return;
    requestAnimationFrame(() => {
      if (listScrollRef.current) listScrollRef.current.scrollTop = saved;
    });
  }, [view, selectedLevelId, levelData]);

  useEffect(() => {
    if (!searchQ.trim()) {
      setSearchResults([]);
      return;
    }
    const t = setTimeout(() => {
      api('/students?q=' + encodeURIComponent(searchQ.trim()) + '&status=active')
        .then((d) => setSearchResults((d.students || []).slice(0, 8)))
        .catch(() => setSearchResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [searchQ]);

  const cycleData = useMemo(
    () => overview?.cycles?.find((c) => c.id === selectedCycle) || null,
    [overview, selectedCycle]
  );

  const loadCombinedPrimComm = useCallback(
    async (cycle, month) => {
      if (!cycle || cycle.id !== 'primaire_communication') return;
      const m = month || new Date().toISOString().slice(0, 7);
      const [results, feesRes] = await Promise.all([
        Promise.all(
          (cycle.levels || []).map((l) =>
            api(`/students/level/${l.id}?month=${encodeURIComponent(m)}`).catch(() => null)
          )
        ),
        api(`/registration-fees?month=${encodeURIComponent(m)}`).catch(() => ({ byStudent: {} })),
      ]);
      setRegFeesByStudent(feesRes.paidEverByStudent || feesRes.byStudent || {});
      const seen = new Set();
      const merged = [];
      for (const res of results) {
        if (!res?.students) continue;
        for (const s of res.students) {
          if (seen.has(s.id)) continue;
          seen.add(s.id);
          const names = Array.isArray(s.subject_names)
            ? s.subject_names
            : String(s.subject_names || '')
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean);
          const detected = detectFormulaFromSubscription(
            { notes: s.subscription_notes || '', level_name: res.level?.name || '' },
            names
          );
          merged.push({
            ...s,
            _levelName: res.level?.name || '',
            _subjectNamesText: names.join(', '),
            _formulaCode:
              detected?.code ||
              (/comm/i.test(res.level?.name || '') ? 'communication_seule' : 'primaire_seul'),
            _formulaLabel:
              detected?.displayLabel ||
              (/comm/i.test(res.level?.name || '') ? 'Communication seule' : 'Primaire seul'),
          });
        }
      }
      merged.sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''), 'fr'));
      setCombinedStudents(merged);
    },
    []
  );

  useEffect(() => {
    if (view !== 'cycle' || cycleData?.id !== 'primaire_communication') {
      setCombinedStudents([]);
      setCombinedFormulaFilter('');
      return;
    }
    loadCombinedPrimComm(cycleData, reportMonth).catch(() => {});
  }, [view, cycleData, reportMonth, loadCombinedPrimComm]);

  const filteredCombinedStudents = useMemo(() => {
    if (!combinedFormulaFilter) return combinedStudents;
    return combinedStudents.filter((s) => s._formulaCode === combinedFormulaFilter);
  }, [combinedStudents, combinedFormulaFilter]);

  const filteredStudents = useMemo(() => {
    const list = levelData?.students || [];
    if (!payFilter) return list;
    if (payFilter === 'paye') return list.filter((s) => s.subscription_payment_status === 'paye');
    if (payFilter === 'late') {
      return list.filter(
        (s) =>
          !s.active_subscription_id ||
          ['en_retard', 'non_paye', 'partiel'].includes(s.subscription_payment_status)
      );
    }
    return list;
  }, [levelData, payFilter]);

  function enterCycle(cycleId) {
    setView('cycle');
    setSelectedCycle(cycleId);
    setSelectedLevelId(null);
    setLevelData(null);
    setPayFilter('');
  }

  function goOverview() {
    setView('overview');
    setSelectedCycle(null);
    setSelectedLevelId(null);
    setLevelData(null);
    setPayFilter('');
    setDetail(null);
    setDetailContext(null);
  }

  function goCycle(cycleId) {
    enterCycle(cycleId);
  }

  function backFromClass() {
    const rawCycle = selectedCycle || levelData?.level?.cycle;
    const cycle = rawCycle === 'primaire' || rawCycle === 'independant' ? 'primaire_communication' : rawCycle;
    if (cycle) setSelectedCycle(cycle);
    setView('cycle');
  }

  function backFromCycle() {
    setView('overview');
  }

  function goClass(levelId) {
    if (selectedLevelId && selectedLevelId !== levelId && listScrollRef.current) {
      scrollCacheRef.current[selectedLevelId] = listScrollRef.current.scrollTop;
    }
    if (selectedLevelId !== levelId) setPayFilter('');
    setView('class');
    setSelectedLevelId(levelId);
  }

  function goBack() {
    if (detail) {
      setDetail(null);
      setDetailContext(null);
      return;
    }
    if (enrollStudent) {
      setEnrollStudent(null);
      return;
    }
    if (editOpen) {
      setEditOpen(false);
      setEditRow(null);
      return;
    }
    if (addOpen) {
      setAddOpen(false);
      return;
    }
    if (view === 'class') {
      backFromClass();
      return;
    }
    if (view === 'cycle') {
      backFromCycle();
    }
  }

  const showBackButton = Boolean(
    detail || enrollStudent || editOpen || addOpen || (!readOnly && (view === 'cycle' || view === 'class'))
  );

  const backAriaLabel = useMemo(() => {
    if (detail) {
      if (detailContext === 'class' && levelData?.level?.name) {
        return `Retour à ${levelData.level.name}`;
      }
      return 'Retour à la liste';
    }
    if (view === 'class' && selectedCycle) {
      return `Retour à ${CYCLE_LABELS[selectedCycle]}`;
    }
    if (view === 'cycle') return 'Retour à la vue globale';
    return 'Retour';
  }, [detail, detailContext, view, selectedCycle, levelData]);

  async function refreshAll() {
    await loadOverview();
    if (selectedLevelId) await loadLevel(selectedLevelId, reportMonth);
  }

  /** Ouverture directe d'une fiche depuis un lien externe (`?student=<id>`). */
  useEffect(() => {
    const requested = Number(new URLSearchParams(window.location.search).get('student'));
    if (!requested) return;
    openDetail(requested, 'search');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function openDetail(id, context = 'browse') {
    setDetailContext(context);
    setSearchOpen(false);
    try {
      const d = await api(`/students/${id}/detail-full`);
      setDetail(d);
      if (context === 'search' && d.student?.level_id && !selectedCycle) {
        const lev = levels.find((l) => l.id === d.student.level_id);
        if (lev?.cycle) setSelectedCycle(lev.cycle);
      }
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  async function openWhatsAppSubject(studentId, subjectId, mode = 'propose') {
    try {
      const d = await api(
        `/retargeting/student/${studentId}/whatsapp?subjects=${subjectId}&mode=${mode}`
      );
      if (d.waUrl) window.open(d.waUrl, '_blank');
      else setErr('Numéro de téléphone invalide.');
    } catch (e) {
      setErr(e.message || 'Erreur WhatsApp');
    }
  }

  function handleAddSubjectToEnrollment(subject) {
    const student = detail?.student;
    const subId = detail?.subjectAnalysis?.active_subscription_id;
    if (!student || !subId) return;
    setEditEnrollment({
      student: {
        id: student.id,
        full_name: student.full_name,
        level_id: student.level_id,
        level_name: student.level_name,
        enrollment_date: student.enrollment_date,
      },
      subscriptionId: subId,
      presetSubjectIds: [subject.id],
      confirmTitle: `Ajouter ${subject.name} à l'inscription`,
    });
  }

  async function submitAdd(e) {
    e.preventDefault();
    setErr(null);
    if (!addForm.full_name.trim() || !addForm.level_id) return setErr('Nom et cours ou niveau requis.');
    try {
      const level = levels.find((l) => l.id === Number(addForm.level_id));
      await api('/students', {
        method: 'POST',
        body: {
          full_name: addForm.full_name.trim(),
          student_phone: addForm.student_phone || null,
          level_id: Number(addForm.level_id),
          cycle: level?.cycle || addForm.cycle,
          enrollment_date: addForm.enrollment_date,
          status: 'active',
        },
      });
      setMsg('Élève ajouté.');
      setAddOpen(false);
      setAddForm({
        full_name: '',
        student_phone: '',
        cycle: selectedCycle || 'lycee',
        level_id: selectedLevelId ? String(selectedLevelId) : '',
        enrollment_date: new Date().toISOString().slice(0, 10),
      });
      await refreshAll();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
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
      if (detail?.student?.id === editRow.id) await openDetail(editRow.id);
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
          setDetail(null);
          setMsg(`${st.full_name} supprimé.`);
          await refreshAll();
        }}
        onError={(e) => setErr(e.message || 'Erreur')}
      />
    );
  }

  async function archiveStudent(s) {
    if (!window.confirm(`Archiver ${s.full_name} ?`)) return;
    try {
      await api(`/students/${s.id}`, { method: 'PATCH', body: { status: 'archive' } });
      setMsg(`${s.full_name} archivé.`);
      setDetail(null);
      await refreshAll();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  const breadcrumb = [];
  breadcrumb.push({ label: 'Élèves', action: goOverview });
  if (view === 'cycle' && selectedCycle) {
    breadcrumb.push({ label: CYCLE_LABELS[selectedCycle], action: () => goCycle(selectedCycle) });
  }
  if (view === 'class' && levelData?.level) {
    if (levelData.level.cycle) {
      breadcrumb.push({
        label: CYCLE_LABELS[levelData.level.cycle],
        action: backFromClass,
      });
    }
    breadcrumb.push({ label: levelData.level.name, action: null });
  }

  function renderLevelCard(level) {
    const watch = level.watch_count + level.late_count;
    return (
      <button
        key={level.id}
        type="button"
        className="hub-card"
        onClick={() => goClass(level.id)}
      >
        <h3>{level.name}</h3>
        <div className="hub-card-stat">
          <span className="hub-card-number">{level.student_count}</span>
          <span className="hub-card-label">élève{level.student_count !== 1 ? 's' : ''}</span>
        </div>
        {level.student_count > 0 && (
          <p className="hub-card-meta">
            {level.paid_count} à jour
            {watch > 0 ? ` · ${watch} à surveiller` : ''}
          </p>
        )}
        <span className="hub-card-action">Voir la classe →</span>
      </button>
    );
  }

  return (
    <div className="admin-students-hub">
      <div className="topbar">
        <div>
          <h2>Élèves</h2>
          <p className="muted page-subtitle">Vue des effectifs du centre par niveau et par classe</p>
        </div>
        <div className="topbar-actions">
          <ReportActions apiPath={buildCenterReportPath(reportMonth)} downloadLabel="PDF du centre" />
          {!readOnly && (
            <>
              <button type="button" className="btn secondary" onClick={() => setImportOpen(true)}>
                Importer des élèves
              </button>
              <button type="button" className="btn btn-lg" onClick={() => setAddOpen(true)}>
                Ajouter élève
              </button>
            </>
          )}
        </div>
      </div>

      <Toast type="success" message={msg} onClose={() => setMsg(null)} />
      {view !== 'overview' && <Toast type="error" message={err} onClose={() => setErr(null)} />}

      <div className="hub-search-wrap">
        <input
          type="search"
          className="hub-search"
          placeholder="Rechercher un élève…"
          value={searchQ}
          onChange={(e) => {
            setSearchQ(e.target.value);
            setSearchOpen(true);
          }}
          onFocus={() => setSearchOpen(true)}
          onBlur={() => setTimeout(() => setSearchOpen(false), 200)}
        />
        {searchOpen && searchQ.trim() && (
          <div className="hub-search-results">
            {searchResults.length === 0 && <div className="search-empty">Aucun élève trouvé</div>}
            {searchResults.map((s) => (
              <button key={s.id} type="button" className="search-item" onClick={() => openDetail(s.id, 'search')}>
                <strong>{s.full_name} <StudentId id={s.id} levelName={s.level_name} /></strong>
                <span>{s.level_name}{s.student_phone ? ` · ${s.student_phone}` : ''}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {showBackButton && (
        <div className="nav-back-row">
          <BackButton onClick={goBack} ariaLabel={backAriaLabel} />
        </div>
      )}

      {!readOnly && breadcrumb.length > 1 && (
        <nav className="breadcrumb" aria-label="Fil d'Ariane">
          {breadcrumb.map((crumb, i) => (
            <span key={crumb.label}>
              {i > 0 && <span className="breadcrumb-sep">›</span>}
              {crumb.action ? (
                <button type="button" className="breadcrumb-link" onClick={crumb.action}>
                  {crumb.label}
                </button>
              ) : (
                <span className="breadcrumb-current">{crumb.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}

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

      {view === 'overview' && overview && !err && !readOnly && (
        <>
          <div className="grid cols-4 kpi-row">
            <div className="card stat stat-hero">
              <div className="label">Élèves actifs dans le centre</div>
              <div className="value value-xl">{overview.total_active ?? 0}</div>
            </div>
            <div className="card stat">
              <div className="label">Classes actives</div>
              <div className="value">{overview.active_classes ?? 0}</div>
            </div>
            <div className="card stat stat-danger">
              <div className="label">Élèves en retard</div>
              <div className="value">{overview.overdue_count ?? 0}</div>
            </div>
            <div className="card stat">
              <div className="label">Nouveaux ce mois</div>
              <div className="value">{overview.enrolled_this_month ?? 0}</div>
            </div>
          </div>

          {Number(overview.total_active) === 0 && (
            <div className="card empty-state" style={{ marginBottom: 16 }}>
              Aucun élève enregistré
            </div>
          )}

          <div className="hub-cycle-grid">
            {(overview.cycles || []).map((cycle) => (
              <button
                key={cycle.id}
                type="button"
                className="hub-cycle-card"
                onClick={() => goCycle(cycle.id)}
              >
                <h3>{cycle.label}</h3>
                <div className="hub-card-number">{cycle.student_count}</div>
                <p className="hub-card-label">élève{cycle.student_count !== 1 ? 's' : ''}</p>
                <p className="hub-card-meta">
                  {cycle.id === 'primaire_communication'
                    ? 'Primaire · Communication'
                    : cycle.id === 'independant'
                    ? `${cycle.level_count} cours`
                    : `${cycle.level_count} niveau${cycle.level_count !== 1 ? 'x' : ''}`}
                </p>
              </button>
            ))}
          </div>
        </>
      )}

      {view === 'cycle' && cycleData && cycleData.id !== 'primaire_communication' && (
        <>
          <div className="hub-section-header">
            <h3>{cycleData.label}</h3>
            <p className="muted">{cycleData.student_count} élève{cycleData.student_count !== 1 ? 's' : ''}</p>
          </div>
          <div className="hub-class-grid">
            {cycleData.levels.map(renderLevelCard)}
          </div>
        </>
      )}

      {view === 'cycle' && cycleData && cycleData.id === 'primaire_communication' && (() => {
        const paidCount = combinedStudents.filter((s) => s.subscription_payment_status === 'paye').length;
        const watchCount = combinedStudents.length - paidCount;
        return (
          <>
            <div className="hub-section-header">
              <h3>Primaire &amp; Communication</h3>
              <div className="hub-class-summary">
                <span><strong>{combinedStudents.length || cycleData.student_count}</strong> élève{(combinedStudents.length || cycleData.student_count) !== 1 ? 's' : ''}</span>
                <span><strong>{paidCount}</strong> à jour</span>
                <span className="text-danger"><strong>{watchCount}</strong> à surveiller</span>
              </div>
              <div className="report-toolbar">
                <input
                  type="month"
                  value={reportMonth}
                  onChange={(e) => setReportMonth(e.target.value)}
                  aria-label="Mois du rapport"
                />
              </div>
              <p className="muted hub-class-meta">Matières : Prim, Communication</p>
            </div>

            {watchCount > 0 && (
              <div
                className="card"
                style={{
                  marginBottom: 12,
                  padding: '10px 14px',
                  borderColor: '#dc2626',
                  background: '#fef2f2',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <strong style={{ color: '#b91c1c' }}>
                  ⚠ {watchCount} élève{watchCount > 1 ? 's' : ''} n’{watchCount > 1 ? 'ont' : 'a'} pas encore payé ce mois-ci.
                </strong>
              </div>
            )}

            <div className="filters-bar card">
              <button
                type="button"
                className={`btn btn-sm ${combinedFormulaFilter === '' ? '' : 'secondary'}`}
                onClick={() => setCombinedFormulaFilter('')}
              >
                Tous ({combinedStudents.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${combinedFormulaFilter === 'primaire_seul' ? '' : 'secondary'}`}
                onClick={() => setCombinedFormulaFilter('primaire_seul')}
              >
                Primaire seul ({combinedStudents.filter((s) => s._formulaCode === 'primaire_seul').length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${combinedFormulaFilter === 'communication_seule' ? '' : 'secondary'}`}
                onClick={() => setCombinedFormulaFilter('communication_seule')}
              >
                Communication seule ({combinedStudents.filter((s) => s._formulaCode === 'communication_seule').length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${combinedFormulaFilter === 'pack_primaire_communication' ? '' : 'secondary'}`}
                onClick={() => setCombinedFormulaFilter('pack_primaire_communication')}
              >
                Primaire + Communication ({combinedStudents.filter((s) => s._formulaCode === 'pack_primaire_communication').length})
              </button>
            </div>

            <div className="card table-card">
              <table className="table">
                <thead>
                  <tr>
                    <th>Élève</th>
                    <th>Formule</th>
                    <th>Statut paiement</th>
                    <th>Prochaine échéance</th>
                    <th>Frais inscr.</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCombinedStudents.map((s) => (
                    <tr key={s.id}>
                      <td>{s.full_name} <StudentId id={s.id} levelName={s.level_name} /></td>
                      <td>
                        <span className={`badge ${s._formulaCode === 'pack_primaire_communication' ? 'ok' : 'neutral'}`}>
                          {s._formulaLabel}
                        </span>
                      </td>
                      <td>
                        {!s.active_subscription_id ? (
                          <span className="badge warning">Non inscrit</span>
                        ) : (
                          <span className={`badge ${badgeClassForPayment(s.subscription_payment_status)}`}>
                            {PAY_LABEL[s.subscription_payment_status] || s.subscription_payment_status}
                          </span>
                        )}
                      </td>
                      <td>{s.subscription_due ? formatDateFr(s.subscription_due) : '—'}</td>
                      <td>
                        <RegistrationFeeCheckbox
                          studentId={s.id}
                          studentName={s.full_name}
                          month={reportMonth}
                          checked={Boolean(
                            regFeesByStudent[Number(s.id)] &&
                              String(regFeesByStudent[Number(s.id)].month).slice(0, 7) === String(reportMonth).slice(0, 7)
                          )}
                          paidRecord={regFeesByStudent[Number(s.id)] || null}
                          readOnly={readOnly}
                          compact
                          onChanged={() => loadCombinedPrimComm(cycleData, reportMonth)}
                          onError={(m) => setErr(m)}
                        />
                      </td>
                      <td>
                        <div className="action-group student-row-actions">
                          {!readOnly && s.active_subscription_id && s.subscription_payment_status !== 'paye' && (
                            <button
                              type="button"
                              className="btn"
                              onClick={() =>
                                setPayTarget({
                                  subscriptionId: s.active_subscription_id,
                                  studentId: s.id,
                                  studentName: s.full_name,
                                  levelName: s._levelName || 'Primaire et Communication',
                                  studentPhone: s.student_phone || s.parent_phone || '',
                                  monthlyPrice: s.subscription_total_price ?? s.monthly_price ?? '',
                                  expectedAmount: s.subscription_remaining_amount ?? s.subscription_total_price ?? '',
                                })
                              }
                            >
                              Encaisser
                            </button>
                          )}
                          <button type="button" className="btn secondary allow-readonly" onClick={() => openDetail(s.id)}>
                            Voir
                          </button>
                          {!readOnly && (
                            <button
                              type="button"
                              className="btn secondary"
                              onClick={() => {
                                setEditRow({ ...s, level_id: s.level_id });
                                setEditOpen(true);
                              }}
                            >
                              Modifier l’élève
                            </button>
                          )}
                          {!readOnly && (
                            <DeleteStudentButton
                              student={s}
                              className="btn danger-outline"
                              onDeleted={async () => {
                                setMsg(`${s.full_name} supprimé.`);
                                await loadOverview().catch(() => {});
                                await loadCombinedPrimComm(cycleData, reportMonth).catch(() => {});
                              }}
                              onError={(e) => setErr(e.message || 'Erreur')}
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredCombinedStudents.length === 0 && (
                    <tr>
                      <td colSpan={6} className="muted">Aucun élève pour ce filtre.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        );
      })()}

      {readOnly && overview && (
        <div className="filters-bar card" style={{ marginBottom: 12 }}>
          {classChips.map((level) => (
            <button
              key={level.id}
              type="button"
              className={`btn btn-sm allow-readonly ${Number(selectedLevelId) === Number(level.id) ? '' : 'secondary'}`}
              onClick={() => goClass(level.id)}
            >
              {level.name} {level.student_count}
            </button>
          ))}
        </div>
      )}

      {view === 'class' && levelData && (
        <>
          {(() => {
            const total = levelData.summary?.total ?? 0;
            const paid = levelData.summary?.paid ?? 0;
            const watch = (levelData.summary?.late ?? 0) + (levelData.summary?.watch ?? 0);
            const pct = total > 0 ? (paid / total) * 100 : 0;
            return (
              <>
                <div className="card class-hero">
                  <div className="class-hero-main">
                    <span className="class-hero-kicker">Classe</span>
                    <h2>{levelData.level.name}</h2>
                    <div className="prof-card-chips">
                      <span className="chip-stat">
                        {total} élève{total !== 1 ? 's' : ''}
                      </span>
                      <span className="chip-stat ok">{paid} à jour</span>
                      {watch > 0 && (
                        <button type="button" className="chip-stat bad allow-readonly" onClick={() => setPayFilter('late')}>
                          {watch} à surveiller
                        </button>
                      )}
                      {(levelData.summary?.no_subscription ?? 0) > 0 && (
                        <span className="chip-stat">{levelData.summary.no_subscription} sans inscription</span>
                      )}
                    </div>
                    {(levelData.subjects?.length > 0 || levelData.teachers_count > 0) && (
                      <p className="muted hub-class-meta">
                        {levelData.subjects?.length > 0 && `Matières : ${levelData.subjects.join(', ')}`}
                        {levelData.teachers_count > 0 &&
                          ` · ${levelData.teachers_count} professeur${levelData.teachers_count !== 1 ? 's' : ''}`}
                      </p>
                    )}
                  </div>
                  <div className="class-hero-side">
                    <ProgressRing pct={pct} size={78} stroke={8} color={pct >= 80 ? '#15803d' : pct >= 50 ? '#d97706' : '#dc2626'} label="Élèves à jour" />
                    <div className="report-toolbar">
                      <input type="month" value={reportMonth} onChange={(e) => setReportMonth(e.target.value)} aria-label="Mois du rapport" />
                      <ReportActions apiPath={buildClassReportPath(selectedLevelId, reportMonth, 'month')} downloadLabel="PDF de la classe" />
                    </div>
                  </div>
                </div>

                {watch > 0 && payFilter !== 'late' && (
                  <div className="alert-strip">
                    <AlertTriangle size={18} />
                    <strong>
                      {watch} élève{watch > 1 ? 's' : ''} n’{watch > 1 ? 'ont' : 'a'} pas encore payé.
                    </strong>
                    <button type="button" className="btn btn-sm secondary allow-readonly" onClick={() => setPayFilter('late')}>
                      Voir les non payés
                    </button>
                  </div>
                )}

                <div className="tab-bar">
                  <button type="button" className={`tab-btn allow-readonly ${!payFilter ? 'active' : ''}`} onClick={() => setPayFilter('')}>
                    Tous ({total})
                  </button>
                  <button type="button" className={`tab-btn allow-readonly ${payFilter === 'paye' ? 'active' : ''}`} onClick={() => setPayFilter('paye')}>
                    Payés ({paid})
                  </button>
                  <button type="button" className={`tab-btn allow-readonly ${payFilter === 'late' ? 'active' : ''}`} onClick={() => setPayFilter('late')}>
                    En retard ({watch})
                  </button>
                </div>
              </>
            );
          })()}

          <div className="card table-card" ref={listScrollRef} style={{ maxHeight: '60vh', overflow: 'auto' }}>
            <table className="table table-simple">
              <thead>
                <tr>
                  <th>Élève</th>
                  {readOnly && <th>{monthTitle(reportMonth)}</th>}
                  {!readOnly && <th>Matières</th>}
                  {!readOnly && <th>Statut paiement</th>}
                  {readOnly && <th>Tél. élève</th>}
                  {readOnly &&                   <th>Tél. parent</th>}
                  {!readOnly && <th>Prochaine échéance</th>}
                  <th>Frais inscr.</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.length === 0 && (
                  <tr><td colSpan={6} className="empty-state">Aucun élève dans cette classe.</td></tr>
                )}
                {filteredStudents.map((s) => (
                  <tr key={s.id}>
                    <td>{s.full_name} <StudentId id={s.id} levelName={levelData?.level?.name} /></td>
                    {readOnly && (
                      <td>
                        {!s.active_subscription_id ? (
                          <span className="badge warning">Non inscrit</span>
                        ) : (
                          <span className={`badge ${badgeClassForPayment(s.subscription_payment_status)}`}>
                            {PAY_LABEL[s.subscription_payment_status] || s.subscription_payment_status}
                          </span>
                        )}
                      </td>
                    )}
                    {!readOnly && (
                      <td>{s.subject_names || (s.active_subscription_id ? '—' : 'Pas encore inscrit')}</td>
                    )}
                    {!readOnly && (
                      <td>
                        {!s.active_subscription_id ? (
                          <span className="badge warning">Non inscrit</span>
                        ) : (
                          <span className={`badge ${badgeClassForPayment(s.subscription_payment_status)}`}>
                            {PAY_LABEL[s.subscription_payment_status] || s.subscription_payment_status}
                          </span>
                        )}
                      </td>
                    )}
                    {readOnly && <td>{s.student_phone || '—'}</td>}
                    {readOnly && <td>{s.parent_phone || '—'}</td>}
                    {!readOnly && <td>{s.subscription_due ? formatDateFr(s.subscription_due) : '—'}</td>}
                    <td>
                      <RegistrationFeeCheckbox
                        studentId={s.id}
                        studentName={s.full_name}
                        month={reportMonth}
                        checked={Boolean(regFeesByStudent[Number(s.id)] && String(regFeesByStudent[Number(s.id)].month).slice(0, 7) === String(reportMonth).slice(0, 7))}
                        paidRecord={regFeesByStudent[Number(s.id)] || null}
                        readOnly={readOnly}
                        compact
                        onChanged={() => loadLevel(selectedLevelId, reportMonth)}
                        onError={(m) => setErr(m)}
                      />
                    </td>
                    <td>
                      <div className="action-group student-row-actions">
                        {!readOnly && s.active_subscription_id && s.subscription_payment_status !== 'paye' && (
                          <button
                            type="button"
                            className="btn"
                            onClick={() =>
                              setPayTarget({
                                subscriptionId: s.active_subscription_id,
                                studentId: s.id,
                                studentName: s.full_name,
                                levelName: levelData?.level?.name || '',
                                studentPhone: s.student_phone || s.parent_phone || '',
                                monthlyPrice: s.subscription_total_price ?? s.monthly_price ?? '',
                                expectedAmount: s.subscription_remaining_amount ?? s.subscription_total_price ?? '',
                              })
                            }
                          >
                            Encaisser
                          </button>
                        )}
                        <button type="button" className="btn secondary allow-readonly" onClick={() => openDetail(s.id, 'class')}>
                          Voir
                        </button>
                        {!readOnly && (
                          <button
                            type="button"
                            className="btn secondary"
                            onClick={() => {
                              setEditRow({ ...s, level_id: s.level_id });
                              setEditOpen(true);
                            }}
                          >
                            Modifier
                          </button>
                        )}
                        {!readOnly && deleteStudentButton(s)}
                        {!readOnly && !s.active_subscription_id && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setEnrollStudent({
                                id: s.id,
                                full_name: s.full_name,
                                level_id: s.level_id,
                                level_name: s.level_name,
                                enrollment_date: s.enrollment_date,
                              })
                            }
                          >
                            Créer inscription
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <PaymentModal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        subscriptionId={payTarget?.subscriptionId}
        studentId={payTarget?.studentId}
        studentName={payTarget?.studentName}
        levelName={payTarget?.levelName}
        studentPhone={payTarget?.studentPhone}
        monthlyPrice={payTarget?.monthlyPrice}
        expectedAmount={payTarget?.expectedAmount}
        onSuccess={() => {
          loadOverview().catch(() => {});
          if (view === 'class' && selectedLevelId) {
            loadLevel(selectedLevelId, reportMonth).catch(() => {});
          } else if (view === 'cycle' && cycleData?.id === 'primaire_communication') {
            loadCombinedPrimComm(cycleData, reportMonth).catch(() => {});
          }
        }}
      />

      <AddStudentWithEnrollmentModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        levels={levels}
        onViewStudent={(id) => {
          setAddOpen(false);
          openDetail(id);
        }}
        onRefresh={() => {
          loadOverview().catch(() => {});
          if (view === 'class' && selectedLevelId) {
            loadLevel(selectedLevelId, reportMonth).catch(() => {});
          } else if (view === 'cycle' && cycleData?.id === 'primaire_communication') {
            loadCombinedPrimComm(cycleData, reportMonth).catch(() => {});
          }
        }}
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
          currentMonth={reportMonth}
          onSuccess={async (message) => {
            setMsg(message || 'Élève modifié.');
            await refreshAll();
            if (detail?.student?.id === editRow.id) await openDetail(editRow.id, detailContext);
          }}
        />
      )}

      {detail && (
        <AdminStudentDetailModal
          detail={detail}
          onClose={() => {
            setDetail(null);
            setDetailContext(null);
          }}
          onBack={goBack}
          showBack
          onEdit={
            readOnly
              ? undefined
              : (s) => {
                  setEditRow({ ...s, level_id: s.level_id });
                  setEditOpen(true);
                }
          }
          onArchive={readOnly ? undefined : archiveStudent}
          onDelete={readOnly || !detail?.student ? null : deleteStudentButton(detail.student)}
          onWhatsAppSubject={readOnly ? undefined : openWhatsAppSubject}
          onAddSubjectToEnrollment={readOnly ? undefined : handleAddSubjectToEnrollment}
          onRefreshDetail={() => detail?.student?.id && openDetail(detail.student.id, detailContext)}
          onCreateEnrollment={
            readOnly
              ? undefined
              : (s) => {
                  setEnrollStudent({
                    id: s.id,
                    full_name: s.full_name,
                    level_id: s.level_id,
                    level_name: s.level_name,
                    enrollment_date: s.enrollment_date,
                  });
                }
          }
        />
      )}

      <EnrollmentModal
        open={!!enrollStudent}
        onClose={() => setEnrollStudent(null)}
        student={enrollStudent}
        onSuccess={async () => {
          setMsg('Inscription créée.');
          if (enrollStudent?.id) await openDetail(enrollStudent.id);
          await refreshAll();
        }}
      />

      <EnrollmentModal
        open={!!editEnrollment}
        onClose={() => setEditEnrollment(null)}
        student={editEnrollment?.student}
        editSubscriptionId={editEnrollment?.subscriptionId}
        presetSubjectIds={editEnrollment?.presetSubjectIds || []}
        confirmTitle={editEnrollment?.confirmTitle}
        onSuccess={async () => {
          setMsg('Inscription mise à jour.');
          if (editEnrollment?.student?.id) await openDetail(editEnrollment.student.id, detailContext);
          await refreshAll();
          setEditEnrollment(null);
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
    </div>
  );
}
