import React, { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { api } from '../../api/client';
import { useDataRefresh } from '../../context/DataRefreshContext';
import { formatMoney } from '../../utils/format';
import { levelsGroupedForSelect } from '../../utils/cycles';
import {
  computeLevelChangeImpact,
  computeSubjectAdditionSummary,
  formatMonthNameFr,
  nextMonthOf,
} from '../../logic/studentEdit';
import {
  computeFormulaDue,
  detectFormulaFromSubscription,
  priceForSubjectIds,
  resolveFormulaSubjectIds,
} from '../../logic/formulas';
import StudentId from '../../components/ui/StudentId';
import TeacherRatesBox from './TeacherRatesBox';
import LevelPicker from '../../components/ui/LevelPicker';

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function monthsLabel(list) {
  return (list || []).map((m) => formatMonthNameFr(m)).join(' + ') || '—';
}

function makeIdempotencyKey(subId, subjectId, month) {
  return `addsubj-${subId}-${subjectId}-${month}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Modale « Modifier l’élève » :
 * 1. Infos & Niveau / Filière (avec vérification de compatibilité et confirmation avant enregistrement)
 * 2. Ajouter une matière (« Ce mois-ci » avec encaissement immédiat atomique OU « Le mois prochain »)
 * 3. Formules Primaire / Communication / Français
 */
export default function EditStudentModal({
  open,
  onClose,
  student,
  levels = [],
  currentMonth,
  onSuccess,
  initialTab = 'level',
}) {
  const { notifyPaymentRecorded } = useDataRefresh();
  const month = String(currentMonth || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const nextMonth = useMemo(() => nextMonthOf(month), [month]);

  const [tab, setTab] = useState('level'); // 'level' | 'add_subject' | 'formula'
  const [detail, setDetail] = useState(null);
  const [allSubjects, setAllSubjects] = useState([]);
  const [formulaCatalog, setFormulaCatalog] = useState([]);
  const [formulaSettings, setFormulaSettings] = useState({});
  const [newLevelSubjects, setNewLevelSubjects] = useState([]);
  const [scheduledChanges, setScheduledChanges] = useState([]);

  // Tab 1 : Infos + Niveau
  const [fullName, setFullName] = useState('');
  const [studentPhone, setStudentPhone] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [selectedLevelId, setSelectedLevelId] = useState('');
  const [selectedSubjectIds, setSelectedSubjectIds] = useState([]);
  const [editedTotalPrice, setEditedTotalPrice] = useState('');
  const [confirmImpact, setConfirmImpact] = useState(false);

  // Tab 2 : Ajouter une matière
  const [addSubjectId, setAddSubjectId] = useState('');
  const [removeSubjectId, setRemoveSubjectId] = useState('');
  const [effectiveMode, setEffectiveMode] = useState('this_month'); // 'this_month' | 'next_month'
  const [addNewTotal, setAddNewTotal] = useState('');
  const [formulaPrice, setFormulaPrice] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('especes');
  const idempotencyKeyRef = useRef(null);

  // Tab 3 : Formule
  const [selectedFormula, setSelectedFormula] = useState('');

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [okMsg, setOkMsg] = useState(null);

  const activeSub = useMemo(
    () => (detail?.subscriptions || []).find((s) => s.status === 'active') || null,
    [detail]
  );

  const currentSubjectIds = useMemo(
    () => (activeSub?.subject_lines || []).map((l) => Number(l.subject_id)),
    [activeSub]
  );

  const currentSubjectNames = useMemo(
    () => (activeSub?.subject_lines || []).map((l) => l.subject_name).filter(Boolean),
    [activeSub]
  );

  useEffect(() => {
    if (!open || !student?.id) return;
    setErr(null);
    setOkMsg(null);
    setTab(initialTab || 'level');
    setAddSubjectId('');
    setRemoveSubjectId('');
    setEffectiveMode('this_month');
    setConfirmImpact(false);
    idempotencyKeyRef.current = null;

    Promise.all([
      api(`/students/${student.id}/detail-full`),
      api('/subjects'),
      api('/settings/formulas'),
    ])
      .then(([det, subjRes, formRes]) => {
        setDetail(det);
        setAllSubjects(subjRes.subjects || []);
        setFormulaCatalog(formRes.formulas || []);
        setFormulaSettings(formRes.raw || {});

        const s = det.student || student;
        setFullName(s.full_name || '');
        setStudentPhone(s.student_phone || '');
        setParentPhone(s.parent_phone || '');
        setSelectedLevelId(String(s.level_id || ''));

        const sub = (det.subscriptions || []).find((x) => x.status === 'active');
        if (sub) {
          setSelectedSubjectIds((sub.subject_lines || []).map((l) => Number(l.subject_id)));
          setEditedTotalPrice(String(sub.total_price ?? ''));
          setAddNewTotal('');
          const detected = detectFormulaFromSubscription(
            sub,
            (sub.subject_lines || []).map((l) => l.subject_name)
          );
          setSelectedFormula(detected?.code || '');
          api(`/subscriptions/${sub.id}/scheduled-changes`)
            .then((sc) => setScheduledChanges(sc.items || []))
            .catch(() => setScheduledChanges([]));
        }
      })
      .catch((e) => setErr(e.message || 'Impossible de charger la fiche élève.'));
  }, [open, student, initialTab]);

  useEffect(() => {
    if (!open || !selectedLevelId) {
      setNewLevelSubjects([]);
      return;
    }
    api(`/subjects/by-level/${selectedLevelId}`)
      .then((r) => setNewLevelSubjects(r.subjects || []))
      .catch(() => setNewLevelSubjects([]));
  }, [open, selectedLevelId]);

  const levelChanged = Boolean(
    detail?.student && Number(selectedLevelId) && Number(selectedLevelId) !== Number(detail.student.level_id)
  );

  const impact = useMemo(() => {
    if (!levelChanged || !activeSub) return null;
    return computeLevelChangeImpact({
      currentSubjectIds,
      newLevelSubjects,
      currentPrice: activeSub.total_price,
      suggestedNewPrice: editedTotalPrice !== '' ? Number(editedTotalPrice) : activeSub.total_price,
    });
  }, [levelChanged, activeSub, currentSubjectIds, newLevelSubjects, editedTotalPrice]);

  // Matières disponibles à ajouter (pas encore dans l'inscription active)
  const addableSubjects = useMemo(() => {
    const existing = new Set(currentSubjectIds);
    const formulaIds = new Set([
      ...resolveFormulaSubjectIds('primaire_seul', allSubjects),
      ...resolveFormulaSubjectIds('communication_seule', allSubjects),
    ]);
    const pool = [...(newLevelSubjects.length ? newLevelSubjects : allSubjects)];
    for (const subject of allSubjects) {
      if (formulaIds.has(Number(subject.id)) && !pool.some((row) => Number(row.id) === Number(subject.id))) {
        pool.push(subject);
      }
    }
    return pool.filter((s) => !existing.has(Number(s.id)));
  }, [currentSubjectIds, newLevelSubjects, allSubjects]);

  const pendingSubjectIds = useMemo(() => {
    if (removeSubjectId) return currentSubjectIds.filter((id) => id !== Number(removeSubjectId));
    if (addSubjectId) return [...new Set([...currentSubjectIds, Number(addSubjectId)])];
    return currentSubjectIds;
  }, [currentSubjectIds, removeSubjectId, addSubjectId]);

  const pendingPrice = useMemo(
    () => priceForSubjectIds(pendingSubjectIds, allSubjects, formulaSettings),
    [pendingSubjectIds, allSubjects, formulaSettings]
  );

  const addSummary = useMemo(() => {
    if (!activeSub || (!addSubjectId && !removeSubjectId)) return null;
    const nextPrice = pendingPrice.configured ? pendingPrice.price : Number(addNewTotal);
    if (!(nextPrice > 0)) return null;
    return computeSubjectAdditionSummary({
      currentMonth: month,
      effectiveMode,
      currentTotal: activeSub.total_price,
      alreadyPaidForCourses: activeSub.paid_amount,
      newTotal: nextPrice,
      today: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`,
      startDate: activeSub.start_date,
      currentMonthExpected: activeSub.month_expected?.[month] ?? null,
    });
  }, [activeSub, month, effectiveMode, addNewTotal, addSubjectId, removeSubjectId, pendingPrice]);

  useEffect(() => {
    if (!addSubjectId && !removeSubjectId) return;
    if (pendingPrice.configured) setAddNewTotal(String(pendingPrice.price));
    else setAddNewTotal('');
  }, [addSubjectId, removeSubjectId, pendingPrice.configured, pendingPrice.price]);

  const formulaDue = useMemo(() => {
    if (!selectedFormula) return null;
    return computeFormulaDue(selectedFormula, formulaSettings);
  }, [selectedFormula, formulaSettings]);

  if (!open || !student) return null;

  function toggleSubject(id) {
    const numId = Number(id);
    setSelectedSubjectIds((prev) =>
      prev.includes(numId) ? prev.filter((x) => x !== numId) : [...prev, numId]
    );
  }

  async function saveLevelAndInfo(e) {
    e.preventDefault();
    setErr(null);
    setOkMsg(null);
    if (!fullName.trim()) return setErr('Le nom complet est requis.');
    if (!selectedLevelId) return setErr('Choisissez un niveau.');

    if (impact?.requiresConfirmation && !confirmImpact) {
      setConfirmImpact(true);
      return;
    }

    const allowedIds = new Set(newLevelSubjects.map((s) => Number(s.id)));
    const finalSubjects = selectedSubjectIds.filter((id) => !newLevelSubjects.length || allowedIds.has(id));
    if (activeSub && newLevelSubjects.length && !finalSubjects.length) {
      return setErr('Sélectionnez au moins une matière compatible avec le nouveau niveau.');
    }

    setBusy(true);
    try {
      await api(`/students/${student.id}/change-level`, {
        method: 'POST',
        body: {
          full_name: fullName.trim(),
          student_phone: studentPhone.trim() || null,
          parent_phone: parentPhone.trim() || null,
          level_id: Number(selectedLevelId),
          subscription_id: activeSub?.id || null,
          subject_ids: activeSub ? finalSubjects : undefined,
          total_price: activeSub && editedTotalPrice !== '' ? Number(editedTotalPrice) : undefined,
        },
      });
      notifyPaymentRecorded();
      await onSuccess?.('Fiche élève mise à jour.');
      onClose();
    } catch (ex) {
      setErr(ex.message || 'Impossible d’enregistrer les modifications.');
    } finally {
      setBusy(false);
    }
  }

  async function submitAddSubject(collectNow) {
    if (!activeSub) return setErr('Cet élève n’a pas encore d’inscription active.');
    if (!addSubjectId && !removeSubjectId) return setErr('Choisissez la matière à ajouter ou à retirer.');
    if (!pendingSubjectIds.length) return setErr('Gardez au moins une matière.');
    const nextPrice = pendingPrice.configured ? pendingPrice.price : Number(addNewTotal);
    if (!(nextPrice > 0)) return setErr(pendingPrice.warning || 'Indiquez le prix mensuel de la matière restante.');
    if (busy) return;

    setErr(null);
    setOkMsg(null);
    setBusy(true);

    if (collectNow && !idempotencyKeyRef.current) {
      idempotencyKeyRef.current = makeIdempotencyKey(activeSub.id, addSubjectId || removeSubjectId, month);
    }

    const schedule = addSummary?.effectiveMode === 'next_month';
    try {
      const res = await api(`/subscriptions/${activeSub.id}/set-subjects`, {
        method: 'POST',
        body: {
          subject_ids: pendingSubjectIds,
          new_total_price: nextPrice,
          effective_mode: schedule ? 'next_month' : effectiveMode,
          collect_now: Boolean(collectNow) && !schedule,
          payment_method: paymentMethod,
          idempotency_key: collectNow ? idempotencyKeyRef.current : null,
        },
      });
      notifyPaymentRecorded();
      const message =
        res?.mode === 'next_month' || schedule
          ? `Changement planifié pour ${formatMonthNameFr(res?.effective_month || nextMonth)}. Mois courant, paiements et reçus intacts.`
          : collectNow
          ? `Matières mises à jour et ${formatMoney(addSummary?.collectNowAmount)} encaissé${res?.receipt_number ? ` (reçu ${res.receipt_number})` : ''}.`
          : 'Matières mises à jour. Les paiements et reçus existants sont conservés.';
      await onSuccess?.(message);
      onClose();
    } catch (ex) {
      setErr(ex.message || 'Impossible de modifier les matières.');
    } finally {
      setBusy(false);
    }
  }

  async function saveFormula(e) {
    e.preventDefault();
    if (!activeSub) return setErr('Créez d’abord une inscription active pour cet élève.');
    if (!selectedFormula) return setErr('Choisissez une formule.');

    const subjIds = resolveFormulaSubjectIds(selectedFormula, allSubjects);
    if (!subjIds.length) return setErr('Impossible de trouver les matières de cette formule.');

    const due = computeFormulaDue(selectedFormula, formulaSettings);
    const price = due.configured ? due.dueAmount : Number(formulaPrice);
    if (!(price > 0)) return setErr(due.warning || 'Indiquez le prix mensuel de cette matière.');
    setBusy(true);
    setErr(null);
    try {
      const res = await api(`/subscriptions/${activeSub.id}/set-subjects`, {
        method: 'POST',
        body: {
          subject_ids: subjIds,
          new_total_price: price,
          effective_mode: effectiveMode,
          collect_now: false,
        },
      });
      notifyPaymentRecorded();
      await onSuccess?.(
        res?.mode === 'next_month'
          ? `Formule « ${due.label} » planifiée pour ${formatMonthNameFr(res.effective_month)}. Mois courant intact.`
          : `Formule « ${due.label} » appliquée (${formatMoney(price)}). Paiements et reçus conservés.`
      );
      onClose();
    } catch (ex) {
      setErr(ex.message || 'Impossible de modifier la formule.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal wide title={<>Modifier l’élève · {student.full_name} <StudentId id={student.id} levelName={student.level_name} /></>} onClose={onClose}>
      <div className="tab-bar" style={{ marginBottom: 14 }}>
        <button
          type="button"
          className={`tab-btn allow-readonly ${tab === 'level' ? 'active' : ''}`}
          onClick={() => setTab('level')}
        >
          Infos & Niveau / Filière
        </button>
        <button
          type="button"
          className={`tab-btn allow-readonly ${tab === 'add_subject' ? 'active' : ''}`}
          onClick={() => setTab('add_subject')}
        >
          Matières
        </button>
        <button
          type="button"
          className={`tab-btn allow-readonly ${tab === 'formula' ? 'active' : ''}`}
          onClick={() => setTab('formula')}
        >
          Formule (Primaire / Comm.)
        </button>
      </div>

      {err && <div className="toast-error" style={{ marginBottom: 12 }}>{err}</div>}
      {okMsg && <div className="toast-success" style={{ marginBottom: 12 }}>{okMsg}</div>}

      {tab === 'level' && detail?.student?.photo_path && <StudentPhotoRow path={detail.student.photo_path} name={detail.student.full_name} />}

      {tab === 'level' && (
        <form onSubmit={saveLevelAndInfo}>
          <div className="grid cols-2">
            <div className="field">
              <label>Nom complet *</label>
              <input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            </div>
            <div className="field">
              <label>Niveau / Filière *</label>
              <LevelPicker
                levels={levels}
                value={selectedLevelId}
                onChange={(v) => {
                  setSelectedLevelId(v);
                  setConfirmImpact(false);
                }}
                required
                ariaLabel="Niveau / Filière"
              />
            </div>
            <div className="field">
              <label>Tél. élève</label>
              <input value={studentPhone} onChange={(e) => setStudentPhone(e.target.value)} />
            </div>
            <div className="field">
              <label>Tél. parent</label>
              <input value={parentPhone} onChange={(e) => setParentPhone(e.target.value)} />
            </div>
          </div>

          {activeSub && (
            <>
              <div className="field">
                <label>Matières disponibles pour ce niveau</label>
                <div className="subject-chips">
                  {newLevelSubjects.map((s) => (
                    <label
                      key={s.id}
                      className={`chip ${selectedSubjectIds.includes(Number(s.id)) ? 'active' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedSubjectIds.includes(Number(s.id))}
                        onChange={() => {
                          toggleSubject(s.id);
                          setConfirmImpact(false);
                        }}
                      />
                      {s.name}
                    </label>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Tarif mensuel (DH)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={editedTotalPrice}
                  onChange={(e) => {
                    setEditedTotalPrice(e.target.value);
                    setConfirmImpact(false);
                  }}
                />
                <small className="muted">
                  Les paiements, reçus et l’historique des mois précédents sont conservés intacts.
                </small>
              </div>
            </>
          )}

          {impact?.requiresConfirmation && (
            <div className="card" style={{ borderColor: 'var(--warning, #d97706)', marginBottom: 12, padding: 12 }}>
              <strong>Impact du changement de niveau :</strong>
              <ul style={{ margin: '6px 0 0 18px' }}>
                {impact.hasIncompatibility && (
                  <li>
                    {impact.incompatibleIds.length} matière(s) précédente(s) ne font pas partie du nouveau niveau et
                    seront retirées de l’inscription active.
                  </li>
                )}
                {impact.priceChanged && (
                  <li>
                    Tarif mensuel : {formatMoney(impact.currentPrice)} → <strong>{formatMoney(impact.newPrice)}</strong>{' '}
                    ({impact.priceDelta > 0 ? '+' : ''}
                    {formatMoney(impact.priceDelta)}).
                  </li>
                )}
                <li>Les paiements et reçus existants sont conservés.</li>
              </ul>
            </div>
          )}

          <div className="action-group" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="button" className="btn secondary" onClick={onClose}>
              Annuler
            </button>
            <button type="submit" className="btn" disabled={busy}>
              {busy
                ? 'Enregistrement…'
                : impact?.requiresConfirmation && !confirmImpact
                ? 'Vérifier l’impact'
                : 'Confirmer et enregistrer'}
            </button>
          </div>
        </form>
      )}

      {tab === 'add_subject' && (
        <div>
          {!activeSub ? (
            <p className="muted">Cet élève n’a pas encore d’inscription active.</p>
          ) : (
            <>
              <p className="muted" style={{ marginTop: 0 }}>
                Matières actuelles : <strong>{currentSubjectNames.join(', ') || '—'}</strong> · Tarif mensuel actuel :{' '}
                <strong>{formatMoney(activeSub.total_price)}</strong>
              </p>

              <div className="field">
                <label>Prend effet</label>
                <div className="action-group">
                  <button
                    type="button"
                    className={`btn btn-sm ${effectiveMode === 'this_month' ? '' : 'secondary'}`}
                    onClick={() => setEffectiveMode('this_month')}
                  >
                    Ce mois-ci ({formatMonthNameFr(month)})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${effectiveMode === 'next_month' ? '' : 'secondary'}`}
                    onClick={() => setEffectiveMode('next_month')}
                  >
                    Le mois prochain ({formatMonthNameFr(nextMonth)})
                  </button>
                </div>
              </div>

              <div className="field">
                <label>Matières actuelles</label>
                <div className="action-group">
                  {(activeSub.subject_lines || []).map((line) => (
                    <button
                      key={line.subject_id}
                      type="button"
                      className={`btn btn-sm ${Number(removeSubjectId) === Number(line.subject_id) ? '' : 'secondary'}`}
                      disabled={currentSubjectIds.length <= 1}
                      onClick={() => {
                        setRemoveSubjectId(String(line.subject_id));
                        setAddSubjectId('');
                      }}
                    >
                      Retirer {line.subject_name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid cols-2">
                <div className="field">
                  <label>Matière à ajouter</label>
                  <select
                    value={addSubjectId}
                    onChange={(e) => {
                      setAddSubjectId(e.target.value);
                      setRemoveSubjectId('');
                    }}
                  >
                    <option value="">— Choisir une matière —</option>
                    {addableSubjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Nouveau montant mensuel total (DH)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    placeholder="Vide = tarif des packs"
                    value={addNewTotal}
                    readOnly={pendingPrice.configured}
                    onChange={(e) => setAddNewTotal(e.target.value)}
                  />
                  {pendingPrice.formulaCode === 'pack_primaire_communication' && pendingPrice.configured && (
                    <p className="muted" style={{ margin: '4px 0 0' }}>
                      Tarif du pack enregistré, sans additionner les deux matières.
                    </p>
                  )}
                  {(addSubjectId || removeSubjectId) && !pendingPrice.configured && (
                    <p className="muted" style={{ margin: '4px 0 0' }}>
                      Aucun tarif unique enregistré pour cette matière. Indiquez le prix mensuel.
                    </p>
                  )}
                </div>
              </div>

              {addSummary && addSummary.effectiveMode === 'this_month' && (
                <div className="card" style={{ padding: 12, marginBottom: 12 }}>
                  <div className="grid cols-3">
                    <div>
                      <span className="muted">Nouveau tarif mensuel</span>
                      <div><strong>{formatMoney(addSummary.newTotalDue)}</strong></div>
                    </div>
                    <div>
                      <span className="muted">Dû ce mois-ci</span>
                      <div><strong>{formatMoney(addSummary.monthExpected)}</strong></div>
                    </div>
                    <div>
                      <span className="muted">Supplément à encaisser</span>
                      <div><strong>{formatMoney(addSummary.collectNowAmount)}</strong></div>
                    </div>
                  </div>
                  {addSummary.ruleLabel && (
                    <p className="muted" style={{ margin: '8px 0 0' }}>{addSummary.ruleLabel}</p>
                  )}
                  {addSummary.canCollectNow && (
                    <div className="field" style={{ marginTop: 10, marginBottom: 0 }}>
                      <label>Mode de règlement (si encaissement immédiat)</label>
                      <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                        <option value="especes">Espèces</option>
                        <option value="virement">Virement</option>
                        <option value="cheque">Chèque</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              {addSummary && addSummary.effectiveMode === 'next_month' && (
                <div className="card" style={{ padding: 12, marginBottom: 12 }}>
                  <strong>Effet : {addSummary.effectiveMonthLabel}</strong>
                  <p className="muted" style={{ margin: '4px 0 0' }}>
                    {addSummary.deferredByRule ? `${addSummary.ruleLabel}. ` : ''}
                    Le tarif, les paiements et les reçus de {formatMonthNameFr(month)} restent intacts.
                    Aucun supplément n’est demandé pour {formatMonthNameFr(month)}.
                  </p>
                </div>
              )}

              {scheduledChanges.length > 0 && (
                <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
                  Ajouts déjà planifiés :{' '}
                  {scheduledChanges.map((sc) => `${sc.subject_name} (${formatMonthNameFr(sc.effective_month)})`).join(', ')}
                </div>
              )}

              <div className="action-group" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
                <button type="button" className="btn secondary" onClick={onClose}>
                  Annuler
                </button>
                {addSummary?.effectiveMode === 'next_month' ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || (!addSubjectId && !removeSubjectId)}
                    onClick={() => submitAddSubject(false)}
                  >
                    {busy ? 'Enregistrement…' : `Planifier pour ${addSummary.effectiveMonthLabel}`}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy || (!addSubjectId && !removeSubjectId)}
                      onClick={() => submitAddSubject(false)}
                    >
                      Enregistrer avec solde restant
                    </button>
                    {addSummary?.canCollectNow && (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy || (!addSubjectId && !removeSubjectId)}
                        onClick={() => submitAddSubject(true)}
                      >
                        {busy ? 'Encaissement…' : addSummary.collectButtonLabel}
                      </button>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'add_subject' && activeSub?.id && <TeacherRatesBox subscriptionId={activeSub.id} />}

      {tab === 'formula' && (
        <form onSubmit={saveFormula}>
          <p className="muted" style={{ marginTop: 0 }}>
            Les trois formules restent dans la classe Primaire et Communication. Le pack applique le tarif enregistré.
          </p>
          <div className="action-group" style={{ marginBottom: 12 }}>
            <button
              type="button"
              className={`btn btn-sm ${effectiveMode === 'this_month' ? '' : 'secondary'}`}
              onClick={() => setEffectiveMode('this_month')}
            >
              Ce mois-ci ({formatMonthNameFr(month)})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${effectiveMode === 'next_month' ? '' : 'secondary'}`}
              onClick={() => setEffectiveMode('next_month')}
            >
              Le mois prochain ({formatMonthNameFr(nextMonth)})
            </button>
          </div>
          <div className="grid cols-2" style={{ gap: 10, marginBottom: 12 }}>
            {formulaCatalog.map((f) => (
              <button
                key={f.code}
                type="button"
                className={`card ${selectedFormula === f.code ? 'active' : ''}`}
                onClick={() => setSelectedFormula(f.code)}
                style={{
                  textAlign: 'left',
                  padding: 12,
                  cursor: 'pointer',
                  borderColor: selectedFormula === f.code ? 'var(--gsm-primary)' : undefined,
                  borderWidth: selectedFormula === f.code ? 2 : 1,
                }}
              >
                <div><strong>{f.label}</strong></div>
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  Composantes : {f.components.join(' + ')}
                </div>
                <div style={{ marginTop: 6, fontWeight: 700 }}>
                  {f.configured ? formatMoney(f.price) : 'Tarif à renseigner dans Réglages'}
                </div>
              </button>
            ))}
          </div>

          {formulaDue?.warning && (
            <div className="field">
              <label>Prix mensuel de la matière (DH)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={formulaPrice}
                onChange={(e) => setFormulaPrice(e.target.value)}
              />
              <p className="muted" style={{ margin: '4px 0 0' }}>
                Aucun tarif unique n’est enregistré pour cette formule. Le pack, lui, utilise son tarif enregistré.
              </p>
            </div>
          )}

          <div className="action-group" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn secondary" onClick={onClose}>
              Annuler
            </button>
            <button type="submit" className="btn" disabled={busy || !selectedFormula || !activeSub}>
              {busy ? 'Enregistrement…' : 'Appliquer la formule'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** Photo ajoutée par l'élève depuis son espace (stockage privé, lien temporaire). */
function StudentPhotoRow({ path, name }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let alive = true;
    api(`/student/photo-url?path=${encodeURIComponent(path)}`)
      .then((d) => alive && setUrl(d.url || null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [path]);
  if (!url) return null;
  return (
    <div className="student-photo-row">
      <img src={url} alt={`Photo de ${name}`} />
      <div>
        <strong>Photo de l’élève</strong>
        <small className="muted">Ajoutée par l’élève depuis son espace.</small>
      </div>
    </div>
  );
}
