import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import Modal from '../../components/shared/Modal';
import { buildSalaryReportHtml } from '../../logic/salaryReportHtml';
import { formatMoneyExact as formatMoney } from '../../utils/format';
import { printHtml } from '../../utils/printHtml';
import { buildTeacherReportPath, generateReportPdf } from '../../utils/reportPdf';
import { FileDown, Users, CheckCircle2, HandCoins } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import MonthPicker from '../../components/shared/MonthPicker';
import DonutChart from '../../components/ui/DonutChart';
import CountUp from '../../components/ui/CountUp';

function initials(name) {
  const parts = String(name || '?')
    .replace(/^(prof|ma[iî]tre|mr|mme)\.?\s+/i, '')
    .trim()
    .split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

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
  const nav = useNavigate();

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
    if (teacherId) {
      // Fiche du prof : tous ses élèves par groupe + son salaire
      generateReportPdf(buildTeacherReportPath(teacherId, month)).catch((e) => setErr(e.message || 'Erreur PDF'));
      return;
    }
    const html = buildSalaryReportHtml(board, { teacherId, monthLabel: formatMonthLabel(month) });
    printHtml(html);
  }

  const monthLabel = formatMonthLabel(month);

  return (
    <div>
      <section className="page-hero">
        <div>
          <span className="page-hero-kicker">Salaires des professeurs</span>
          <h1>{monthLabel}</h1>
          <p>Montant exact par professeur, calculé élève par élève sur les paiements encaissés ce mois. « Net à verser » = salaire du mois − déjà versé.</p>
        </div>
        <div className="page-hero-side">
          <div className="page-hero-total">
            <span>Net à verser</span>
            <strong>{board ? <CountUp value={board.total_remaining ?? board.total} format={formatMoney} /> : '…'}</strong>
            {board && (
              <small>
                <Users size={13} /> {(board.cards || []).length} professeurs · salaires {formatMoney(board.total)} · déjà versé {formatMoney(board.total_paid || 0)}
              </small>
            )}
          </div>
          <div className="page-hero-actions">
            <MonthPicker month={month} onChange={setMonth} />
            {board && (
              <button type="button" className="btn btn-hero allow-readonly" onClick={() => printBoard()}>
                <FileDown size={16} /> Toutes les fiches (PDF)
              </button>
            )}
          </div>
        </div>
      </section>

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

      {board && board.cards.length > 0 && (
        <DonutChart
          title="Répartition des salaires"
          aside={monthLabel}
          centerLabel="Total"
          centerValue={formatMoney(board.total).replace(' DH', '')}
          centerUnit="DH"
          format={formatMoney}
          segments={(() => {
            const sorted = [...board.cards].sort((x, y) => Number(y.amount) - Number(x.amount));
            const top = sorted.slice(0, 6).map((c) => ({
              label: c.teacher_name,
              value: c.amount,
              sub: `${c.student_count} élève${c.student_count > 1 ? 's' : ''}`,
              card: c,
            }));
            const rest = sorted.slice(6);
            if (rest.length) {
              top.push({
                label: `Autres (${rest.length} profs)`,
                value: rest.reduce((a, c) => a + Number(c.amount || 0), 0),
                sub: rest.map((c) => c.teacher_name).join(', '),
                color: '#94a3b8',
              });
            }
            return top;
          })()}
          onSelect={(seg) => seg.card && setOpen(seg.card)}
          footer="Cliquez sur un professeur pour voir le détail de ses élèves."
        />
      )}

      <div className="salary-grid stagger">
        {[...(board?.cards || [])]
          .sort((x, y) => Number(y.amount) - Number(x.amount))
          .map((card, i) => {
            const share = board.total > 0 ? (Number(card.amount) / Number(board.total)) * 100 : 0;
            return (
              <div key={card.teacher_id} className={`salary-card salary-card-v2 tilt-3d status-${card.status || 'a_payer'}`}>
                <button type="button" className="salary-card-open" onClick={() => setOpen(card)} aria-label={`Détail ${card.teacher_name}`}>
                  <div className="salary-card-top">
                    <span className="avatar">{initials(card.teacher_name)}</span>
                    <span className="salary-card-name">
                      <strong>{card.teacher_name}</strong>
                      <span className="muted">
                        {card.student_count} élève{card.student_count > 1 ? 's' : ''}
                      </span>
                    </span>
                    <span className="salary-rank">#{i + 1}</span>
                  </div>
                  <div className="salary-net-label">{card.status === 'paye' ? 'Payé' : 'Net à verser'}</div>
                  <div className="amount">
                    {card.status === 'paye' ? <><CheckCircle2 size={20} /> {formatMoney(card.amount)}</> : formatMoney(card.remaining ?? card.amount)}
                  </div>
                  <div className="salary-split muted">
                    Salaire {formatMoney(card.amount)}{Number(card.paid) > 0 ? ` · déjà versé ${formatMoney(card.paid)}` : ''}
                  </div>
                  <div className="salary-share">
                    <div className="progress-bar">
                      <div className="progress-fill" style={{ width: `${Math.max(2, share)}%` }} />
                    </div>
                    <span className="muted">{Math.round(share)} % du total</span>
                  </div>
                </button>
                <div className="salary-card-actions">
                  <button type="button" className="btn small secondary allow-readonly" onClick={() => printBoard(card.teacher_id)}>
                    <FileDown size={14} /> Fiche PDF
                  </button>
                  {card.status !== 'paye' && (
                    <button type="button" className="btn small" onClick={() => nav('/adm/profs-a-regler')}>
                      <HandCoins size={14} /> Payer
                    </button>
                  )}
                </div>
              </div>
            );
          })}
      </div>

      {board && board.cards.length === 0 && !err && (
        <p className="muted">Aucun paiement encaissé pour ce mois.</p>
      )}

      {open && (
        <Modal title={`${open.teacher_name} · ${monthLabel}`} onClose={() => setOpen(null)} wide>
          <div className="salary-summary">
            <div><span>Salaire du mois</span><strong>{formatMoney(open.amount)}</strong></div>
            <div><span>Déjà versé</span><strong>{formatMoney(open.paid || 0)}</strong></div>
            <div className="net"><span>Net à verser</span><strong>{formatMoney(open.remaining ?? open.amount)}</strong></div>
          </div>
          <p className="muted">{open.student_count} élève{open.student_count > 1 ? 's' : ''} ayant payé ce mois — détail ci-dessous.</p>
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
          <div className="row-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <button type="button" className="btn allow-readonly" onClick={() => printBoard(open.teacher_id)}>
              <FileDown size={16} /> Télécharger la fiche PDF
            </button>
            {open.status !== 'paye' && (
              <button type="button" className="btn secondary" onClick={() => nav('/adm/profs-a-regler')}>
                <HandCoins size={16} /> Enregistrer le paiement
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
