import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../shared/Modal';
import { api } from '../../api/client';
import { CYCLE_LABELS, CYCLE_ORDER, groupLevelsByCycle } from '../../utils/cycles';

const EMPTY_ASSIGN = {
  cycle: '',
  level_id: '',
  subject_id: '',
  remuneration_mode: 'fixed_per_student',
  fixed_amount_per_student: '',
  percentage_override: '',
};

export default function TeacherFormModal({ open, onClose, teacher, assignments = [], catalog, onSuccess }) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [status, setStatus] = useState('active');
  const [rows, setRows] = useState([{ ...EMPTY_ASSIGN }]);
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(false);
  const isEdit = !!teacher?.id;

  const catalogLevels = catalog?.levels || [];

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setFullName(teacher?.full_name || '');
    setPhone(teacher?.phone || '');
    setStatus(teacher?.status || 'active');
    if (assignments.length) {
      setRows(
        assignments.map((a) => {
          const level = catalogLevels.find((l) => l.id === a.level_id);
          return {
            cycle: level?.cycle || a.cycle || '',
            level_id: String(a.level_id || ''),
            subject_id: String(a.subject_id || ''),
            remuneration_mode: a.remuneration_mode || 'fixed_per_student',
            fixed_amount_per_student: a.fixed_amount_per_student != null ? String(a.fixed_amount_per_student) : '',
            percentage_override: a.percentage_override != null ? String(a.percentage_override) : a.percentage != null ? String(a.percentage) : '',
          };
        })
      );
    } else {
      setRows([{ ...EMPTY_ASSIGN }]);
    }
  }, [open, teacher, assignments, catalogLevels]);

  const levelsByCycle = useMemo(() => groupLevelsByCycle(catalogLevels), [catalogLevels]);

  function subjectsFor(row) {
    const level = catalogLevels.find((l) => String(l.id) === String(row.level_id));
    return level?.subjects || [];
  }

  function updateRow(index, patch) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    if (!fullName.trim()) return setErr('Le nom est requis.');
    const clean = rows
      .filter((r) => r.level_id && r.subject_id)
      .map((r) => ({
        level_id: Number(r.level_id),
        subject_id: Number(r.subject_id),
        remuneration_mode: r.remuneration_mode,
        fixed_amount_per_student: r.remuneration_mode === 'fixed_per_student' ? r.fixed_amount_per_student : null,
        percentage_override: r.remuneration_mode === 'percentage' ? r.percentage_override : null,
      }));
    if (!isEdit && !clean.length) return setErr('Ajoutez au moins une affectation (classe + matière).');

    setLoading(true);
    try {
      if (isEdit) {
        await api(`/teachers/${teacher.id}`, {
          method: 'PATCH',
          body: { full_name: fullName.trim(), phone: phone.trim() || null, status },
        });
        await api(`/teachers/${teacher.id}/assignments`, {
          method: 'PUT',
          body: { assignments: clean },
        });
      } else {
        await api('/teachers', {
          method: 'POST',
          body: {
            full_name: fullName.trim(),
            phone: phone.trim() || null,
            status,
            remuneration_type: 'fixed_per_student',
            assignments: clean,
          },
        });
      }
      onSuccess?.();
      onClose();
    } catch (ex) {
      setErr(ex.message || 'Impossible d’enregistrer ce professeur.');
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  return (
    <Modal wide title={isEdit ? 'Modifier le professeur' : 'Ajouter un professeur'} onClose={onClose}>
      {err && <p className="form-error">{err}</p>}
      <form onSubmit={submit}>
        <div className="detail-grid">
          <div className="field">
            <label>Nom *</label>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </div>
          <div className="field">
            <label>Téléphone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="field">
            <label>Statut</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="active">Actif</option>
              <option value="inactive">Inactif</option>
            </select>
          </div>
        </div>

        <h4 style={{ margin: '18px 0 8px' }}>Affectations</h4>
        <p className="muted">Un professeur peut enseigner plusieurs classes. Une seule matière = un seul professeur.</p>

        {rows.map((row, index) => (
          <div key={index} className="card" style={{ marginBottom: 10, padding: 12 }}>
            <div className="detail-grid">
              <div className="field">
                <label>Catégorie</label>
                <select
                  value={row.cycle}
                  onChange={(e) => updateRow(index, { cycle: e.target.value, level_id: '', subject_id: '' })}
                >
                  <option value="">—</option>
                  {CYCLE_ORDER.map((c) =>
                    (levelsByCycle[c] || []).length ? (
                      <option key={c} value={c}>
                        {CYCLE_LABELS[c]}
                      </option>
                    ) : null
                  )}
                </select>
              </div>
              <div className="field">
                <label>{row.cycle === 'independant' ? 'Cours' : 'Filière / classe'}</label>
                <select
                  value={row.level_id}
                  onChange={(e) => updateRow(index, { level_id: e.target.value, subject_id: '' })}
                >
                  <option value="">—</option>
                  {(levelsByCycle[row.cycle] || []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Matière</label>
                <select value={row.subject_id} onChange={(e) => updateRow(index, { subject_id: e.target.value })}>
                  <option value="">—</option>
                  {subjectsFor(row).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Type de rémunération</label>
                <select
                  value={row.remuneration_mode}
                  onChange={(e) => updateRow(index, { remuneration_mode: e.target.value })}
                >
                  <option value="fixed_per_student">Montant fixe DH</option>
                  <option value="percentage">Pourcentage %</option>
                </select>
              </div>
              {row.remuneration_mode === 'fixed_per_student' ? (
                <div className="field">
                  <label>Montant fixe (DH / élève)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={row.fixed_amount_per_student}
                    onChange={(e) => updateRow(index, { fixed_amount_per_student: e.target.value })}
                  />
                </div>
              ) : (
                <div className="field">
                  <label>Pourcentage %</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={row.percentage_override}
                    onChange={(e) => updateRow(index, { percentage_override: e.target.value })}
                  />
                </div>
              )}
            </div>
            {rows.length > 1 && (
              <button type="button" className="btn secondary btn-sm" onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}>
                Retirer cette affectation
              </button>
            )}
          </div>
        ))}

        <button type="button" className="btn secondary btn-sm" onClick={() => setRows((prev) => [...prev, { ...EMPTY_ASSIGN }])}>
          + Autre classe / matière
        </button>

        <div className="modal-actions-lg" style={{ marginTop: 16 }}>
          <button type="button" className="btn secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="btn" disabled={loading}>
            {loading ? 'Enregistrement…' : isEdit ? 'Enregistrer' : 'Ajouter le professeur'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
