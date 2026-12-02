import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';

export default function AdmPayments({ embedded }) {
  const [rows, setRows] = useState([]);

  useEffect(() => {
    api('/payments').then((d) => setRows(d.payments || []));
  }, []);

  return (
    <div>
      {!embedded && (
      <div className="topbar">
        <h2 style={{ margin: 0 }}>Tous les paiements</h2>
      </div>
      )}
      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Élève</th>
              <th>Montant</th>
              <th>Reste après</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td>{p.payment_date}</td>
                <td>{p.student_name}</td>
                <td>{p.amount} DH</td>
                <td>{p.remaining_after} DH</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
