import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';

export default function FormulasSettingsTab() {
  const [formulas, setFormulas] = useState([]);
  const [values, setValues] = useState({});
  const [associates, setAssociates] = useState([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    api('/settings/formulas')
      .then((res) => {
        setFormulas(res.formulas || []);
        const v = {};
        for (const f of res.formulas || []) {
          v[f.code] = f.price != null ? String(f.price) : '';
        }
        setValues(v);
        setAssociates(res.associates || []);
      })
      .catch((e) => setErr(e.message || 'Impossible de charger les tarifs.'));
  }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      await api('/settings/formulas', {
        method: 'PUT',
        body: {
          formulas: values,
          associates: associates.filter((a) => String(a.name || '').trim()),
        },
      });
      setMsg('Tarifs des formules et répartition enregistrés.');
    } catch (ex) {
      setErr(ex.message || 'Impossible d’enregistrer.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="card" style={{ padding: 16 }}>
      <h3 style={{ marginTop: 0 }}>Formules Primaire, Communication & Français</h3>
      <p className="muted">
        Définissez le prix mensuel de chaque formule. Si un tarif reste vide, aucun encaissement automatique ne sera
        généré pour cette formule.
      </p>

      {msg && <div className="toast-success" style={{ marginBottom: 12 }}>{msg}</div>}
      {err && <div className="toast-error" style={{ marginBottom: 12 }}>{err}</div>}

      <div className="grid cols-2" style={{ gap: 12, marginBottom: 18 }}>
        {formulas.map((f) => (
          <div key={f.code} className="field">
            <label>
              {f.label} ({f.components.join(' + ')})
            </label>
            <input
              type="number"
              min="0"
              step="1"
              placeholder="À renseigner (DH)"
              value={values[f.code] ?? ''}
              onChange={(e) => setValues((prev) => ({ ...prev, [f.code]: e.target.value }))}
            />
          </div>
        ))}
      </div>

      <h3>Répartition des associés (Bilan)</h3>
      <p className="muted">Nom et pourcentage du net du centre pour l’onglet Bilan.</p>
      {associates.map((a, idx) => (
        <div key={idx} className="action-group" style={{ marginBottom: 8 }}>
          <input
            placeholder="Nom de l’associé"
            value={a.name || ''}
            onChange={(e) =>
              setAssociates((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
            }
          />
          <input
            type="number"
            min="0"
            max="100"
            step="0.5"
            placeholder="%"
            style={{ width: 100 }}
            value={a.percentage ?? ''}
            onChange={(e) =>
              setAssociates((prev) =>
                prev.map((x, i) => (i === idx ? { ...x, percentage: Number(e.target.value) } : x))
              )
            }
          />
          <button
            type="button"
            className="btn secondary btn-sm"
            onClick={() => setAssociates((prev) => prev.filter((_, i) => i !== idx))}
          >
            Retirer
          </button>
        </div>
      ))}
      <div className="action-group" style={{ marginTop: 10, justifyContent: 'space-between' }}>
        <button
          type="button"
          className="btn secondary btn-sm"
          onClick={() => setAssociates((prev) => [...prev, { name: '', percentage: 0 }])}
        >
          + Ajouter un associé
        </button>
        <button type="submit" className="btn" disabled={saving}>
          {saving ? 'Enregistrement…' : 'Enregistrer les réglages'}
        </button>
      </div>
    </form>
  );
}
