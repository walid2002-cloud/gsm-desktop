import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import MonthPicker from '../../components/shared/MonthPicker';
import LoadError from '../../components/shared/LoadError';
import { formatMoneyExact } from '../../utils/format';
import { parseAmountExpression } from '../../logic/studentEdit';

export default function CaissePage() {
  const { user } = useAuth();
  const readOnly = user?.role === 'ASSOCIE';
  const isAdmin = user?.role === 'ADMIN';

  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [teachers, setTeachers] = useState([]);
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [entreeExpr, setEntreeExpr] = useState('');
  const [remiseExpr, setRemiseExpr] = useState('');
  const [note, setNote] = useState('');
  const [avances, setAvances] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    setErr(null);
    const [cRes, tRes] = await Promise.all([
      api(`/caisse?month=${encodeURIComponent(month)}`),
      api('/profs-suivi?month=' + encodeURIComponent(month)).catch(() => ({ cards: [] })),
    ]);
    setData(cRes);
    setTeachers((tRes.cards || []).map((c) => ({ id: c.teacher_id, name: c.teacher_name })));
  }, [month]);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Impossible de charger la caisse.'));
  }, [load]);

  const entreeVal = parseAmountExpression(entreeExpr);
  const remiseVal = parseAmountExpression(remiseExpr);
  const avancesVal = avances.reduce((acc, a) => acc + (parseAmountExpression(a.amount) || 0), 0);
  const liveBalance = (Number.isFinite(entreeVal) ? entreeVal : 0) - (Number.isFinite(remiseVal) ? remiseVal : 0) - avancesVal;

  function addAvanceRow() {
    setAvances((prev) => [...prev, { teacher_id: '', amount: '' }]);
  }

  async function saveClosure(e) {
    e.preventDefault();
    if (readOnly || busy) return;
    setErr(null);
    setMsg(null);
    const today = new Date().toISOString().slice(0, 10);
    if (entryDate > today) return setErr('La date ne peut pas être dans le futur.');

    const entries = [];
    if (Number.isFinite(entreeVal) && entreeVal > 0) {
      entries.push({ entry_date: entryDate, entry_type: 'entree', amount: entreeVal, note });
    }
    if (Number.isFinite(remiseVal) && remiseVal > 0) {
      entries.push({ entry_date: entryDate, entry_type: 'remise', amount: remiseVal, note });
    }
    for (const a of avances) {
      const v = parseAmountExpression(a.amount);
      if (Number.isFinite(v) && v > 0) {
        entries.push({
          entry_date: entryDate,
          entry_type: 'avance',
          amount: v,
          teacher_id: a.teacher_id ? Number(a.teacher_id) : null,
          note,
        });
      }
    }
    if (!entries.length) return setErr('Saisissez au moins un montant valide.');

    setBusy(true);
    try {
      await api('/caisse', { method: 'POST', body: { entries } });
      setEntreeExpr('');
      setRemiseExpr('');
      setNote('');
      setAvances([]);
      setMsg('Clôture du jour enregistrée.');
      await load();
    } catch (ex) {
      setErr(ex.message || 'Impossible d’enregistrer la caisse.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmEntry(id) {
    try {
      await api(`/caisse/${id}/confirm`, { method: 'POST' });
      await load();
    } catch (ex) {
      setErr(ex.message);
    }
  }

  async function deleteEntry(id) {
    if (!window.confirm('Confirmer la suppression de cette saisie de caisse ?')) return;
    try {
      await api(`/caisse/${id}`, { method: 'DELETE' });
      await load();
    } catch (ex) {
      setErr(ex.message);
    }
  }

  const s = data?.summary;

  return (
    <div>
      <div className="topbar" style={{ marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0 }}>Caisse du jour</h2>
          <p className="muted page-subtitle" style={{ margin: 0 }}>
            Entrées du jour, remises direction, avances aux professeurs. Les frais d’inscription (50 DH) apparaissent
            séparément et sont comptés une seule fois dans le total du centre.
          </p>
        </div>
        <MonthPicker month={month} onChange={setMonth} />
      </div>

      {err && <LoadError message={err} onRetry={load} />}
      {msg && <div className="toast-success" style={{ marginBottom: 12 }}>{msg}</div>}
      {data?.migrationPending && (
        <div className="card" style={{ borderColor: '#d97706', marginBottom: 14, padding: 12 }}>
          Table Caisse en attente de la migration SQL v3 (`20261210000001_gsm_v3_features.sql`).
        </div>
      )}

      {s && (
        <div className="grid cols-4 kpi-row" style={{ marginBottom: 16 }}>
          <div className="card stat">
            <div className="label">Entrées manuelles</div>
            <div className="value">{formatMoneyExact(s.entrees)}</div>
          </div>
          <div className="card stat">
            <div className="label">Frais d’inscription ({s.registration_fees_count})</div>
            <div className="value">{formatMoneyExact(s.registration_fees_total)}</div>
          </div>
          <div className="card stat">
            <div className="label">Remises + Avances</div>
            <div className="value">{formatMoneyExact((s.remises || 0) + (s.avances || 0))}</div>
          </div>
          <div className="card stat stat-hero">
            <div className="label">Reste en caisse</div>
            <div className="value">{formatMoneyExact(s.reste_en_caisse)}</div>
          </div>
        </div>
      )}

      {!readOnly && (
        <form className="card" style={{ padding: 16, marginBottom: 16 }} onSubmit={saveClosure}>
          <h3 style={{ marginTop: 0 }}>Clôture du jour</h3>
          <div className="grid cols-3">
            <div className="field">
              <label>Date</label>
              <input
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Entrées du jour (ex. 1200+350)</label>
              <input value={entreeExpr} onChange={(e) => setEntreeExpr(e.target.value)} placeholder="0" />
            </div>
            <div className="field">
              <label>Remis à la direction (DH)</label>
              <input value={remiseExpr} onChange={(e) => setRemiseExpr(e.target.value)} placeholder="0" />
            </div>
          </div>

          <div className="field">
            <label>Avances aux professeurs</label>
            {avances.map((a, idx) => (
              <div key={idx} className="action-group" style={{ marginBottom: 8 }}>
                <select
                  value={a.teacher_id}
                  onChange={(e) =>
                    setAvances((prev) => prev.map((x, i) => (i === idx ? { ...x, teacher_id: e.target.value } : x)))
                  }
                >
                  <option value="">— Professeur —</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <input
                  value={a.amount}
                  onChange={(e) =>
                    setAvances((prev) => prev.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))
                  }
                  placeholder="Montant DH"
                />
                <button
                  type="button"
                  className="btn secondary btn-sm"
                  onClick={() => setAvances((prev) => prev.filter((_, i) => i !== idx))}
                >
                  Retirer
                </button>
              </div>
            ))}
            <button type="button" className="btn secondary btn-sm" onClick={addAvanceRow}>
              + Ajouter une avance
            </button>
          </div>

          <div className="field">
            <label>Remarque</label>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optionnel" />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ fontWeight: 700, color: liveBalance < 0 ? '#dc2626' : undefined }}>
              Reste calculé sur cette saisie : {formatMoneyExact(liveBalance)}
            </div>
            <button type="submit" className="btn" disabled={busy}>
              {busy ? 'Enregistrement…' : 'Enregistrer la clôture'}
            </button>
          </div>
        </form>
      )}

      <div className="card table-card">
        <table className="table table-simple">
          <thead>
            <tr>
              <th>Date</th>
              <th>Mouvement</th>
              <th style={{ textAlign: 'right' }}>Montant</th>
              <th>Remarque</th>
              <th>Validation</th>
              {!readOnly && <th>Action</th>}
            </tr>
          </thead>
          <tbody>
            {(data?.entries || []).length === 0 && (
              <tr>
                <td colSpan={readOnly ? 5 : 6} className="empty-state">
                  Aucune saisie de caisse pour ce mois.
                </td>
              </tr>
            )}
            {(data?.entries || []).map((e) => (
              <tr key={e.id}>
                <td>{e.entry_date}</td>
                <td>
                  {e.entry_type === 'entree' ? 'Entrée' : e.entry_type === 'remise' ? 'Remise direction' : 'Avance prof'}
                </td>
                <td style={{ textAlign: 'right' }}>{formatMoneyExact(e.amount)}</td>
                <td>{e.note || '—'}</td>
                <td>
                  {e.entry_type === 'remise' ? (
                    e.confirmed_at ? (
                      <span className="badge ok">Reçu ✓</span>
                    ) : isAdmin ? (
                      <button type="button" className="btn btn-sm" onClick={() => confirmEntry(e.id)}>
                        Confirmer reçu
                      </button>
                    ) : (
                      <span className="badge warning">En attente</span>
                    )
                  ) : (
                    '—'
                  )}
                </td>
                {!readOnly && (
                  <td>
                    <button type="button" className="btn danger-outline btn-sm" onClick={() => deleteEntry(e.id)}>
                      Supprimer
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
