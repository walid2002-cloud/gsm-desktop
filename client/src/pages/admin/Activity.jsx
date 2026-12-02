import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';

export default function AdmActivity({ embedded }) {
  const [rows, setRows] = useState([]);

  useEffect(() => {
    api('/activity')
      .then((d) => setRows(d.logs || []))
      .catch(() => {});
  }, []);

  return (
    <div>
      {!embedded && (
      <div className="topbar">
        <h2 style={{ margin: 0 }}>Historique des actions</h2>
      </div>
      )}
      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Utilisateur</th>
              <th>Action</th>
              <th>Détail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.created_at}</td>
                <td>{r.user_name || r.username || '—'}</td>
                <td>{r.action}</td>
                <td style={{ maxWidth: 360, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {r.details}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
