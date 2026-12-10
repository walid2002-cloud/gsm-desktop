import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';
import LoadError from '../../components/shared/LoadError';
import { formatMoneyExact } from '../../utils/format';
import { formatMonthFr } from '../../logic/profsOverview';

export default function ComparaisonPage() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    api('/comparaison')
      .then(setData)
      .catch((e) => setErr(e.message || 'Impossible de charger la comparaison.'));
  }, []);

  const rows = data?.months || [];
  const first = rows[0];
  const last = rows[rows.length - 1];
  const currentMonth = new Date().toISOString().slice(0, 7);

  return (
    <div>
      {err && <LoadError message={err} onRetry={() => api('/comparaison').then(setData)} />}

      {rows.length >= 2 && (
        <div className="card" style={{ padding: 14, marginBottom: 14 }}>
          <strong>Synthèse ({formatMonthFr(first.month)} → {formatMonthFr(last.month)}) :</strong>{' '}
          {last.paid_students - first.paid_students >= 0 ? '+' : ''}
          {last.paid_students - first.paid_students} élèves payés ·{' '}
          {last.net - first.net >= 0 ? '+' : ''}
          {formatMoneyExact(last.net - first.net)} de net.
        </div>
      )}

      <div className="card table-card">
        <table className="table table-simple">
          <thead>
            <tr>
              <th>Mois</th>
              <th style={{ textAlign: 'right' }}>Élèves payés</th>
              <th style={{ textAlign: 'right' }}>Recettes cours</th>
              <th style={{ textAlign: 'right' }}>Frais inscr.</th>
              <th style={{ textAlign: 'right' }}>Salaires profs</th>
              <th style={{ textAlign: 'right' }}>Charges</th>
              <th style={{ textAlign: 'right' }}>Net du centre</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="empty-state">
                  Aucune donnée mensuelle disponible.
                </td>
              </tr>
            )}
            {rows.map((r, i) => {
              const prev = i > 0 ? rows[i - 1] : null;
              const delta = prev ? r.net - prev.net : 0;
              return (
                <tr key={r.month}>
                  <td>
                    <strong>{formatMonthFr(r.month)}</strong>
                    {r.month === currentMonth && (
                      <span className="badge info" style={{ marginLeft: 8 }}>
                        En cours
                      </span>
                    )}
                  </td>
                  <td style={{ textAlign: 'right' }}>{r.paid_students}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(r.course_revenue)}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(r.registration_fees)}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(r.salaries)}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(r.charges)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>
                    {formatMoneyExact(r.net)}{' '}
                    {prev && (
                      <span style={{ color: delta >= 0 ? '#15803d' : '#dc2626', fontSize: 12 }}>
                        {delta >= 0 ? '▲' : '▼'}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
