import React, { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { api } from '../../api/client';
import { formatDateFr } from '../../utils/whatsapp';
import { formatLevelShort, PAY_LABEL } from './constants';
import { printReceipt } from '../../utils/receiptPrint';
import { useDataRefresh } from '../../context/DataRefreshContext';
import { isIndependentLevel, levelsGroupedForSelect } from '../../utils/cycles';
import { computeFormulaDue, findSharedPrimCommLevel, priceForSubjectIds, resolveFormulaSubjectIds } from '../../logic/formulas';
import { coveredMonthsLabel } from '../../logic/studentEdit';

function emptyForm() {
  return {
    full_name: '',
    student_phone: '',
    level_id: '',
    enrollment_date: new Date().toISOString().slice(0, 10),
    monthly_price: '',
    subjectIds: [],
  };
}

function normalizeSubjects(subjectIds) {
  return [...new Set(subjectIds.map(Number))].filter(Boolean).sort((a, b) => a - b);
}

/**
 * Formulaire secrétaire : création élève + inscription + premier encaissement en une étape.
 */
export default function AddStudentWithEnrollmentModal({
  open,
  onClose,
  levels = [],
  onViewStudent,
  onRefresh,
}) {
  const { notifyPaymentRecorded } = useDataRefresh();
  const nameRef = useRef(null);
  const [form, setForm] = useState(emptyForm);
  const [subjects, setSubjects] = useState([]);
  const [allSubjects, setAllSubjects] = useState([]);
  const [formulaCatalog, setFormulaCatalog] = useState([]);
  const [formulaSettings, setFormulaSettings] = useState({});
  const [selectedFormula, setSelectedFormula] = useState('');
  const [subjectsLoading, setSubjectsLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(false);
  const [phoneDup, setPhoneDup] = useState(null);
  const [success, setSuccess] = useState(null);

  const selectedLevel = useMemo(
    () => levels.find((l) => l.id === Number(form.level_id)),
    [levels, form.level_id]
  );

  const subjectNames = useMemo(
    () =>
      form.subjectIds
        .map((id) => subjects.find((s) => s.id === id)?.name)
        .filter(Boolean),
    [form.subjectIds, subjects]
  );

  const canPreview = form.enrollment_date && form.monthly_price !== '' && Number(form.monthly_price) > 0;

  useEffect(() => {
    if (!open) return;
    setForm(emptyForm());
    setSubjects([]);
    setSelectedFormula('');
    setPreview(null);
    setErr(null);
    setPhoneDup(null);
    setSuccess(null);
    api('/subjects')
      .then((r) => setAllSubjects(r.subjects || []))
      .catch(() => setAllSubjects([]));
    api('/settings/formulas')
      .then((r) => {
        setFormulaCatalog(r.formulas || []);
        setFormulaSettings(r.raw || {});
      })
      .catch(() => {});
    setTimeout(() => nameRef.current?.focus(), 50);
  }, [open]);

  useEffect(() => {
    if (!open || !form.level_id) {
      setSubjects([]);
      setForm((f) => ({ ...f, subjectIds: [] }));
      return;
    }
    setSubjectsLoading(true);
    api(`/subjects/by-level/${form.level_id}`)
      .then((r) => {
        const list = r.subjects || [];
        if (selectedFormula) {
          const formulaIds = resolveFormulaSubjectIds(selectedFormula, allSubjects);
          const merged = [...list];
          for (const s of allSubjects) {
            if (formulaIds.includes(Number(s.id)) && !merged.some((x) => Number(x.id) === Number(s.id))) {
              merged.push(s);
            }
          }
          setSubjects(merged);
          setForm((f) => ({ ...f, subjectIds: formulaIds }));
          return;
        }
        setSubjects(list);
        const level = levels.find((l) => l.id === Number(form.level_id));
        if (isIndependentLevel(level) && list.length) {
          setForm((f) => ({ ...f, subjectIds: list.map((s) => s.id) }));
        }
      })
      .catch(() => setSubjects([]))
      .finally(() => setSubjectsLoading(false));
  }, [open, form.level_id, levels, selectedFormula, allSubjects]);

  useEffect(() => {
    if (!open || !canPreview) {
      setPreview(null);
      return;
    }
    api(
      `/enrollment/preview-payment?enrollment_date=${encodeURIComponent(form.enrollment_date)}&monthly_price=${encodeURIComponent(form.monthly_price)}`
    )
      .then(setPreview)
      .catch(() => setPreview(null));
  }, [open, form.enrollment_date, form.monthly_price, canPreview]);

  useEffect(() => {
    if (!open) return;
    const phone = form.student_phone.trim();
    if (phone.length < 9) {
      setPhoneDup(null);
      return;
    }
    const t = setTimeout(() => {
      api(`/students/check-phone?phone=${encodeURIComponent(phone)}`)
        .then((d) => setPhoneDup(d.exists ? d.student : null))
        .catch(() => setPhoneDup(null));
    }, 400);
    return () => clearTimeout(t);
  }, [open, form.student_phone]);

  function selectFormula(code) {
    setSelectedFormula(code);
    setErr(null);
    if (!code) return;
    const targetLevel = findSharedPrimCommLevel(levels);
    const ids = resolveFormulaSubjectIds(code, allSubjects);
    const due = computeFormulaDue(code, formulaSettings);
    setForm((f) => ({
      ...f,
      level_id: targetLevel ? String(targetLevel.id) : f.level_id,
      subjectIds: ids.length ? ids : f.subjectIds,
      monthly_price: due.configured && due.dueAmount != null ? String(due.dueAmount) : '',
    }));
  }

  function toggleSubject(id) {
    setForm((f) => {
      const set = new Set(f.subjectIds);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      const subjectIds = [...set];
      const priced = priceForSubjectIds(subjectIds, allSubjects, formulaSettings);
      return {
        ...f,
        subjectIds,
        monthly_price: priced.configured ? String(priced.price) : f.monthly_price,
      };
    });
  }

  function closeAll() {
    setSuccess(null);
    onClose();
  }

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    if (phoneDup) return;

    if (!form.full_name.trim()) return setErr('Entrez le nom et prénom.');
    if (!form.level_id) return setErr(isIndependentLevel(selectedLevel) ? 'Choisissez un cours.' : 'Choisissez un cours ou un niveau.');
    if (!form.subjectIds.length) return setErr('Choisissez au moins une matière.');
    if (!form.monthly_price || Number(form.monthly_price) <= 0) return setErr('Entrez le prix mensuel.');

    setLoading(true);
    try {
      const res = await api('/students/enrollment', {
        method: 'POST',
        body: {
          full_name: form.full_name.trim(),
          student_phone: form.student_phone.trim() || null,
          level_id: Number(form.level_id),
          enrollment_date: form.enrollment_date,
          subject_ids: normalizeSubjects(form.subjectIds),
          total_price: Number(form.monthly_price),
          start_date: form.enrollment_date,
        },
      });

      const firstAmount = res.first_payment?.amount ?? res.payment_preview?.amountDueToday ?? 0;
      const result = {
        ...res,
        full_name: form.full_name.trim(),
        level_name: selectedLevel?.name || res.level_name,
        subject_names: res.subject_names || subjectNames,
        monthly_price: Number(form.monthly_price),
        first_payment_amount: firstAmount,
        payment_id: res.first_payment?.payment_id ?? res.payment_id,
        receipt_number: res.first_payment?.receipt_number ?? res.receipt_number,
        next_due_date: res.next_due_date ?? res.payment_preview?.nextDueDate,
        payment_status: res.payment_status,
      };
      setSuccess(result);
      onRefresh?.(result);
      if (result.payment_collected !== false && firstAmount > 0) {
        notifyPaymentRecorded();
      }
    } catch (ex) {
      if (ex.status === 409 && ex.data?.duplicate_id) {
        const nameMatch = ex.data.error?.match(/:\s*(.+)$/);
        setPhoneDup({
          id: ex.data.duplicate_id,
          full_name: nameMatch?.[1] || 'Élève existant',
        });
      } else {
        setErr(ex.message || 'Erreur lors de la création.');
      }
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  if (success) {
    const shortLevel = formatLevelShort(success.level_name);
    const subjLabel = (success.subject_names || []).join(', ') || '—';
    const paidAmount = Math.round(success.first_payment_amount || 0);
    const statusLabel = PAY_LABEL[success.payment_status] || success.payment_status || '—';

    return (
      <Modal title="Élève créé et inscrit avec succès" onClose={closeAll}>
        <p className="success-banner">
          L&apos;élève, son inscription et le premier paiement sont enregistrés.
        </p>
        <div className="enroll-success-summary">
          <p><strong>{success.full_name}</strong></p>
          <p className="muted">{shortLevel}</p>
          <p>{subjLabel}</p>
          <p><strong>{Math.round(Number(success.monthly_price) || 0)} DH / mois</strong></p>
          <hr className="preview-divider" />
          <p>Premier paiement encaissé : <strong>{paidAmount} DH</strong></p>
          {success.next_due_date && (
            <p>Prochaine échéance : <strong>{formatDateFr(success.next_due_date)}</strong></p>
          )}
          <p>Statut : <strong>{statusLabel}</strong></p>
          {success.receipt_number && (
            <p>Reçu : <strong>{success.receipt_number}</strong></p>
          )}
        </div>
        <div className="modal-actions-lg">
          <button type="button" className="btn btn-lg" onClick={() => { onViewStudent?.(success); closeAll(); }}>
            Voir l&apos;élève
          </button>
          {success.payment_id && (
            <button
              type="button"
              className="btn secondary btn-lg"
              onClick={() => printReceipt(success.payment_id).catch((e) => setErr(e.message))}
            >
              Imprimer le reçu
            </button>
          )}
          <button
            type="button"
            className="btn secondary btn-lg"
            onClick={() => {
              setSuccess(null);
              setForm(emptyForm());
              setPreview(null);
              setPhoneDup(null);
              setErr(null);
              setTimeout(() => nameRef.current?.focus(), 50);
            }}
          >
            Ajouter un autre élève
          </button>
        </div>
      </Modal>
    );
  }

  const showSummary =
    form.full_name.trim() &&
    selectedLevel &&
    subjectNames.length > 0 &&
    preview &&
    Number(form.monthly_price) > 0;

  return (
    <Modal title="Ajouter un élève" onClose={closeAll} wide>
      {phoneDup && (
        <div className="phone-dup-banner">
          <p>Un élève avec ce numéro existe déjà : <strong>{phoneDup.full_name}</strong></p>
          <div className="action-group">
            <button type="button" className="btn btn-sm" onClick={() => { onViewStudent?.({ student_id: phoneDup.id }); closeAll(); }}>
              Voir l&apos;élève
            </button>
            <button type="button" className="btn secondary btn-sm" onClick={() => setPhoneDup(null)}>
              Annuler
            </button>
          </div>
        </div>
      )}

      {err && <p className="form-error">{err}</p>}

      <form onSubmit={submit} className="add-student-form">
        <div className="field">
          <label>Nom et prénom *</label>
          <input
            ref={nameRef}
            value={form.full_name}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })}
            autoComplete="name"
            disabled={!!phoneDup}
          />
        </div>

        <div className="field">
          <label>Téléphone</label>
          <input
            value={form.student_phone}
            onChange={(e) => setForm({ ...form, student_phone: e.target.value })}
            inputMode="tel"
            autoComplete="tel"
            placeholder="06XXXXXXXX"
            disabled={!!phoneDup}
          />
        </div>

        {formulaCatalog.length > 0 && (
          <div className="field">
            <label>Formule Primaire / Communication (optionnel)</label>
            <div className="subject-chips">
              <button
                type="button"
                className={`subject-chip ${!selectedFormula ? 'active' : ''}`}
                onClick={() => selectFormula('')}
                disabled={!!phoneDup}
              >
                Autre niveau / libre
              </button>
              {formulaCatalog.map((f) => (
                <button
                  key={f.code}
                  type="button"
                  className={`subject-chip ${selectedFormula === f.code ? 'active' : ''}`}
                  onClick={() => selectFormula(f.code)}
                  disabled={!!phoneDup}
                >
                  {f.label}
                  {f.configured ? ` · ${f.price} DH` : ' · tarif à renseigner'}
                </button>
              ))}
            </div>
            {selectedFormula && !computeFormulaDue(selectedFormula, formulaSettings).configured && (
              <p className="form-error" style={{ marginTop: 6 }}>
                {computeFormulaDue(selectedFormula, formulaSettings).warning}
              </p>
            )}
          </div>
        )}

        <div className="field">
          <label>{isIndependentLevel(selectedLevel) ? 'Cours *' : 'Niveau / filière *'}</label>
          <select
            value={form.level_id}
            onChange={(e) => setForm({ ...form, level_id: e.target.value, subjectIds: [] })}
            required
            disabled={!!phoneDup || !!selectedFormula}
          >
            <option value="">— Choisir —</option>
            {levelsGroupedForSelect(levels).map((g) => (
              <optgroup key={g.cycle} label={g.label}>
                {g.levels.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
          {selectedFormula && (
            <p className="muted field-hint">Primaire, Communication et le pack sont la même classe.</p>
          )}
          {isIndependentLevel(selectedLevel) && !selectedFormula && (
            <p className="muted field-hint">Cours de français indépendant — aucun niveau scolaire requis.</p>
          )}
        </div>

        {!isIndependentLevel(selectedLevel) && (
        <div className="field">
          <label>Matières souhaitées *</label>
          {!form.level_id && <p className="muted field-hint">Choisissez d&apos;abord un niveau.</p>}
          {form.level_id && subjectsLoading && <p className="muted field-hint">Chargement…</p>}
          {form.level_id && !subjectsLoading && subjects.length === 0 && (
            <p className="form-error">Aucune matière pour ce niveau.</p>
          )}
          <div className="subject-chips">
            {subjects.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`subject-chip ${form.subjectIds.includes(s.id) ? 'active' : ''}`}
                onClick={() => toggleSubject(s.id)}
                disabled={!!phoneDup}
              >
                {s.name}
              </button>
            ))}
          </div>
        </div>
        )}

        <div className="grid cols-2 add-student-pricing-row">
          <div className="field">
            <label>Prix mensuel total (DH) *</label>
            <input
              type="number"
              min="1"
              step="1"
              value={form.monthly_price}
              onChange={(e) => setForm({ ...form, monthly_price: e.target.value })}
              disabled={!!phoneDup}
            />
          </div>
          <div className="field">
            <label>Date d&apos;entrée</label>
            <input
              type="date"
              value={form.enrollment_date}
              onChange={(e) => setForm({ ...form, enrollment_date: e.target.value })}
              disabled={!!phoneDup}
            />
          </div>
        </div>

        {showSummary && (
          <div className="card preview-box enroll-preview-compact">
            <p className="preview-title">Résumé</p>
            <p><strong>{form.full_name.trim()}</strong></p>
            <p className="muted">{selectedLevel.name}</p>
            <p>Matières : {subjectNames.join(', ')}</p>
            <p>Prix mensuel : <strong>{Math.round(Number(form.monthly_price))} DH</strong></p>
            <hr className="preview-divider" />
            {preview.ruleLabel && <p className="muted">{preview.ruleLabel}</p>}
            <p>À encaisser maintenant : <strong>{Math.round(Number(preview.amountDueToday) || 0)} DH</strong></p>
            <p>Mois couverts : <strong>{coveredMonthsLabel(preview)}</strong></p>
            <p>Prochaine échéance : <strong>{formatDateFr(preview.nextDueDate)}</strong></p>
            <p className="muted field-hint">Ce montant sera enregistré automatiquement à la validation.</p>
          </div>
        )}

        <button
          type="submit"
          className="btn btn-lg btn-block"
          disabled={loading || !!phoneDup || (isIndependentLevel(selectedLevel) && !form.subjectIds.length)}
        >
          {loading ? 'Enregistrement…' : 'Créer, inscrire et encaisser'}
        </button>
      </form>
    </Modal>
  );
}
