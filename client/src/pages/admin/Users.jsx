import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';

export default function AdmUsers({ embedded }) {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ name: '', username: '', password: '', role: 'SECRETAIRE' });
  const [err, setErr] = useState('');

  async function load() {
    const d = await api('/users');
    setRows(d.users || []);
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function create(e) {
    e.preventDefault();
    setErr('');
    try {
      await api('/users', { method: 'POST', body: form });
      setForm({ name: '', username: '', password: '', role: 'SECRETAIRE' });
      await load();
    } catch (error) {
      setErr(error.message || 'Création impossible');
    }
  }

  async function toggle(u) {
    const next = u.status === 'active' ? 'disabled' : 'active';
    await api('/users/' + u.id, { method: 'PATCH', body: { status: next } });
    await load();
  }

  return (
    <div>
      {!embedded && (
      <div className="topbar">
        <h2 style={{ margin: 0 }}>Comptes utilisateurs</h2>
      </div>
      )}
      <div className="grid" style={{ gridTemplateColumns: '1.1fr 0.9fr', alignItems: 'start' }}>
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Identifiant</th>
                <th>Rôle</th>
                <th>Statut</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td>{u.username}</td>
                  <td>{{ ADMIN: 'Administrateur', SECRETAIRE: 'Secrétaire', ASSOCIE: 'Associé', PROPRIETAIRE: 'Propriétaire' }[u.role] || u.role}</td>
                  <td>{u.status}</td>
                  <td>
                    {['SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE'].includes(u.role) && (
                      <button className="btn secondary" type="button" onClick={() => toggle(u)}>
                        {u.status === 'active' ? 'Désactiver' : 'Activer'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Créer un compte</h3>
          {err && <p className="toast-error">{err}</p>}
          <form onSubmit={create}>
            <div className="field">
              <label>Nom affiché</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div className="field">
              <label>Nom d’utilisateur</label>
              <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
            </div>
            <div className="field">
              <label>Mot de passe</label>
              <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            </div>
            <div className="field">
              <label>Rôle</label>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="SECRETAIRE">Secrétaire</option>
                <option value="ASSOCIE">Associé (lecture seule)</option>
                <option value="PROPRIETAIRE">Propriétaire (tableau de bord seulement)</option>
              </select>
            </div>
            <button className="btn">Créer</button>
          </form>
        </div>
      </div>
    </div>
  );
}
