import { buildTeacherSalaryPdfHtml, chartBlock, esc, groupSalaryLines, reportHeaderHtml, reportStyles } from './reportHtml.js';

function money(amount) {
  const n = Math.round(Number(amount) * 100) / 100;
  const digits = Number.isInteger(n) ? 0 : 2;
  return `${n.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: 2 }).replace(/[\u202f\u00a0]/g, ' ')} DH`;
}

function linesTable(lines) {
  const rows = lines
    .map(
      (line) => `<tr>
        <td>${esc(line.student_name)}</td>
        <td>${esc(line.level_name)}</td>
        <td>${esc(line.subject_name)}</td>
        <td>${esc(line.payment_date)}</td>
        <td>${money(line.subject_pool)}</td>
        <td>${esc(line.rule)}</td>
        <td>${money(line.teacher_share)}</td>
      </tr>`
    )
    .join('');
  const total = Math.round(lines.reduce((s, line) => s + Number(line.teacher_share || 0), 0) * 100) / 100;
  return `<table class="report-table">
    <thead>
      <tr>
        <th>Élève</th><th>Classe</th><th>Matière</th><th>Date</th>
        <th>Attribué à la matière</th><th>Règle</th><th>Part professeur</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="7">Aucune ligne</td></tr>'}
      <tr class="total"><td colspan="6"><strong>Total</strong></td><td><strong>${money(total)}</strong></td></tr>
    </tbody>
  </table>`;
}

function documentHtml(title, body) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>${reportStyles(true)}
      .teacher-block { page-break-inside: auto; margin-top: 14px; }
      .teacher-block h2 { justify-content: flex-start; }
      .teacher-block h2 small { color: #726b85; font-weight: 600; font-size: 10px; margin-left: 4px; }
      tr.total td { background: #f3eefb !important; color: #4c1c82; }
      .pay-box { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0; margin: 10px 0 6px; border: 1.5px solid #4c1c82; border-radius: 10px; overflow: hidden; }
      .pay-box > div { padding: 9px 12px; border-right: 1px solid #e4dcf3; }
      .pay-box > div:last-child { border-right: 0; background: #4c1c82; color: #fff; }
      .pay-box .pay-l { font-size: 9.5px; text-transform: uppercase; letter-spacing: .06em; opacity: .8; }
      .pay-box .pay-v { font-size: 17px; font-weight: 800; margin-top: 2px; }
      .pay-words { font-size: 10px; color: #726b85; margin: 0 0 8px; }
      .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; margin-top: 26px; page-break-inside: avoid; }
      .signatures div { border-top: 1px solid #b9b0cc; padding-top: 6px; font-size: 10px; color: #726b85; height: 54px; }
      .teacher-block + .teacher-block { page-break-before: always; }
    </style></head><body>${body}</body></html>`;
}

function payBox(card) {
  const paid = Number(card.paid || 0);
  const net = card.remaining != null ? Number(card.remaining) : Number(card.amount || 0);
  return `<div class="pay-box">
      <div><div class="pay-l">Salaire du mois</div><div class="pay-v">${money(card.amount)}</div></div>
      <div><div class="pay-l">Déjà versé</div><div class="pay-v">${money(paid)}</div></div>
      <div><div class="pay-l">Net à verser</div><div class="pay-v">${money(net)}</div></div>
    </div>
    <p class="pay-words">Montant exact calculé sur les paiements encaissés ce mois (part du professeur, élève par élève).${net > 0 ? ` Arrondi pour le versement : <strong>${money(Math.round(net))}</strong>.` : ' Rien à verser.'}</p>`;
}

function signatures(card) {
  const today = new Date().toLocaleDateString('fr-FR');
  return `<div class="signatures">
      <div>Reçu par ${esc(card.teacher_name)} — date et signature</div>
      <div>Pour GSM Mohammedia — ${today} — cachet et signature</div>
    </div>`;
}

/** PDF d'un professeur, ou de tous si teacherId est absent. Les totaux sont ceux du tableau. */
export function buildSalaryReportHtml(board, { teacherId, monthLabel } = {}) {
  if (teacherId) {
    // Fiche d'un professeur : simple et précise (salaire + élèves par groupe)
    const card = board.cards.find((c) => Number(c.teacher_id) === Number(teacherId));
    if (card) {
      return buildTeacherSalaryPdfHtml({
        teacherName: card.teacher_name,
        periodLabel: monthLabel || board.month,
        groups: groupSalaryLines(card.lines || []),
        salary: { amount: card.amount, paid: card.paid || 0, remaining: card.remaining ?? card.amount },
      });
    }
  }
  const cards = teacherId
    ? board.cards.filter((card) => Number(card.teacher_id) === Number(teacherId))
    : board.cards;
  const total = Math.round(cards.reduce((s, card) => s + Number(card.amount || 0), 0) * 100) / 100;
  const sorted = [...cards].sort((a, b) => Number(b.amount) - Number(a.amount));
  const top = sorted.slice(0, 7).map((c) => ({ label: c.teacher_name, value: c.amount, sub: `${c.student_count} élève${c.student_count > 1 ? 's' : ''}` }));
  const rest = sorted.slice(7);
  if (rest.length) top.push({ label: `Autres (${rest.length})`, value: rest.reduce((a, c) => a + Number(c.amount || 0), 0), color: '#94a3b8' });
  const body = `
    ${reportHeaderHtml(
      teacherId && cards[0] ? `Fiche de paie · ${cards[0].teacher_name}` : 'Salaires des professeurs',
      `GSM Mohammedia — ${monthLabel || board.month}`
    )}
    ${teacherId ? '' : `<div class="kpi-grid">
      <div class="kpi"><div class="label">Salaires du mois</div><div class="value">${money(total)}</div></div>
      <div class="kpi"><div class="label">Net à verser</div><div class="value">${money(cards.reduce((a, c) => a + Number(c.remaining ?? c.amount ?? 0), 0))}</div></div>
      <div class="kpi"><div class="label">Professeurs</div><div class="value">${cards.length}</div></div>
      <div class="kpi"><div class="label">Élèves ayant payé</div><div class="value">${cards.reduce((a, c) => a + Number(c.student_count || 0), 0)}</div></div>
    </div>`}
    ${cards.length > 1 ? chartBlock(top, { format: money, centerTop: String(cards.length), centerBottom: 'professeurs' }) : ''}
    ${sorted
      .map(
        (card) => `<div class="teacher-block"><h2 class="section-title">${esc(card.teacher_name)} <small>· ${card.student_count} élève${card.student_count > 1 ? 's' : ''} ayant payé</small></h2>
        ${payBox(card)}
        ${linesTable(card.lines || [])}
        ${teacherId ? signatures(card) : ''}</div>`
      )
      .join('')}
    <div class="report-footer"><span>Élèves ayant payé, comptés une seule fois</span><span>GSM Mohammedia</span></div>
  `;
  return documentHtml(`Salaires ${board.month}`, body);
}
