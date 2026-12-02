import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { levelsGroupedForSelect } from '../../utils/cycles';

export default function AdmSubjects({ embedded }) {
  const [levels, setLevels] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [link, setLink] = useState({ level_id: '', subject_id: '' });
  const [pricing, setPricing] = useState({ pack1: '', pack2: '', pack3: '' });

  async function load() {
    const [lv, sb, st] = await Promise.all([api('/levels'), api('/subjects'), api('/settings')]);
    setLevels(lv.levels || []);
    setSubjects(sb.subjects || []);
    const map = Object.fromEntries((st.settings || []).map((x) => [x.key, x.value]));
    setPricing({
      pack1: map['pricing.pack1'] || '',
      pack2: map['pricing.pack2'] || '',
      pack3: map['pricing.pack3'] || '',
    });
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function savePricing(e) {
    e.preventDefault();
    await api('/settings', { method: 'PUT', body: { key: 'pricing.pack1', value: pricing.pack1 } });
    await api('/settings', { method: 'PUT', body: { key: 'pricing.pack2', value: pricing.pack2 } });
    await api('/settings', { method: 'PUT', body: { key: 'pricing.pack3', value: pricing.pack3 } });
    alert('Tarifs enregistrés');
  }

  async function linkSubject(e) {
    e.preventDefault();
    await api('/subjects/link-level', {
      method: 'POST',
      body: { level_id: Number(link.level_id), subject_id: Number(link.subject_id) },
    });
    alert('Lien créé');
  }

  return (
    <div>
      {!embedded && (
      <div className="topbar">
        <h2 style={{ margin: 0 }}>Matières, niveaux & tarifs packs</h2>
      </div>
      )}
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', alignItems: 'start' }}>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Associer matière ↔ niveau</h3>
          <form onSubmit={linkSubject}>
            <div className="field">
              <label>Niveau</label>
              <select value={link.level_id} onChange={(e) => setLink({ ...link, level_id: e.target.value })} required>
                <option value="">—</option>
                {levelsGroupedForSelect(levels).map((g) => (
                  <optgroup key={g.cycle} label={g.label}>
                    {g.levels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Matière</label>
              <select value={link.subject_id} onChange={(e) => setLink({ ...link, subject_id: e.target.value })} required>
                <option value="">—</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <button className="btn">Lier</button>
          </form>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Prix packs (DH) — références pour la secrétaire</h3>
          <form onSubmit={savePricing}>
            <div className="field">
              <label>1 matière</label>
              <input value={pricing.pack1} onChange={(e) => setPricing({ ...pricing, pack1: e.target.value })} />
            </div>
            <div className="field">
              <label>2 matières</label>
              <input value={pricing.pack2} onChange={(e) => setPricing({ ...pricing, pack2: e.target.value })} />
            </div>
            <div className="field">
              <label>3 matières</label>
              <input value={pricing.pack3} onChange={(e) => setPricing({ ...pricing, pack3: e.target.value })} />
            </div>
            <button className="btn">Enregistrer</button>
          </form>
        </div>
      </div>
    </div>
  );
}
