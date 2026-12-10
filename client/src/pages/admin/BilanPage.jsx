import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import MonthPicker from '../../components/shared/MonthPicker';
import LoadError from '../../components/shared/LoadError';
import { formatMoneyExact } from '../../utils/format';
import { formatMonthFr } from '../../logic/profsOverview';

export default function BilanPage() {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);

  const load = useCallback(async () => {
    setErr(null);
    const res = await api(`/bilan?month=${encodeURIComponent(month)}`);
    setData(res);
  }, [month]);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Impossible de charger le bilan.'));
  }, [load]);

  return (
    <div>
      <div className="subview-toolbar" style={{ marginBottom: 14 }}>
        <MonthPicker month={month} onChange={setMonth} />
        <span className="muted">Bilan · {formatMonthFr(month)} (même moteur que Salaires et Encaissements)</span>
      </div>

      {err && <LoadError message={err} onRetry={load} />}

      {data && (
        <>
          <div className="grid cols-4 kpi-row" style={{ marginBottom: 16 }}>
            <div className="card stat">
              <div className="label">Élèves payés</div>
              <div className="value">{data.paid_students}</div>
            </div>
            <div className="card stat">
              <div className="label">Recettes cours</div>
              <div className="value">{formatMoneyExact(data.course_revenue)}</div>
            </div>
            <div className="card stat">
              <div className="label">Frais d’inscription ({data.registration_fees_count})</div>
              <div className="value">{formatMoneyExact(data.registration_fees_total)}</div>
            </div>
            <div className="card stat stat-hero">
              <div className="label">Net du centre</div>
              <div className="value">{formatMoneyExact(data.net_total)}</div>
            </div>
          </div>

          <div className="card table-card" style={{ marginBottom: 16 }}>
            <table className="table table-simple">
              <thead>
                <tr>
                  <th>Poste</th>
                  <th style={{ textAlign: 'right' }}>Total du mois</th>
                  <th style={{ textAlign: 'right' }}>Hors frais d’inscription</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Recettes cours</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(data.course_revenue)}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(data.course_revenue)}</td>
                </tr>
                <tr>
                  <td>Frais d’inscription ({data.registration_fees_count} × 50 DH) — exclus des salaires profs</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(data.registration_fees_total)}</td>
                  <td style={{ textAlign: 'right' }}>—</td>
                </tr>
                <tr>
                  <td>Salaires professeurs</td>
                  <td style={{ textAlign: 'right' }}>− {formatMoneyExact(data.salaries_total)}</td>
                  <td style={{ textAlign: 'right' }}>− {formatMoneyExact(data.salaries_total)}</td>
                </tr>
                <tr>
                  <td>Charges du mois</td>
                  <td style={{ textAlign: 'right' }}>− {formatMoneyExact(data.charges_total)}</td>
                  <td style={{ textAlign: 'right' }}>− {formatMoneyExact(data.charges_total)}</td>
                </tr>
                <tr style={{ fontWeight: 800 }}>
                  <td>Net du centre</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(data.net_total)}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoneyExact(data.net_excluding_fees)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {data.associates?.length > 0 && (
            <div className="card table-card">
              <div style={{ padding: '10px 14px', fontWeight: 700, borderBottom: '1px solid var(--border)' }}>
                Répartition des associés
              </div>
              <table className="table table-simple">
                <thead>
                  <tr>
                    <th>Associé</th>
                    <th>Part (%)</th>
                    <th style={{ textAlign: 'right' }}>Part du mois</th>
                    <th style={{ textAlign: 'right' }}>Hors inscr.</th>
                  </tr>
                </thead>
                <tbody>
                  {data.associates.map((a, idx) => (
                    <tr key={`${a.name}-${idx}`}>
                      <td><strong>{a.name}</strong></td>
                      <td>{a.percentage}%</td>
                      <td style={{ textAlign: 'right' }}>{formatMoneyExact(a.share_total)}</td>
                      <td style={{ textAlign: 'right' }}>{formatMoneyExact(a.share_excluding_fees)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
