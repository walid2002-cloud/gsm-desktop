import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { coveredMonthsLabel } from '../../logic/studentEdit';

const PAY_LABEL = {
  paye: 'Payé',
  partiel: 'Partiel',
  non_paye: 'Non payé',
  en_retard: 'En retard',
};

function badgeClassForPayment(st) {
  if (st === 'paye') return 'success';
  if (st === 'partiel') return 'warning';
  if (st === 'en_retard') return 'danger';
  return 'muted';
}

function badgeClassForStudent(st) {
  if (st === 'active') return 'success';
  if (st === 'suspendu') return 'warning';
  return 'muted';
}

function Modal({ title, children, onClose, wide }) {
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15,23,42,0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 50,
        padding: 16,
      }}
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="card"
        style={{
          width: wide ? 'min(920px, 100%)' : 'min(520px, 100%)',
          maxHeight: '90vh',
          overflow: 'auto',
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ margin: 0 }}>{title}</h3>
          <button type="button" className="btn secondary" onClick={onClose}>
            Fermer
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function StudentsPage({ role }) {
  const isAdmin = role === 'ADMIN';
  const [q, setQ] = useState('');
  const [filterLevel, setFilterLevel] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [levels, setLevels] = useState([]);
  const [stats, setStats] = useState(null);
  const [packs, setPacks] = useState({});
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const [detail, setDetail] = useState(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editRow, setEditRow] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [paymentPreview, setPaymentPreview] = useState(null);

  const [subjects, setSubjects] = useState([]);
  const [subjectsLoading, setSubjectsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const emptyAddForm = () => ({
    full_name: '',
    student_phone: '',
    parent_phone: '',
    cycle: 'lycee',
    level_id: '',
    enrollment_date: new Date().toISOString().slice(0, 10),
    status: 'active',
    notes: '',
    monthly_price: '',
    normal_reference_price: '',
    selectedSubjects: {},
    first_payment_override: '',
  });

  const [addForm, setAddForm] = useState(emptyAddForm());

  const load = useCallback(async () => {
    setErr(null);
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (filterLevel) qs.set('level_id', filterLevel);
    if (filterStatus) qs.set('payment_status', filterStatus);
    const settled = await Promise.allSettled([
      api('/students?' + qs.toString()),
      api('/levels'),
      api('/students/stats'),
      api('/enrollment/pack-prices'),
    ]);
    const [stR, lvR, sttR, pkR] = settled;
    if (stR.status === 'rejected') throw stR.reason;
    setRows((stR.value && stR.value.students) || []);
    setLevels(lvR.status === 'fulfilled' ? lvR.value.levels || [] : []);
    setStats(sttR.status === 'fulfilled' ? sttR.value : null);
    setPacks(pkR.status === 'fulfilled' ? pkR.value.packs || {} : {});
    const softErr = [lvR, sttR, pkR].find((r) => r.status === 'rejected');
    if (softErr) setErr(softErr.reason?.message || 'Certaines données n’ont pas pu être chargées.');
  }, [q, filterLevel, filterStatus]);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Erreur chargement'));
  }, [load]);

  const selectedCount = useMemo(
    () => Object.keys(addForm.selectedSubjects).filter((id) => addForm.selectedSubjects[id]).length,
    [addForm.selectedSubjects]
  );

  const suggestedPackPrice = useMemo(() => {
    if (selectedCount === 1) return packs.pack1;
    if (selectedCount === 2) return packs.pack2;
    if (selectedCount >= 3) return packs.pack3;
    return null;
  }, [selectedCount, packs]);

  useEffect(() => {
    const lid = Number(addForm.level_id);
    if (!lid) {
      setSubjects([]);
      setSubjectsLoading(false);
      return;
    }
    setSubjectsLoading(true);
    api(`/subjects/by-level/${lid}`)
      .then((d) => setSubjects(d.subjects || []))
      .catch(() => setSubjects([]))
      .finally(() => setSubjectsLoading(false));
  }, [addForm.level_id]);

  useEffect(() => {
    if (!addForm.enrollment_date || !addForm.monthly_price) {
      setPaymentPreview(null);
      return;
    }
    const qs = new URLSearchParams({
      enrollment_date: addForm.enrollment_date,
      monthly_price: addForm.monthly_price,
    });
    if (isAdmin && addForm.first_payment_override) {
      qs.set('override_amount', addForm.first_payment_override);
    }
    api('/enrollment/preview-payment?' + qs.toString())
      .then(setPaymentPreview)
      .catch(() => setPaymentPreview(null));
  }, [addForm.enrollment_date, addForm.monthly_price, addForm.first_payment_override, isAdmin]);

  function toggleSubject(id) {
    setAddForm((f) => {
      const sel = { ...f.selectedSubjects };
      if (sel[id]) delete sel[id];
      else sel[id] = true;
      return { ...f, selectedSubjects: sel };
    });
  }

  async function submitEnrollment(e) {
    e.preventDefault();
    if (submitting) return;
    setErr(null);
    setMsg(null);
    const lid = Number(addForm.level_id);
    if (!addForm.full_name.trim()) {
      setErr('Le nom élève est obligatoire.');
      return;
    }
    if (!lid) {
      setErr('Le niveau est obligatoire.');
      return;
    }
    const picked = Object.keys(addForm.selectedSubjects).filter((k) => addForm.selectedSubjects[k]);
    if (!picked.length) {
      setErr('Au moins une matière doit être sélectionnée.');
      return;
    }
    if (addForm.monthly_price === '' || addForm.monthly_price == null) {
      setErr('Le prix mensuel est obligatoire.');
      return;
    }
    setSubmitting(true);
    try {
      await api('/students/enrollment', {
        method: 'POST',
        body: {
          full_name: addForm.full_name.trim(),
          student_phone: addForm.student_phone || null,
          parent_phone: addForm.parent_phone || null,
          cycle: addForm.cycle,
          level_id: lid,
          enrollment_date: addForm.enrollment_date || null,
          status: addForm.status || 'active',
          notes: addForm.notes || null,
          subject_ids: picked.map(Number),
          total_price: Number(addForm.monthly_price),
          monthly_price: Number(addForm.monthly_price),
          normal_reference_price: addForm.normal_reference_price ? Number(addForm.normal_reference_price) : suggestedPackPrice,
          start_date: addForm.enrollment_date,
          first_payment_override: isAdmin && addForm.first_payment_override ? Number(addForm.first_payment_override) : undefined,
        },
      });
      setMsg('Élève inscrit avec succès.');
      setAddOpen(false);
      setAddForm(emptyAddForm());
      setPaymentPreview(null);
      try {
        await load();
      } catch (reloadErr) {
        setErr(reloadErr.message || 'Inscription OK, mais rechargement de la liste échoué — actualisez.');
      }
    } catch (e) {
      setErr(e.message || 'Erreur');
    } finally {
      setSubmitting(false);
    }
  }

  async function saveEdit(e) {
    e.preventDefault();
    if (!editRow) return;
    try {
      await api(`/students/${editRow.id}`, {
        method: 'PATCH',
        body: {
          full_name: editRow.full_name,
          student_phone: editRow.student_phone,
          parent_phone: editRow.parent_phone,
          cycle: editRow.cycle,
          level_id: Number(editRow.level_id),
          notes: editRow.notes,
          status: editRow.status,
          enrollment_date: editRow.enrollment_date || null,
        },
      });
      setMsg('Élève mis à jour.');
      setEditOpen(false);
      await load();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  async function archiveStudent(s) {
    if (!window.confirm(`Archiver ${s.full_name} ?`)) return;
    try {
      await api(`/students/${s.id}`, { method: 'PATCH', body: { status: 'archive' } });
      setMsg('Élève archivé.');
      await load();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  async function openDetail(id) {
    setErr(null);
    try {
      const d = await api(`/students/${id}/detail-full`);
      setDetail(d);
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  async function openWhatsApp(studentId) {
    try {
      const d = await api(`/retargeting/student/${studentId}/whatsapp`);
      if (d.waUrl) window.open(d.waUrl, '_blank');
      else setErr('Numéro de téléphone invalide.');
    } catch (e) {
      setErr(e.message || 'Erreur WhatsApp');
    }
  }

  return (
    <div>
      <div className="topbar">
        <h2 style={{ margin: 0 }}>Élèves</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input placeholder="Recherche nom / téléphone" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={filterLevel} onChange={(e) => setFilterLevel(e.target.value)}>
            <option value="">Tous niveaux</option>
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
            <option value="">Tous statuts paiement</option>
            <option value="paye">Payé</option>
            <option value="non_paye">À payer</option>
            <option value="en_retard">En retard</option>
            <option value="partiel">Partiel</option>
          </select>
          <button type="button" className="btn secondary" onClick={() => load().catch(() => {})}>
            Actualiser
          </button>
          <button type="button" className="btn" onClick={() => { setErr(null); setAddOpen(true); }}>
            Ajouter élève
          </button>
        </div>
      </div>

      {msg && (
        <div className="card toast-success" style={{ marginBottom: 12 }}>
          {msg}
        </div>
      )}
      {err && (
        <div className="card toast-error" style={{ marginBottom: 12 }}>
          {err}
        </div>
      )}

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <div className="card stat">
          <div className="label">Élèves actifs</div>
          <div className="value">{stats?.active_students ?? '—'}</div>
        </div>
        <div className="card stat">
          <div className="label">Inscrits ce mois</div>
          <div className="value">{stats?.enrolled_this_month ?? '—'}</div>
        </div>
        <div className="card stat">
          <div className="label">En retard</div>
          <div className="value">{stats?.overdue_subscriptions ?? '—'}</div>
        </div>
        {isAdmin && (
          <div className="card stat">
            <div className="label">Paiements du jour (DH)</div>
            <div className="value">
              {stats?.payments_today_total != null ? Number(stats.payments_today_total).toFixed(0) : '—'}
            </div>
          </div>
        )}
      </div>

      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead>
            <tr>
              <th>Nom</th>
              <th>Téléphone</th>
              <th>Niveau</th>
              <th>Matières</th>
              <th>Prix mensuel</th>
              <th>Dernier paiement</th>
              <th>Prochaine échéance</th>
              <th>Statut paiement</th>
              <th>Statut</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>{s.full_name}</td>
                <td>{s.student_phone || '—'}</td>
                <td>{s.level_name}</td>
                <td>{s.subject_names || '—'}</td>
                <td>{s.subscription_total != null ? `${Number(s.subscription_total).toFixed(0)} DH` : '—'}</td>
                <td>{s.last_payment_date || '—'}</td>
                <td>{s.subscription_due || '—'}</td>
                <td>
                  {s.subscription_payment_status ? (
                    <span className={`badge ${badgeClassForPayment(s.subscription_payment_status)}`}>
                      {PAY_LABEL[s.subscription_payment_status] || s.subscription_payment_status}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  <span className={`badge ${badgeClassForStudent(s.status)}`}>{s.status}</span>
                </td>
                <td>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="btn secondary btn-sm" onClick={() => openDetail(s.id)}>
                      Détails
                    </button>
                    <button type="button" className="btn secondary btn-sm" onClick={() => { setEditRow({ ...s, level_id: s.level_id }); setEditOpen(true); }}>
                      Modifier
                    </button>
                    {isAdmin && (
                      <button type="button" className="btn secondary btn-sm" onClick={() => openWhatsApp(s.id)}>
                        WhatsApp
                      </button>
                    )}
                    <button type="button" className="btn secondary btn-sm" onClick={() => archiveStudent(s)}>
                      Archiver
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {addOpen && (
        <Modal wide title="Inscrire un élève" onClose={() => { setAddOpen(false); setAddForm(emptyAddForm()); setPaymentPreview(null); }}>
          <form onSubmit={submitEnrollment}>
            <h4 style={{ marginTop: 0 }}>Identité</h4>
            <div className="grid cols-2">
              <div className="field">
                <label>Nom complet *</label>
                <input value={addForm.full_name} onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })} required />
              </div>
              <div className="field">
                <label>Téléphone</label>
                <input value={addForm.student_phone} onChange={(e) => setAddForm({ ...addForm, student_phone: e.target.value })} />
              </div>
              <div className="field">
                <label>Cycle</label>
                <select value={addForm.cycle} onChange={(e) => setAddForm({ ...addForm, cycle: e.target.value, level_id: '', selectedSubjects: {} })}>
                  <option value="primaire">Primaire</option>
                  <option value="college">Collège</option>
                  <option value="lycee">Lycée</option>
                  <option value="independant">Cours indépendants</option>
                </select>
              </div>
              <div className="field">
                <label>Niveau / Filière *</label>
                <select value={addForm.level_id} onChange={(e) => setAddForm({ ...addForm, level_id: e.target.value, selectedSubjects: {} })} required>
                  <option value="">—</option>
                  {levels.filter((l) => l.cycle === addForm.cycle).map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Date d'inscription *</label>
                <input type="date" value={addForm.enrollment_date} onChange={(e) => setAddForm({ ...addForm, enrollment_date: e.target.value })} required />
              </div>
            </div>

            <h4>Matières</h4>
            {!addForm.level_id && <p className="muted">Choisissez un niveau pour afficher les matières.</p>}
            {addForm.level_id && subjectsLoading && <p className="muted">Chargement…</p>}
            {addForm.level_id && !subjectsLoading && subjects.length === 0 && (
              <p style={{ color: 'var(--danger)' }}>Aucune matière configurée pour ce niveau. Contactez l'administrateur.</p>
            )}
            <div className="subject-chips">
              {subjects.map((sub) => (
                <label key={sub.id} className={`subject-chip ${addForm.selectedSubjects[sub.id] ? 'active' : ''}`}>
                  <input type="checkbox" checked={!!addForm.selectedSubjects[sub.id]} onChange={() => toggleSubject(sub.id)} />
                  {sub.name}
                </label>
              ))}
            </div>

            <h4>Tarification</h4>
            {suggestedPackPrice && (
              <p className="muted" style={{ marginBottom: 8 }}>
                Référence pack {selectedCount} matière(s) : <strong>{suggestedPackPrice} DH</strong> (modifiable)
              </p>
            )}
            <div className="grid cols-2">
              <div className="field">
                <label>Prix mensuel total (DH) *</label>
                <input type="number" min="0" step="0.01" value={addForm.monthly_price} onChange={(e) => setAddForm({ ...addForm, monthly_price: e.target.value })} required />
              </div>
              {isAdmin && (
                <div className="field">
                  <label>Correction 1er paiement (admin)</label>
                  <input type="number" min="0" step="0.01" value={addForm.first_payment_override} onChange={(e) => setAddForm({ ...addForm, first_payment_override: e.target.value })} placeholder="Optionnel" />
                </div>
              )}
            </div>

            {paymentPreview && (
              <div className="card preview-box" style={{ marginTop: 12, boxShadow: 'none' }}>
                <strong>Aperçu avant validation</strong>
                <div className="preview-grid">
                  <div><span className="muted">Prix mensuel</span><br />{paymentPreview.monthlyPrice} DH</div>
                  <div><span className="muted">Règle appliquée</span><br />{paymentPreview.ruleLabel}</div>
                  <div><span className="muted">Montant à encaisser</span><br /><strong>{paymentPreview.amountDueToday} DH</strong></div>
                  <div><span className="muted">Mois couverts</span><br />{coveredMonthsLabel(paymentPreview)}</div>
                  <div><span className="muted">Prochaine échéance</span><br />{paymentPreview.nextDueDate}</div>
                </div>
              </div>
            )}

            <button type="submit" className="btn" style={{ marginTop: 16 }} disabled={submitting}>
              {submitting ? 'Inscription…' : "Valider l'inscription"}
            </button>
          </form>
        </Modal>
      )}

      {editOpen && editRow && (
        <Modal title="Modifier l'élève" onClose={() => setEditOpen(false)}>
          <form onSubmit={saveEdit}>
            <div className="field">
              <label>Nom complet</label>
              <input value={editRow.full_name} onChange={(e) => setEditRow({ ...editRow, full_name: e.target.value })} required />
            </div>
            <div className="field">
              <label>Téléphone</label>
              <input value={editRow.student_phone || ''} onChange={(e) => setEditRow({ ...editRow, student_phone: e.target.value })} />
            </div>
            <div className="field">
              <label>Cycle</label>
              <select value={editRow.cycle} onChange={(e) => setEditRow({ ...editRow, cycle: e.target.value, level_id: '' })}>
                <option value="primaire">Primaire</option>
                <option value="college">Collège</option>
                <option value="lycee">Lycée</option>
                <option value="independant">Cours indépendants</option>
              </select>
            </div>
            <div className="field">
              <label>Niveau</label>
              <select value={editRow.level_id} onChange={(e) => setEditRow({ ...editRow, level_id: Number(e.target.value) })} required>
                {levels.filter((l) => l.cycle === editRow.cycle).map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Statut</label>
              <select value={editRow.status} onChange={(e) => setEditRow({ ...editRow, status: e.target.value })}>
                <option value="active">Actif</option>
                <option value="suspendu">Suspendu</option>
                <option value="archive">Archivé</option>
              </select>
            </div>
            <button type="submit" className="btn">Enregistrer</button>
          </form>
        </Modal>
      )}

      {detail && (
        <Modal wide title={`Fiche — ${detail.student?.full_name}`} onClose={() => setDetail(null)}>
          <div className="detail-section">
            <h4>Identité</h4>
            <p><strong>Niveau :</strong> {detail.student?.level_name} · <strong>Tél :</strong> {detail.student?.student_phone || '—'}</p>
          </div>
          {(detail.subscriptions || []).map((sub) => (
            <div key={sub.id} className="card" style={{ marginBottom: 12, boxShadow: 'none' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <strong>Abonnement — {Number(sub.total_price).toFixed(0)} DH/mois</strong>
                <span className={`badge ${badgeClassForPayment(sub.payment_status)}`}>{PAY_LABEL[sub.payment_status]}</span>
              </div>
              <p className="muted">Prochaine échéance : {sub.due_date}</p>
              <h4>Matières</h4>
              <table className="table">
                <thead>
                  <tr>
                    <th>Matière</th>
                    {isAdmin && <th>Professeur</th>}
                    {isAdmin && <th>% prof</th>}
                    {isAdmin && <th>Part prof</th>}
                    {isAdmin && <th>Part école</th>}
                  </tr>
                </thead>
                <tbody>
                  {(sub.subject_lines || []).map((ln) => (
                    <tr key={ln.id}>
                      <td>{ln.subject_name}</td>
                      {isAdmin && <td>{ln.teacher_name || '—'}</td>}
                      {isAdmin && <td>{ln.teacher_percentage != null ? `${ln.teacher_percentage}%` : '—'}</td>}
                      {isAdmin && <td>{ln.teacher_amount != null ? `${Number(ln.teacher_amount).toFixed(0)} DH` : '—'}</td>}
                      {isAdmin && <td>{ln.school_amount != null ? `${Number(ln.school_amount).toFixed(0)} DH` : '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              <h4>Paiements</h4>
              <table className="table">
                <thead><tr><th>Date</th><th>Montant</th><th>Mode</th></tr></thead>
                <tbody>
                  {(sub.payments || []).map((p) => (
                    <tr key={p.id}><td>{p.payment_date}</td><td>{Number(p.amount).toFixed(0)} DH</td><td>{p.payment_method}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {isAdmin && detail.retargeting && (
            <div className="detail-section">
              <h4>Retargeting</h4>
              <p><strong>Matières actuelles :</strong> {detail.retargeting.currentSubjects?.map((s) => s.name).join(', ') || '—'}</p>
              {detail.retargeting.opportunities?.length > 0 && (
                <>
                  <p><strong>Opportunités :</strong></p>
                  <ul>{detail.retargeting.opportunities.map((o) => <li key={o.id}>+ {o.name} ({o.label})</li>)}</ul>
                  <button type="button" className="btn" onClick={() => openWhatsApp(detail.student.id)}>WhatsApp</button>
                </>
              )}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
