import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import Modal, { Toast } from '../../components/shared/Modal';
import { PAY_LABEL, badgeClassForPayment } from '../../components/shared/constants';
import { coveredMonthsLabel } from '../../logic/studentEdit';

const emptyForm = () => ({
  student_id: '',
  level_id: '',
  level_name: '',
  cycle: '',
  subject_ids: [],
  monthly_price: '',
  start_date: new Date().toISOString().slice(0, 10),
  notes: '',
});

export default function SecSubscriptions() {
  const location = useLocation();
  const nav = useNavigate();
  const [students, setStudents] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [preview, setPreview] = useState(null);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editSubId, setEditSubId] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [filterLevel, setFilterLevel] = useState('');
  const [filterStatus, setFilterStatus] = useState('active');
  const [levels, setLevels] = useState([]);

  async function loadAll() {
    const qs = new URLSearchParams();
    if (filterStatus) qs.set('status', filterStatus);
    if (filterLevel) qs.set('level_id', filterLevel);
    const [st, subs, lv] = await Promise.all([
      api('/students?status=active'),
      api('/subscriptions?' + qs.toString()),
      api('/levels'),
    ]);
    setStudents(st.students || []);
    setSubscriptions(subs.subscriptions || []);
    setLevels(lv.levels || []);
  }

  useEffect(() => {
    loadAll().catch((e) => setErr(e.message));
  }, [filterLevel, filterStatus]);

  useEffect(() => {
    const st = location.state;
    if (!st?.student_id) return;
    const student = students.find((s) => String(s.id) === String(st.student_id));
    if (student) {
      openFormForStudent(student, st.edit, st.subscription_id);
      nav(location.pathname, { replace: true, state: null });
    }
  }, [location.state, students]);

  useEffect(() => {
    if (!form.level_id) { setSubjects([]); return; }
    api('/subjects/by-level/' + form.level_id).then((r) => setSubjects(r.subjects || [])).catch(() => setSubjects([]));
  }, [form.level_id]);

  useEffect(() => {
    if (!form.start_date || !form.monthly_price) { setPreview(null); return; }
    api(`/enrollment/preview-payment?enrollment_date=${form.start_date}&monthly_price=${form.monthly_price}`)
      .then(setPreview).catch(() => setPreview(null));
  }, [form.start_date, form.monthly_price]);

  const selectedStudent = useMemo(
    () => students.find((s) => String(s.id) === String(form.student_id)),
    [students, form.student_id]
  );

  function openFormForStudent(student, isEdit = false, subscriptionId = null) {
    setEditMode(isEdit);
    setEditSubId(subscriptionId || student.active_subscription_id || null);
    setForm({
      ...emptyForm(),
      student_id: String(student.id),
      level_id: String(student.level_id),
      level_name: student.level_name,
      cycle: student.cycle,
      start_date: student.enrollment_date?.slice(0, 10) || new Date().toISOString().slice(0, 10),
    });
    if (isEdit && subscriptionId) {
      api(`/subscriptions/${subscriptionId}/detail`).then((d) => {
        setForm((f) => ({
          ...f,
          monthly_price: String(d.subscription.total_price),
          start_date: d.subscription.start_date?.slice(0, 10) || f.start_date,
          subject_ids: (d.subjects || []).map((s) => s.subject_id),
          notes: d.subscription.notes || '',
        }));
      }).catch(() => {});
    }
    setFormOpen(true);
  }

  function onStudentChange(studentId) {
    const student = students.find((s) => String(s.id) === studentId);
    if (!student) {
      setForm({ ...emptyForm(), student_id: studentId });
      return;
    }
    const hasActive = !!student.active_subscription_id;
    setEditMode(hasActive);
    setEditSubId(student.active_subscription_id || null);
    setForm({
      ...emptyForm(),
      student_id: studentId,
      level_id: String(student.level_id),
      level_name: student.level_name,
      cycle: student.cycle,
      start_date: student.enrollment_date?.slice(0, 10) || new Date().toISOString().slice(0, 10),
    });
    if (hasActive) {
      api(`/subscriptions/${student.active_subscription_id}/detail`).then((d) => {
        setForm((f) => ({
          ...f,
          monthly_price: String(d.subscription.total_price),
          start_date: d.subscription.start_date?.slice(0, 10) || f.start_date,
          subject_ids: (d.subjects || []).map((s) => s.subject_id),
          notes: d.subscription.notes || '',
        }));
      }).catch(() => {});
    }
  }

  function toggleSubject(id) {
    const set = new Set(form.subject_ids);
    if (set.has(id)) set.delete(id); else set.add(id);
    setForm({ ...form, subject_ids: [...set] });
  }

  async function submit(e) {
    e.preventDefault();
    setErr(null); setMsg(null);
    if (!form.student_id || !form.level_id) return setErr('Élève et niveau requis.');
    if (!form.subject_ids.length) return setErr('Sélectionnez au moins une matière.');
    if (!form.monthly_price) return setErr('Prix mensuel requis.');
    try {
      if (editMode && editSubId) {
        await api(`/subscriptions/${editSubId}`, {
          method: 'PATCH',
          body: {
            subject_ids: form.subject_ids,
            total_price: Number(form.monthly_price),
            start_date: form.start_date,
            notes: form.notes || undefined,
          },
        });
        setMsg('Inscription mise à jour.');
      } else {
        await api('/subscriptions', {
          method: 'POST',
          body: {
            student_id: Number(form.student_id),
            level_id: Number(form.level_id),
            subject_ids: form.subject_ids,
            total_price: Number(form.monthly_price),
            start_date: form.start_date,
            due_date: preview?.nextDueDate,
            initial_paid: preview?.amountDueToday,
            enrollment_date: form.start_date,
            notes: form.notes || undefined,
          },
        });
        setMsg('Inscription créée avec succès.');
      }
      setFormOpen(false);
      setForm(emptyForm());
      setPreview(null);
      await loadAll();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  const subjectNames = (ids) =>
    subjects.filter((s) => ids.includes(s.id)).map((s) => s.name).join(', ');

  return (
    <div>
      <div className="topbar">
        <div>
          <h2>Inscriptions & abonnements</h2>
          <p className="muted page-subtitle">Matières, prix mensuel et premier paiement — pour un élève déjà créé.</p>
        </div>
        <div className="action-group">
          <Link to="/sec/eleves" className="btn secondary">Nouvel élève</Link>
          <button type="button" className="btn" onClick={() => { setFormOpen(true); setEditMode(false); setForm(emptyForm()); }}>
            Nouvelle inscription
          </button>
        </div>
      </div>

      <Toast type="success" message={msg} onClose={() => setMsg(null)} />
      <Toast type="error" message={err} onClose={() => setErr(null)} />

      <div className="filters-bar card">
        <select value={filterLevel} onChange={(e) => setFilterLevel(e.target.value)}>
          <option value="">Tous niveaux</option>
          {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
          <option value="active">Actives</option>
          <option value="renewed">Renouvelées</option>
          <option value="cancelled">Annulées</option>
          <option value="">Toutes</option>
        </select>
      </div>

      <div className="card table-card">
        <table className="table">
          <thead>
            <tr>
              <th>Élève</th>
              <th>Niveau</th>
              <th>Matières</th>
              <th>Prix mensuel</th>
              <th>Échéance</th>
              <th>Statut</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {subscriptions.length === 0 && <tr><td colSpan={7} className="empty-state">Aucune inscription.</td></tr>}
            {subscriptions.map((sub) => (
              <tr key={sub.id}>
                <td>{sub.student_name}</td>
                <td>{sub.level_name}</td>
                <td>{sub.subject_names || '—'}</td>
                <td>{Number(sub.total_price).toFixed(0)} DH</td>
                <td>{sub.due_date}</td>
                <td>
                  <span className={`badge ${sub.status === 'active' ? 'success' : 'muted'}`}>{sub.status}</span>
                  {sub.status === 'active' && (
                    <span className={`badge ${badgeClassForPayment(sub.payment_status)} badge-inline`}>
                      {PAY_LABEL[sub.payment_status]}
                    </span>
                  )}
                </td>
                <td>
                  {sub.status === 'active' && (
                    <button
                      type="button"
                      className="btn secondary btn-sm"
                      onClick={() => openFormForStudent({ id: sub.student_id, level_id: sub.level_id, level_name: sub.level_name, cycle: '', enrollment_date: sub.start_date, active_subscription_id: sub.id }, true, sub.id)}
                    >
                      Modifier
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {formOpen && (
        <Modal wide title={editMode ? 'Modifier l\'inscription' : 'Nouvelle inscription'} onClose={() => { setFormOpen(false); setPreview(null); }}>
          <form onSubmit={submit}>
            <div className="field">
              <label>Élève *</label>
              <select value={form.student_id} onChange={(e) => onStudentChange(e.target.value)} required disabled={editMode}>
                <option value="">— Choisir —</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>{s.full_name} — {s.level_name}</option>
                ))}
              </select>
            </div>

            {form.student_id && (
              <div className="card preview-box readonly-fields">
                <div className="detail-grid">
                  <div><span className="muted">Cycle</span><br />{form.cycle || selectedStudent?.cycle}</div>
                  <div><span className="muted">Niveau / Filière</span><br /><strong>{form.level_name}</strong></div>
                </div>
                <p className="muted form-hint">Niveau repris automatiquement depuis la fiche élève.</p>
              </div>
            )}

            <div className="field">
              <label>Matières *</label>
              {!form.level_id && <p className="muted">Sélectionnez un élève pour charger les matières.</p>}
              <div className="subject-chips">
                {subjects.map((s) => (
                  <label key={s.id} className={`subject-chip ${form.subject_ids.includes(s.id) ? 'active' : ''}`}>
                    <input type="checkbox" checked={form.subject_ids.includes(s.id)} onChange={() => toggleSubject(s.id)} />
                    {s.name}
                  </label>
                ))}
              </div>
            </div>

            <div className="grid cols-2">
              <div className="field">
                <label>Prix mensuel total (DH) *</label>
                <input type="number" min="0" step="0.01" value={form.monthly_price} onChange={(e) => setForm({ ...form, monthly_price: e.target.value })} required />
              </div>
              <div className="field">
                <label>Date de début *</label>
                <input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} required />
              </div>
            </div>

            {!editMode && preview && form.subject_ids.length > 0 && (
              <div className="card preview-box summary-block">
                <h4 style={{ margin: '0 0 12px' }}>Aperçu avant validation</h4>
                <div className="summary-list">
                  <div><span className="muted">Élève</span> {selectedStudent?.full_name}</div>
                  <div><span className="muted">Niveau</span> {form.level_name}</div>
                  <div><span className="muted">Matières</span> {subjectNames(form.subject_ids) || '—'}</div>
                  <div><span className="muted">Prix mensuel</span> <strong>{preview.monthlyPrice} DH</strong></div>
                  <div><span className="muted">Règle appliquée</span> {preview.ruleLabel}</div>
                  <div><span className="muted">Montant à encaisser aujourd'hui</span> <strong className="text-primary">{preview.amountDueToday} DH</strong></div>
                  <div><span className="muted">Mois couverts</span> {coveredMonthsLabel(preview)}</div>
                  <div><span className="muted">Prochaine échéance</span> {preview.nextDueDate}</div>
                </div>
              </div>
            )}

            {editMode && (
              <p className="muted form-hint">En modification, seuls matières et prix mensuel sont mis à jour. Le premier paiement n'est pas recalculé.</p>
            )}

            <div className="field">
              <label>Remarque</label>
              <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>

            <button className="btn" type="submit">{editMode ? 'Enregistrer les modifications' : 'Valider l\'inscription'}</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
