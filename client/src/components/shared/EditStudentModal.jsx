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
  resolveFormulaSubjectIds,
} from '../../logic/formulas';
import StudentId from '../../components/ui/StudentId';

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
  const [effectiveMode, setEffectiveMode] = useState('this_month'); // 'this_month' | 'next_month'
  const [addNewTotal, setAddNewTotal] = useState('');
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
    setTab('level');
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
          setAddNewTotal(String(sub.total_price ?? ''));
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
  }, [open, student]);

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
    const pool = newLevelSubjects.length ? newLevelSubjects : allSubjects;
    return pool.filter((s) => !existing.has(Number(s.id)));
  }, [currentSubjectIds, newLevelSubjects, allSubjects]);

  const addSummary = useMemo(() => {
    if (!activeSub) return null;
    return computeSubjectAdditionSummary({
      currentMonth: month,
      effectiveMode,
      currentTotal: activeSub.total_price,
      alreadyPaidForCourses: activeSub.paid_amount,
      newTotal: addNewTotal !== '' ? Number(addNewTotal) : activeSub.total_price,
    });
  }, [activeSub, month, effectiveMode, addNewTotal]);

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
    if (!addSubjectId) return setErr('Choisissez la matière à ajouter.');
    if (!addNewTotal || Number(addNewTotal) <= 0) return setErr('Indiquez le nouveau montant mensuel.');
    if (busy) return;

    setErr(null);
    setOkMsg(null);
    setBusy(true);

    if (collectNow && !idempotencyKeyRef.current) {
      idempotencyKeyRef.current = makeIdempotencyKey(activeSub.id, addSubjectId, month);
    }

    try {
      const res = await api(`/subscriptions/${activeSub.id}/add-subject`, {
        method: 'POST',
        body: {
          subject_id: Number(addSubjectId),
          new_total_price: Number(addNewTotal),
          effective_mode: effectiveMode,
          effective_month: effectiveMode === 'next_month' ? nextMonth : month,
          collect_now: Boolean(collectNow),
          collect_amount: collectNow ? Number(addSummary?.collectNowAmount || 0) : 0,
          payment_method: paymentMethod,
          idempotency_key: collectNow ? idempotencyKeyRef.current : null,
        },
      });
      notifyPaymentRecorded();
      const message =
        effectiveMode === 'next_month'
          ? `Matière planifiée pour ${formatMonthNameFr(nextMonth)}. Mois courant intact.`
          : collectNow
          ? `Matière ajoutée et ${formatMoney(addSummary?.collectNowAmount)} encaissé${res?.receipt_number ? ` (reçu ${res.receipt_number})` : ''}.`
          : 'Matière ajoutée avec solde restant.';
      await onSuccess?.(message);
      onClose();
    } catch (ex) {
      setErr(ex.message || 'Impossible d’ajouter la matière.');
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
    setBusy(true);
    setErr(null);
    try {
      await api(`/students/${student.id}/change-level`, {
        method: 'POST',
        body: {
          level_id: Number(detail?.student?.level_id || student.level_id),
          subscription_id: activeSub.id,
          subject_ids: subjIds,
          // Si le tarif n'est pas configuré, ne jamais inventer ni encaisser un paiement !
          total_price: due.configured ? due.dueAmount : activeSub.total_price,
          formula_code: selectedFormula,
        },
      });
      notifyPaymentRecorded();
      await onSuccess?.(
        due.configured
          ? `Formule « ${due.label} » appliquée (${formatMoney(due.dueAmount)}). Aucun paiement automatique créé.`
          : `Formule « ${due.label} » rattachée. Tarif à renseigner dans Réglages — aucun paiement automatique créé.`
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
          Ajouter une matière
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

      {tab === 'level' && (
        <form onSubmit={saveLevelAndInfo}>
          <div className="grid cols-2">
            <div className="field">
              <label>Nom complet *</label>
              <input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            </div>
            <div className="field">
              <label>Niveau / Filière *</label>
              <select
                value={selectedLevelId}
                onChange={(e) => {
                  setSelectedLevelId(e.target.value);
                  setConfirmImpact(false);
                }}
                required
              >
                {levelsGroupedForSelect(levels).map((g) => (
                  <optgroup key={g.cycle} label={g.label}>
                    {g.levels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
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
                Matières actuelles : <strong>{currentSubjectNames.join(', ') || '—'}</strong> · Déjà encaissé pour les
                cours : <strong>{formatMoney(activeSub.paid_amount)}</strong> / {formatMoney(activeSub.total_price)}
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

              <div className="grid cols-2">
                <div className="field">
                  <label>Matière à ajouter *</label>
                  <select value={addSubjectId} onChange={(e) => setAddSubjectId(e.target.value)}>
                    <option value="">— Choisir une matière —</option>
                    {addableSubjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Nouveau montant mensuel total (DH) *</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={addNewTotal}
                    onChange={(e) => setAddNewTotal(e.target.value)}
                  />
                </div>
              </div>

              {addSummary && effectiveMode === 'this_month' && (
                <div className="card" style={{ padding: 12, marginBottom: 12 }}>
                  <div className="grid cols-3">
                    <div>
                      <span className="muted">Nouveau total dû</span>
                      <div><strong>{formatMoney(addSummary.newTotalDue)}</strong></div>
                    </div>
                    <div>
                      <span className="muted">Déjà encaissé (cours)</span>
                      <div><strong>{formatMoney(addSummary.alreadyPaid)}</strong></div>
                    </div>
                    <div>
                      <span className="muted">Reste à payer</span>
                      <div><strong>{formatMoney(addSummary.remainingToPay)}</strong></div>
                    </div>
                  </div>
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

              {addSummary && effectiveMode === 'next_month' && (
                <div className="card" style={{ padding: 12, marginBottom: 12 }}>
                  <strong>Effet : {addSummary.effectiveMonthLabel}</strong>
                  <p className="muted" style={{ margin: '4px 0 0' }}>
                    Le tarif, les paiements et les reçus de {formatMonthNameFr(month)} restent intacts.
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
                {effectiveMode === 'next_month' ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || !addSubjectId}
                    onClick={() => submitAddSubject(false)}
                  >
                    {busy ? 'Enregistrement…' : `Planifier pour ${formatMonthNameFr(nextMonth)}`}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy || !addSubjectId}
                      onClick={() => submitAddSubject(false)}
                    >
                      Enregistrer avec solde restant
                    </button>
                    {addSummary?.canCollectNow && (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy || !addSubjectId}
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

      {tab === 'formula' && (
        <form onSubmit={saveFormula}>
          <p className="muted" style={{ marginTop: 0 }}>
            Choisissez une formule Primaire / Communication / Français. Le changement ne génère aucun paiement ni reçu
            automatique.
          </p>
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
            <div className="toast-error" style={{ marginBottom: 12 }}>
              {formulaDue.warning}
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
