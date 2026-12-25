import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { HandCoins } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { formatMoney } from '../../utils/format';
import { formatDateFr } from '../../utils/whatsapp';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Avances aux profs : la secrétaire ou l'admin donne une avance à un prof.
 * L'avance est déduite automatiquement de son salaire du mois (« Déjà versé » / « Reste à verser »).
 */
export default function TeacherAdvancesBox({ month }) {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'SECRETAIRE';
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [okMsg, setOkMsg] = useState('');
  const [form, setForm] = useState({ teacher_id: '', amount: '', date: today(), note: '' });

  const load = useCallback(async () => {
    setErr(null);
    try {
      setData(await api(`/teacher-advances?month=${month}`));
    } catch (e) {
      setErr(e.message || 'Impossible de charger les avances.');
    }
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  const teachers = data?.teachers || [];
  const selected = useMemo(
    () => teachers.find((t) => Number(t.id) === Number(form.teacher_id)) || null,
    [teachers, form.teacher_id]
  );
  const amount = Number(form.amount || 0);
  const overRemaining = selected && amount > 0 && amount > Number(selected.remaining) + 0.009;

  async function save(e) {
    e.preventDefault();
    if (saving || !form.teacher_id || !(amount > 0)) return;
    if (overRemaining && !window.confirm(`L’avance (${formatMoney(amount)}) dépasse ce qui reste à verser à ${selected.name} ce mois (${formatMoney(selected.remaining)}). Continuer ?`)) return;
    setSaving(true);
    setErr(null);
    setOkMsg('');
    try {
      await api('/teacher-advances', {
        method: 'POST',
        body: { teacher_id: Number(form.teacher_id), amount, date: form.date, note: form.note.trim() },
      });
      setOkMsg(`Avance de ${formatMoney(amount)} enregistrée pour ${selected?.name || 'le prof'}. Elle est retirée de son salaire du mois.`);
      setForm({ teacher_id: '', amount: '', date: today(), note: '' });
      await load();
    } catch (ex) {
      setErr(ex.message || 'Impossible d’enregistrer l’avance.');
    } finally {
      setSaving(false);
    }
  }

  async function remove(row) {
    if (!window.confirm(`Annuler l’avance de ${formatMoney(row.amount)} à ${row.teacher_name} ?`)) return;
    setErr(null);
    setOkMsg('');
    try {
      await api(`/teacher-advances/${row.id}`, { method: 'DELETE' });
      await load();
    } catch (ex) {
      setErr(ex.message || 'Impossible d’annuler.');
    }
  }

  const rows = data?.advances || [];
  const canDelete = (row) =>
    user?.role === 'ADMIN' || (user?.role === 'SECRETAIRE' && row.mine && String(row.created_on || '').slice(0, 10) === today());

  return (
    <div className="card advances-card" style={{ marginTop: 16 }}>
      <div className="advances-head">
        <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="stat-icon tone-violet" aria-hidden="true">
            <HandCoins size={18} />
          </span>
          Avances aux profs
        </h3>
        <div className="advances-total">
          <span className="muted">Total du mois</span>
          <strong>{formatMoney(data?.total || 0)}</strong>
        </div>
      </div>
      <p className="muted" style={{ margin: '6px 0 12px' }}>
        L’avance est retirée automatiquement du salaire du prof pour ce mois (« Déjà versé » et « Reste à verser » sur sa fiche).
      </p>

      {err && <div className="alert error" role="alert">{err}</div>}
      {okMsg && <div className="alert success" role="status">{okMsg}</div>}

      {canWrite && (
        <form className="advances-form" onSubmit={save}>
          <div className="field">
            <label htmlFor="adv-teacher">Professeur</label>
            <select
              id="adv-teacher"
              value={form.teacher_id}
              onChange={(e) => setForm((f) => ({ ...f, teacher_id: e.target.value }))}
              required
            >
              <option value="">Choisir un prof…</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            {selected && (
              <small className="muted advances-hint">
                Salaire du mois {formatMoney(selected.salary)} · déjà versé {formatMoney(selected.paid)} ·{' '}
                <strong>reste {formatMoney(selected.remaining)}</strong>
              </small>
            )}
          </div>
          <div className="field">
            <label htmlFor="adv-amount">Montant (DH)</label>
            <input
              id="adv-amount"
              type="number"
              min="1"
              step="0.01"
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
              required
            />
            {overRemaining && <small style={{ color: '#b45309' }}>Plus que ce qui reste à lui verser ce mois.</small>}
          </div>
          <div className="field">
            <label htmlFor="adv-date">Date</label>
            <input
              id="adv-date"
              type="date"
              value={form.date}
              onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="adv-note">Note (optionnel)</label>
            <input
              id="adv-note"
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              placeholder="Ex. transport"
            />
          </div>
          <button type="submit" className="btn" disabled={saving || !form.teacher_id || !(amount > 0)}>
            {saving ? 'Enregistrement…' : 'Donner l’avance'}
          </button>
        </form>
      )}

      {rows.length === 0 ? (
        <div className="empty-state" style={{ padding: 18 }}>
          Aucune avance ce mois-ci.
        </div>
      ) : (
        <table className="table table-simple advances-table">
          <thead>
            <tr>
              <th>Professeur</th>
              <th>Montant</th>
              <th>Date</th>
              <th>Donnée par</th>
              <th>Note</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <strong>{row.teacher_name}</strong>
                </td>
                <td>{formatMoney(row.amount)}</td>
                <td>{formatDateFr(row.date)}</td>
                <td>
                  {row.created_by_role === 'ADMIN'
                    ? 'Administration'
                    : row.created_by_role === 'SECRETAIRE'
                      ? 'Secrétariat'
                      : row.created_by_name || '—'}
                </td>
                <td className="muted">{row.note || '—'}</td>
                <td>
                  {canDelete(row) && (
                    <button
                      type="button"
                      className="btn danger-outline btn-sm"
                      onClick={() => remove(row)}
                      aria-label={`Annuler l’avance de ${row.teacher_name}`}
                      title="Annuler cette avance"
                    >
                      <span className="adv-cancel-txt">Annuler</span>
                      <span className="adv-cancel-x" aria-hidden="true">✕</span>
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
