import React from 'react';
import { api, getToken, API_BASE } from '../../api/client';

async function download(path, filename) {
  const { isSupabaseMode } = await import('../../lib/supabase');
  if (isSupabaseMode) {
    try {
      await api(path);
    } catch (e) {
      alert(e.message || 'Téléchargement impossible');
    }
    return;
  }
  const res = await fetch(`${API_BASE}/api${path}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) {
    alert('Téléchargement impossible');
    return;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AdmReports({ embedded }) {
  return (
    <div>
      {!embedded && (
        <div className="topbar">
          <h2 style={{ margin: 0 }}>Rapports & exports Excel</h2>
        </div>
      )}
      <div className="card">
        <p style={{ color: 'var(--muted)' }}>Exports Excel (navigateur en mode Supabase, serveur en local).</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
          <button className="btn secondary" onClick={() => download('/reports/payments', 'gsm-paiements.xlsx')}>
            Paiements du mois
          </button>
          <button className="btn secondary" onClick={() => download('/reports/students-by-level', 'gsm-eleves.xlsx')}>
            Élèves par niveau
          </button>
          <button className="btn secondary" onClick={() => download('/reports/late', 'gsm-retards.xlsx')}>
            Retardataires
          </button>
        </div>
      </div>
    </div>
  );
}
