import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';

const PAY_LABEL = {
  paye: 'Payé',
  partiel: 'Partiellement payé',
  non_paye: 'Non payé',
};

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
          width: wide ? 'min(900px, 100%)' : 'min(480px, 100%)',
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

export default function AdmTeacherPay({ embedded }) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);

  const [periodStart, setPeriodStart] = useState(monthStart);
  const [periodEnd, setPeriodEnd] = useState(today);
  const [teacherId, setTeacherId] = useState('');
  const [levelId, setLevelId] = useState('');
  const [subjectId, setSubjectId] = useState('');

  const [rows, setRows] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [levels, setLevels] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const [detail, setDetail] = useState(null);

  const [form, setForm] = useState({
    teacher_id: '',
    amount: '',
    period_start: monthStart,
    period_end: today,
    status: 'paye',
    notes: '',
    confirm_overpay: false,
  });

  const qs = useMemo(() => {
    const p = new URLSearchParams({
      period_start: periodStart,
      period_end: periodEnd,
    });
    if (teacherId) p.set('teacher_id', teacherId);
    if (levelId) p.set('level_id', levelId);
    if (subjectId) p.set('subject_id', subjectId);
    return p.toString();
  }, [periodStart, periodEnd, teacherId, levelId, subjectId]);

  async function loadMeta() {
    const [t, l, s] = await Promise.all([api('/teachers/for-select'), api('/levels'), api('/subjects')]);
    setTeachers(t.teachers || []);
    setLevels(l.levels || []);
    setSubjects(s.subjects || []);
  }

  async function loadSynthesis() {
    setErr(null);
    const d = await api('/teacher-payments/synthesis?' + qs);
    setRows(d.rows || []);
  }

  useEffect(() => {
    loadMeta().catch(() => {});
  }, []);

  useEffect(() => {
    loadSynthesis().catch((e) => setErr(e.message || 'Erreur synthèse'));
  }, [qs]);

  async function openDetail(row) {
    setErr(null);
    try {
      const d = await api(
        '/teacher-payments/synthesis-detail?' +
          new URLSearchParams({
            period_start: periodStart,
            period_end: periodEnd,
            teacher_id: String(row.teacher_id),
            subject_id: String(row.subject_id),
            level_id: String(row.level_id),
          }).toString()
      );
      setDetail(d);
    } catch (e) {
      setErr(e.message || 'Erreur détail');
    }
  }

  async function savePayment(e) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await api('/teacher-payments', {
        method: 'POST',
        body: {
          teacher_id: Number(form.teacher_id),
          amount: Number(form.amount),
          period_start: form.period_start,
          period_end: form.period_end,
          status: form.status,
          notes: form.notes || null,
          confirm_overpay: form.confirm_overpay,
        },
      });
      setMsg('Versement enregistré.');
      setForm((f) => ({ ...f, amount: '', confirm_overpay: false }));
      await loadSynthesis();
    } catch (e) {
      if (e.data?.code === 'OVERPAY_CONFIRM') {
        setErr(
          `${e.message} (solde restant indicatif : ${Number(e.data.balance).toFixed(2)} DH). Cochez la confirmation pour forcer.`
        );
      } else {
        setErr(e.message || 'Erreur');
      }
    }
  }

  return (
    <div>
      {!embedded && (
      <div className="topbar">
        <h2 style={{ margin: 0 }}>Paiement des professeurs</h2>
      </div>
      )}

      {msg && (
        <div className="card" style={{ marginBottom: 12, borderColor: 'var(--success)', background: '#f0fdf4' }}>
          {msg}
        </div>
      )}
      {err && (
        <div className="card" style={{ marginBottom: 12, borderColor: 'var(--danger)', background: '#fef2f2' }}>
          {err}
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Filtres</h3>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
          <div className="field">
            <label>Période début</label>
            <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
          </div>
          <div className="field">
            <label>Période fin</label>
            <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
          </div>
          <div className="field">
            <label>Professeur</label>
            <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              <option value="">Tous</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Niveau</label>
            <select value={levelId} onChange={(e) => setLevelId(e.target.value)}>
              <option value="">Tous</option>
              {levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Matière</label>
            <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              <option value="">Toutes</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button type="button" className="btn secondary" onClick={() => loadSynthesis().catch(() => {})}>
          Actualiser
        </button>
      </div>

      <div className="card" style={{ marginBottom: 16, overflowX: 'auto' }}>
        <h3 style={{ marginTop: 0 }}>Synthèse période</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Professeur</th>
              <th>Matière</th>
              <th>Niveau</th>
              <th>Élèves</th>
              <th>Total matière</th>
              <th>% prof (moy.)</th>
              <th>Salaire calculé</th>
              <th>Déjà versé</th>
              <th>Solde</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.teacher_id}-${r.subject_id}-${r.level_id}`}>
                <td>{r.teacher_name}</td>
                <td>{r.subject_name}</td>
                <td>{r.level_name}</td>
                <td>{r.student_count}</td>
                <td>{Number(r.total_subject_amount).toFixed(2)} DH</td>
                <td>{Number(r.teacher_percentage).toFixed(1)}%</td>
                <td>{Number(r.salary_calculated).toFixed(2)} DH</td>
                <td>{Number(r.paid_out).toFixed(2)} DH</td>
                <td>
                  <span className={r.balance > 0.02 ? 'badge warning' : 'badge success'}>{Number(r.balance).toFixed(2)} DH</span>
                </td>
                <td>
                  <button type="button" className="btn secondary" style={{ padding: '6px 10px' }} onClick={() => openDetail(r)}>
                    Voir détails
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Enregistrer un versement</h3>
        <form onSubmit={savePayment} className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
          <div className="field">
            <label>Professeur</label>
            <select value={form.teacher_id} onChange={(e) => setForm({ ...form, teacher_id: e.target.value })} required>
              <option value="">—</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Montant versé (DH)</label>
            <input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
          </div>
          <div className="field">
            <label>Période début</label>
            <input type="date" value={form.period_start} onChange={(e) => setForm({ ...form, period_start: e.target.value })} required />
          </div>
          <div className="field">
            <label>Période fin</label>
            <input type="date" value={form.period_end} onChange={(e) => setForm({ ...form, period_end: e.target.value })} required />
          </div>
          <div className="field">
            <label>Statut</label>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="paye">Payé</option>
              <option value="partiel">Partiellement payé</option>
              <option value="non_paye">Non payé</option>
            </select>
          </div>
          <div className="field">
            <label>Notes</label>
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="field" style={{ gridColumn: '1 / -1', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              id="confirm_overpay"
              checked={form.confirm_overpay}
              onChange={(e) => setForm({ ...form, confirm_overpay: e.target.checked })}
            />
            <label htmlFor="confirm_overpay" style={{ margin: 0 }}>
              J’accepte d’enregistrer un montant supérieur au solde calculé (cas exceptionnel).
            </label>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <button type="submit" className="btn">
              Enregistrer
            </button>
          </div>
        </form>
      </div>

      {detail && (
        <Modal
          wide
          title={`Détail — ${detail.teacher_name} · ${detail.subject_name} · ${detail.level_name}`}
          onClose={() => setDetail(null)}
        >
          <p style={{ marginTop: 0, color: 'var(--muted)' }}>
            Période {detail.period_start} → {detail.period_end}
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Élève</th>
                <th>Date paiement</th>
                <th>Montant matière (ventilé)</th>
                <th>% prof</th>
                <th>Part prof</th>
              </tr>
            </thead>
            <tbody>
              {(detail.lines || []).map((ln, i) => (
                <tr key={`${ln.payment_id}-${i}`}>
                  <td>{ln.student_name}</td>
                  <td>{ln.payment_date}</td>
                  <td>{Number(ln.amount_subject_pool).toFixed(2)} DH</td>
                  <td>{Number(ln.teacher_percentage).toFixed(1)}%</td>
                  <td>{Number(ln.teacher_share).toFixed(2)} DH</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: 12, fontWeight: 700 }}>
            Total matière (période) : {Number(detail.total_subject_pool).toFixed(2)} DH — Salaire calculé :{' '}
            {Number(detail.total_salary).toFixed(2)} DH
          </div>
        </Modal>
      )}
    </div>
  );
}
