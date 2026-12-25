import { Plus, Receipt, Wallet } from 'lucide-react';
import StatCard from '../../components/ui/StatCard';
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import MonthPicker from '../../components/shared/MonthPicker';
import LoadError from '../../components/shared/LoadError';
import { formatMoney } from '../../utils/format';
import { formatDateFr } from '../../utils/whatsapp';
import { useLivePolling } from '../../hooks/useLivePolling';
import TeacherAdvancesBox from '../../components/shared/TeacherAdvancesBox';

const emptyForm = () => ({
  name: '',
  amount: '',
  charge_date: new Date().toISOString().slice(0, 10),
  notes: '',
});

export default function ChargesPage({ embedded }) {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setErr(null);
    const d = await api(`/charges?month=${month}`);
    setData(d);
  }, [month]);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Impossible de charger les charges.'));
  }, [load]);

  useLivePolling(load, 5000);

  function setField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function startEdit(row) {
    setEditingId(row.id);
    setForm({
      name: row.name || '',
      amount: String(row.amount ?? ''),
      charge_date: (row.charge_date || '').slice(0, 10),
      notes: row.notes || '',
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(emptyForm());
  }

  async function save(e) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErr(null);
    try {
      const body = {
        name: form.name.trim(),
        amount: Number(form.amount),
        charge_date: form.charge_date,
        notes: form.notes.trim(),
      };
      if (editingId) await api(`/charges/${editingId}`, { method: 'PATCH', body });
      else await api('/charges', { method: 'POST', body });
      cancelEdit();
      await load();
    } catch (ex) {
      setErr(ex.message || 'Impossible d’enregistrer la charge.');
    } finally {
      setSaving(false);
    }
  }

  async function remove(row) {
    if (!window.confirm(`Supprimer « ${row.name} » (${formatMoney(row.amount)}) ?`)) return;
    setErr(null);
    try {
      await api(`/charges/${row.id}`, { method: 'DELETE' });
      if (editingId === row.id) cancelEdit();
      await load();
    } catch (ex) {
      setErr(ex.message || 'Impossible de supprimer.');
    }
  }

  const rows = data?.charges || [];

  return (
    <div>
      {!embedded && (
        <div className="topbar">
          <div>
            <h2>Case des charges</h2>
            <p className="muted page-subtitle">
              Nom et prix. La liste est partagée : secrétariat et administration voient les mêmes charges.
            </p>
          </div>
          <MonthPicker month={month} onChange={setMonth} />
        </div>
      )}

      {embedded && (
        <div className="topbar" style={{ marginBottom: 12 }}>
          <p className="muted page-subtitle" style={{ margin: 0 }}>
            Notez ici les dépenses du centre (loyer, électricité, fournitures…).
          </p>
          <MonthPicker month={month} onChange={setMonth} />
        </div>
      )}

      {err && <LoadError message={err} onRetry={() => load().catch((e) => setErr(e.message))} />}

      <div className="charges-layout">
        <form className="card charges-form" onSubmit={save}>
          <h3>
            <span className="stat-icon tone-violet" aria-hidden="true">
              <Plus size={18} />
            </span>
            {editingId ? 'Modifier la charge' : 'Nouvelle charge'}
          </h3>
          <div className="charges-quick">
            {['Loyer', 'Électricité', 'Eau', 'Internet', 'Fournitures', 'Ménage'].map((n) => (
              <button
                key={n}
                type="button"
                className={`chip-stat${form.name === n ? ' ok' : ''}`}
                onClick={() => setField('name', n)}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="charge-name">Nom</label>
            <input
              id="charge-name"
              value={form.name}
              onChange={(e) => setField('name', e.target.value)}
              placeholder="Ex. Loyer, électricité, cahiers…"
              required
            />
          </div>
          <div className="grid cols-2" style={{ gap: 12 }}>
            <div className="field">
              <label htmlFor="charge-amount">Prix (DH)</label>
              <input
                id="charge-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={form.amount}
                onChange={(e) => setField('amount', e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="charge-date">Date</label>
              <input
                id="charge-date"
                type="date"
                value={form.charge_date}
                onChange={(e) => setField('charge_date', e.target.value)}
                required
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="charge-notes">Note (optionnel)</label>
            <input id="charge-notes" value={form.notes} onChange={(e) => setField('notes', e.target.value)} placeholder="Précision" />
          </div>
          <div className="action-group">
            <button type="submit" className="btn btn-block" disabled={saving}>
              {saving ? 'Enregistrement…' : editingId ? 'Enregistrer' : 'Ajouter la charge'}
            </button>
            {editingId && (
              <button type="button" className="btn secondary" onClick={cancelEdit}>
                Annuler
              </button>
            )}
          </div>
        </form>

        <div className="charges-main">
          <div className="grid cols-2 kpi-row">
            <StatCard icon={Wallet} tone="amber" label="Total du mois" value={data?.total} format={formatMoney} loading={!data && !err} />
            <StatCard icon={Receipt} tone="blue" label="Nombre de charges" value={data?.count ?? 0} loading={!data && !err} />
          </div>

      <div className="card table-card">
        {rows.length === 0 ? (
          <div className="empty-state charges-empty">
            <Receipt size={28} />
            <strong>Aucune charge ce mois-ci</strong>
            <span>Ajoutez le loyer, l’électricité ou les fournitures avec le formulaire.</span>
          </div>
        ) : (
          <table className="table table-simple">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Prix</th>
                <th>Date</th>
                <th>Saisi par</th>
                <th>Note</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <strong>{row.name}</strong>
                  </td>
                  <td>{formatMoney(row.amount)}</td>
                  <td>{formatDateFr(row.charge_date)}</td>
                  <td>
                    {row.created_by_role === 'ADMIN'
                      ? 'Administration'
                      : row.created_by_role === 'SECRETAIRE'
                        ? 'Secrétariat'
                        : row.created_by_name || '—'}
                  </td>
                  <td className="muted">{row.notes || '—'}</td>
                  <td>
                    <div className="action-group">
                      <button type="button" className="btn secondary btn-sm" onClick={() => startEdit(row)}>
                        Modifier
                      </button>
                      <button type="button" className="btn danger-outline btn-sm" onClick={() => remove(row)}>
                        Supprimer
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
        </div>
      </div>
      <TeacherAdvancesBox month={month} />
    </div>
  );
}
