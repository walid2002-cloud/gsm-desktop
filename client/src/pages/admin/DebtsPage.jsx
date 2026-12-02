import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatMonthLabel } from '../../utils/month';

const DH = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR')} DH`;

const SCOPES = [
  { id: 'past', label: 'Mois écoulés' },
  { id: 'all', label: 'Tous les mois impayés' },
];

function StudentDebtRow({ student, onOpen }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr>
        <td>
          <button type="button" className="link-btn" onClick={() => setOpen((v) => !v)}>
            {open ? '▾' : '▸'} {student.full_name}
          </button>
          {student.student_status === 'archive' && <span className="badge muted" style={{ marginLeft: 8 }}>Archivé</span>}
        </td>
        <td>{student.level_name || '—'}</td>
        <td>{student.phone || '—'}</td>
        <td>{formatMonthLabel(student.oldest_month)}</td>
        <td>{student.months_count}</td>
        <td><strong>{DH(student.total_debt)}</strong></td>
        <td>
          <button type="button" className="btn btn-sm secondary" onClick={() => onOpen(student.student_id)}>
            Voir la fiche
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={7} style={{ background: 'rgba(15,23,42,0.03)' }}>
            <table className="table table-simple">
              <thead>
                <tr>
                  <th>Mois</th>
                  <th>Dû</th>
                  <th>Payé</th>
                  <th>Restant</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {student.months.map((m) => (
                  <tr key={m.month}>
                    <td>{formatMonthLabel(m.month)}</td>
                    <td>{DH(m.expected)}</td>
                    <td>{DH(m.paid)}</td>
                    <td><strong>{DH(m.remaining)}</strong></td>
                    <td>
                      <span className={`badge ${m.status === 'partiel' ? 'warning' : 'danger'}`}>
                        {m.status === 'partiel' ? 'Partiel' : 'Non payé'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

export default function DebtsPage() {
  const nav = useNavigate();
  const [scope, setScope] = useState('past');
  const [search, setSearch] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    setErr(null);
    const params = new URLSearchParams({ scope });
    if (includeArchived) params.set('include_archived', '1');
    if (search.trim()) params.set('q', search.trim());
    api(`/debts?${params.toString()}`)
      .then(setData)
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [scope, includeArchived, search]);

  useEffect(() => {
    const t = setTimeout(load, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, search]);

  usePaymentRefresh(load);

  const summary = data?.summary;

  return (
    <div>
      <div className="topbar" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="tab-bar" style={{ margin: 0 }}>
          {SCOPES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`tab-btn ${scope === s.id ? 'active' : ''}`}
              onClick={() => setScope(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <input
          type="search"
          placeholder="Rechercher un élève…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: 260 }}
        />
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
          />
          Inclure les élèves archivés
        </label>
      </div>

      {err && <div className="card toast-error">{err}</div>}

      {summary && (
        <div className="grid cols-4" style={{ marginBottom: 16 }}>
          <div className="card stat">
            <div className="label">Élèves concernés</div>
            <div className="value">{summary.students_count}</div>
          </div>
          <div className="card stat stat-danger">
            <div className="label">Dette totale</div>
            <div className="value">{DH(summary.total_debt)}</div>
          </div>
          <div className="card stat">
            <div className="label">Mois impactés</div>
            <div className="value">{summary.months_impacted}</div>
          </div>
          <div className="card stat">
            <div className="label">Mois le plus ancien</div>
            <div className="value" style={{ fontSize: 18 }}>
              {summary.oldest_month ? formatMonthLabel(summary.oldest_month) : '—'}
            </div>
          </div>
        </div>
      )}

      {data?.by_month?.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Dette par mois</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Mois</th>
                <th>Élèves</th>
                <th>Dû</th>
                <th>Payé</th>
                <th>Restant</th>
              </tr>
            </thead>
            <tbody>
              {data.by_month.map((m) => (
                <tr key={m.month}>
                  <td>{formatMonthLabel(m.month)}</td>
                  <td>{m.students}</td>
                  <td>{DH(m.expected)}</td>
                  <td>{DH(m.paid)}</td>
                  <td><strong>{DH(m.remaining)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Détail par élève</h3>
        {loading && !data && <p className="muted">Chargement…</p>}
        {data && data.students.length === 0 && (
          <p className="muted">Aucune dette sur la période sélectionnée.</p>
        )}
        {data && data.students.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Élève</th>
                <th>Niveau</th>
                <th>Téléphone</th>
                <th>Plus ancien</th>
                <th>Mois</th>
                <th>Dette</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.students.map((st) => (
                <StudentDebtRow
                  key={st.student_id}
                  student={st}
                  onOpen={(id) => nav(`/adm/eleves?student=${id}`)}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
