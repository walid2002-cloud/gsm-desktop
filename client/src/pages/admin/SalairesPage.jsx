import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import Modal from '../../components/shared/Modal';
import { buildSalaryReportHtml } from '../../logic/salaryReportHtml';
import { formatMoneyExact as formatMoney } from '../../utils/format';
import { printHtml } from '../../utils/printHtml';

function formatMonthLabel(monthStr) {
  const [y, m] = String(monthStr || '').split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (Number.isNaN(d.getTime())) return monthStr;
  const label = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export default function SalairesPage() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [board, setBoard] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    setErr(null);
    const data = await api(`/salaires?month=${month}`);
    setBoard(data);
  }, [month]);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Erreur'));
  }, [load]);

  function printBoard(teacherId) {
    if (!board) return;
    const html = buildSalaryReportHtml(board, { teacherId, monthLabel: formatMonthLabel(month) });
    printHtml(html);
  }

  const monthLabel = formatMonthLabel(month);

  return (
    <div>
      <div className="salary-head">
        <div>
          <h2 style={{ margin: 0 }}>Salaires · {monthLabel}</h2>
          <p className="muted page-subtitle">
            Part calculée sur les paiements encaissés ce mois. Le nombre d’élèves compte les élèves qui ont payé, une seule fois.
          </p>
        </div>
        <div className="salary-tools">
          <div className="field" style={{ margin: 0 }}>
            <label>Mois</label>
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>
          {board && (
            <div className="salary-total-block">
              <strong className="salary-total">{formatMoney(board.total)}</strong>
              <button type="button" className="btn secondary allow-readonly" onClick={() => printBoard()}>
                Toutes les fiches (PDF)
              </button>
            </div>
          )}
        </div>
      </div>

      {err && <div className="card toast-error">{err}</div>}

      {board?.errors?.length > 0 && (
        <div className="card toast-error">
          <strong>Parts non calculées</strong>
          <ul>
            {board.errors.map((item, index) => (
              <li key={`${item.payment_id}-${item.subject_name}-${index}`}>
                {item.student_name} · {item.level_name} · {item.subject_name} : {item.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="salary-grid">
        {(board?.cards || []).map((card) => (
          <button key={card.teacher_id} type="button" className="salary-card" onClick={() => setOpen(card)}>
            <strong>{card.teacher_name}</strong>
            <div className="amount">{formatMoney(card.amount)}</div>
            <div className="count">
              {card.student_count} élève{card.student_count > 1 ? 's' : ''}
            </div>
          </button>
        ))}
      </div>

      {board && board.cards.length === 0 && !err && (
        <p className="muted">Aucun paiement encaissé pour ce mois.</p>
      )}

      {open && (
        <Modal title={`${open.teacher_name} · ${monthLabel}`} onClose={() => setOpen(null)} wide>
          <p className="muted">
            {formatMoney(open.amount)} · {open.student_count} élève{open.student_count > 1 ? 's' : ''} ayant payé
          </p>
          <div className="table-card">
            <table className="table table-simple">
              <thead>
                <tr>
                  <th>Élève</th>
                  <th>Classe</th>
                  <th>Matière</th>
                  <th>Attribué</th>
                  <th>Règle</th>
                  <th>Part</th>
                </tr>
              </thead>
              <tbody>
                {open.lines.map((line, index) => (
                  <tr key={`${line.payment_id}-${line.subject_name}-${index}`}>
                    <td>{line.student_name}</td>
                    <td>{line.level_name}</td>
                    <td>{line.subject_name}</td>
                    <td>{formatMoney(line.subject_pool)}</td>
                    <td>{line.rule}</td>
                    <td>{formatMoney(line.teacher_share)}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={5}>
                    <strong>Total</strong>
                  </td>
                  <td>
                    <strong>{formatMoney(open.lines.reduce((s, line) => s + line.teacher_share, 0))}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <button type="button" className="btn secondary allow-readonly" onClick={() => printBoard(open.teacher_id)}>
            Télécharger PDF
          </button>
        </Modal>
      )}
    </div>
  );
}
