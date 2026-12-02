import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';

export default function AdmOpportunities() {
  const [rows, setRows] = useState([]);
  const [levels, setLevels] = useState([]);
  const [levelId, setLevelId] = useState('');
  const [contactStatus, setContactStatus] = useState('');
  const [err, setErr] = useState(null);

  async function load() {
    setErr(null);
    const qs = new URLSearchParams();
    if (levelId) qs.set('level_id', levelId);
    if (contactStatus) qs.set('contact_status', contactStatus);
    const d = await api('/retargeting?' + qs.toString());
    setRows(d.opportunities || []);
  }

  useEffect(() => {
    api('/levels').then((d) => setLevels(d.levels || [])).catch(() => {});
  }, []);

  useEffect(() => {
    load().catch((e) => setErr(e.message));
  }, [levelId, contactStatus]);

  async function whatsapp(studentId) {
    const d = await api(`/retargeting/student/${studentId}/whatsapp`);
    if (d.waUrl) {
      window.open(d.waUrl, '_blank');
      await api('/retargeting/contacts', {
        method: 'POST',
        body: { student_id: studentId, result: 'contacted', message_preview: d.message?.slice(0, 200) },
      });
      await load();
    }
  }

  return (
    <div>
      <div className="topbar">
        <div>
          <h2 style={{ margin: 0 }}>Opportunités</h2>
          <p className="muted" style={{ margin: '6px 0 0' }}>Élèves avec matières complémentaires possibles pour leur niveau.</p>
        </div>
      </div>

      <div className="card filters-bar" style={{ marginBottom: 16 }}>
        <select value={levelId} onChange={(e) => setLevelId(e.target.value)}>
          <option value="">Tous niveaux</option>
          {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <select value={contactStatus} onChange={(e) => setContactStatus(e.target.value)}>
          <option value="">Tous contacts</option>
          <option value="never">Jamais contacté</option>
          <option value="contacted">Déjà contacté</option>
        </select>
        <button type="button" className="btn secondary" onClick={() => load().catch(() => {})}>Actualiser</button>
      </div>

      {err && <div className="card toast-error">{err}</div>}

      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead>
            <tr>
              <th>Élève</th>
              <th>Niveau</th>
              <th>Matières suivies</th>
              <th>Matières manquantes</th>
              <th>Opportunités</th>
              <th>Téléphone</th>
              <th>Dernier contact</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={8} className="muted">Aucune opportunité trouvée.</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.student_id}>
                <td>{r.full_name}</td>
                <td>{r.level_name}</td>
                <td>{r.current_subjects}</td>
                <td>{r.missing_subjects}</td>
                <td><span className="badge warning">{r.opportunity_count}</span></td>
                <td>{r.phone || '—'}</td>
                <td>{r.last_contact || '—'}</td>
                <td>
                  <button type="button" className="btn btn-sm" onClick={() => whatsapp(r.student_id).catch((e) => setErr(e.message))}>
                    WhatsApp
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
