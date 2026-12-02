import React from 'react';
import { getToken } from '../../api/client';

const API_BASE = import.meta.env.DEV ? '' : 'http://127.0.0.1:6828';

async function download(path, filename) {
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
        <p style={{ color: 'var(--muted)' }}>Génération côté serveur (fichier .xlsx).</p>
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
