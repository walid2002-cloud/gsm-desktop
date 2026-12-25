import React, { useEffect, useState } from 'react';
import Modal from './Modal';
import { api } from '../../api/client';
import { formatDateFr } from '../../utils/whatsapp';
import { useDataRefresh } from '../../context/DataRefreshContext';
import { formatMoney } from '../../utils/format';
import { computeFormulaDue, findSharedPrimCommLevel, priceForSubjectIds, resolveFormulaSubjectIds } from '../../logic/formulas';
import { coveredMonthsLabel } from '../../logic/studentEdit';
import TeacherRatesBox from './TeacherRatesBox';

export default function EnrollmentModal({
  open,
  onClose,
  student,
  editSubscriptionId,
  presetSubjectIds = [],
  confirmTitle,
  onSuccess,
}) {
  const [subjects, setSubjects] = useState([]);
  const [allSubjects, setAllSubjects] = useState([]);
  const [levels, setLevels] = useState([]);
  const [formulaCatalog, setFormulaCatalog] = useState([]);
  const [formulaSettings, setFormulaSettings] = useState({});
  const [selectedFormula, setSelectedFormula] = useState('');
  const [subjectIds, setSubjectIds] = useState([]);
  const [monthlyPrice, setMonthlyPrice] = useState('');
  const [preview, setPreview] = useState(null);
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(false);
  const { notifyPaymentRecorded } = useDataRefresh();
  const isEdit = !!editSubscriptionId;

  const enrollDate = student?.enrollment_date?.slice(0, 10) || new Date().toISOString().slice(0, 10);

  useEffect(() => {
    if (!open || !student?.level_id) return;
    api('/subjects/by-level/' + student.level_id)
      .then((r) => {
        const list = r.subjects || [];
        api('/subjects')
          .then((all) => {
            const ids = new Set([
              ...resolveFormulaSubjectIds('primaire_seul', all.subjects || []),
              ...resolveFormulaSubjectIds('communication_seule', all.subjects || []),
            ]);
            const merged = [...list];
            for (const subject of all.subjects || []) {
              if (ids.has(Number(subject.id)) && !merged.some((row) => Number(row.id) === Number(subject.id))) {
                merged.push(subject);
              }
            }
            setSubjects(merged);
          })
          .catch(() => setSubjects(list));
      })
      .catch(() => setSubjects([]));
    api('/subjects')
      .then((r) => setAllSubjects(r.subjects || []))
      .catch(() => setAllSubjects([]));
    api('/levels')
      .then((r) => setLevels(r.levels || r || []))
      .catch(() => setLevels([]));
    api('/settings/formulas')
      .then((r) => {
        setFormulaCatalog(r.formulas || []);
        setFormulaSettings(r.raw || {});
      })
      .catch(() => {});
  }, [open, student?.level_id]);

  useEffect(() => {
    if (!open || !isEdit || !editSubscriptionId) return;
    api(`/subscriptions/${editSubscriptionId}/detail`)
      .then((d) => {
        setMonthlyPrice(String(d.subscription.total_price));
        const existing = (d.subjects || []).map((s) => s.subject_id);
        const merged = [...new Set([...existing, ...presetSubjectIds.map(Number)])];
        setSubjectIds(merged);
      })
      .catch(() => {});
  }, [open, isEdit, editSubscriptionId, presetSubjectIds]);

  useEffect(() => {
    if (!open || !student?.level_id || !subjectIds.length) return;
    const q = subjectIds.join(',');
    api(`/enrollment/suggest-pack?level_id=${student.level_id}&subject_ids=${q}`)
      .then((d) => {
        if (d.suggested_price != null) {
          setMonthlyPrice((prev) => (prev === '' ? String(d.suggested_price) : prev));
        }
      })
      .catch(() => {});
  }, [open, student?.level_id, subjectIds]);

  useEffect(() => {
    if (!open) return;
    if (!enrollDate || !monthlyPrice) {
      setPreview(null);
      return;
    }
    api(`/enrollment/preview-payment?enrollment_date=${enrollDate}&monthly_price=${monthlyPrice}`)
      .then(setPreview)
      .catch(() => setPreview(null));
  }, [open, enrollDate, monthlyPrice]);

  useEffect(() => {
    if (!open) {
      setSubjectIds([]);
      setSelectedFormula('');
      setMonthlyPrice('');
      setPreview(null);
      setErr(null);
    }
  }, [open]);

  if (!open || !student) return null;

  function selectFormula(code) {
    setSelectedFormula(code);
    setErr(null);
    if (!code) return;
    const ids = resolveFormulaSubjectIds(code, allSubjects);
    if (ids.length) setSubjectIds(ids);
    const due = computeFormulaDue(code, formulaSettings);
    if (due.configured && due.dueAmount != null) {
      setMonthlyPrice(String(due.dueAmount));
    } else {
      setMonthlyPrice('');
    }
  }

  function toggleSubject(id) {
    const set = new Set(subjectIds);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    const next = [...set];
    setSubjectIds(next);
    const priced = priceForSubjectIds(next, allSubjects, formulaSettings);
    if (priced.configured) setMonthlyPrice(String(priced.price));
  }

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    if (!subjectIds.length) return setErr('Choisissez au moins une matière.');
    if (!monthlyPrice) return setErr('Indiquez le prix mensuel.');
    setLoading(true);
    try {
      if (isEdit) {
        await api(`/subscriptions/${editSubscriptionId}`, {
          method: 'PATCH',
          body: {
            subject_ids: subjectIds,
            total_price: Number(monthlyPrice),
          },
        });
      } else {
        const shared = selectedFormula ? findSharedPrimCommLevel(levels) : null;
        await api('/subscriptions', {
          method: 'POST',
          body: {
            student_id: student.id,
            level_id: shared?.id || student.level_id,
            subject_ids: subjectIds,
            total_price: Number(monthlyPrice),
            start_date: enrollDate,
            enrollment_date: enrollDate,
          },
        });
      }
      notifyPaymentRecorded();
      onSuccess?.();
      onClose();
    } catch (e) {
      setErr(e.message || 'Erreur');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal title={confirmTitle || (isEdit ? 'Modifier inscription' : 'Inscrire cet élève')} onClose={onClose} wide>
      <div className="enrollment-header">
        <p><strong>Nom :</strong> {student.full_name}</p>
        <p><strong>Niveau :</strong> {student.level_name}</p>
      </div>

      {err && <p className="form-error">{err}</p>}

      <form onSubmit={submit}>
        {formulaCatalog.length > 0 && (
          <div className="field">
            <label>Formule Primaire / Communication / Français (optionnel)</label>
            <div className="subject-chips">
              <button
                type="button"
                className={`chip ${!selectedFormula ? 'active' : ''}`}
                onClick={() => selectFormula('')}
              >
                Choix libre
              </button>
              {formulaCatalog.map((f) => (
                <button
                  key={f.code}
                  type="button"
                  className={`chip ${selectedFormula === f.code ? 'active' : ''}`}
                  onClick={() => selectFormula(f.code)}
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
          <label>Matières *</label>
          <div className="subject-chips">
            {subjects.length === 0 && <p className="muted">Aucune matière pour ce niveau.</p>}
            {subjects.map((s) => (
              <label key={s.id} className={`chip ${subjectIds.includes(s.id) ? 'active' : ''}`}>
                <input
                  type="checkbox"
                  checked={subjectIds.includes(s.id)}
                  onChange={() => toggleSubject(s.id)}
                />
                {s.name}
              </label>
            ))}
          </div>
        </div>

        <div className="field">
          <label>Prix mensuel total (DH) *</label>
          <input
            type="number"
            min="0"
            step="1"
            value={monthlyPrice}
            onChange={(e) => setMonthlyPrice(e.target.value)}
            required
          />
        </div>

        {preview && !isEdit && (
          <div className="card preview-box">
            <p><strong>Prix mensuel :</strong> {formatMoney(monthlyPrice)}</p>
            {preview.ruleLabel && <p><strong>Règle appliquée :</strong> {preview.ruleLabel}</p>}
            <p><strong>À payer aujourd'hui :</strong> {formatMoney(preview.amountDueToday)}</p>
            <p><strong>Mois couverts :</strong> {coveredMonthsLabel(preview)}</p>
            <p><strong>Prochaine échéance :</strong> {formatDateFr(preview.nextDueDate)}</p>
          </div>
        )}

        {isEdit && <TeacherRatesBox subscriptionId={editSubscriptionId} />}

        <button type="submit" className="btn btn-lg" disabled={loading}>
          {loading ? 'Enregistrement…' : "Valider l'inscription"}
        </button>
      </form>
    </Modal>
  );
}
