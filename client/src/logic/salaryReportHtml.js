import { esc } from './reportHtml.js';

function money(amount) {
  const n = Math.round(Number(amount) * 100) / 100;
  const digits = Number.isInteger(n) ? 0 : 2;
  return `${n.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: 2 })} DH`;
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
  return `<table>
    <thead>
      <tr>
        <th>Élève</th><th>Classe</th><th>Matière</th><th>Date</th>
        <th>Attribué à la matière</th><th>Règle</th><th>Part professeur</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="7">Aucune ligne</td></tr>'}
      <tr class="total"><td colspan="6">Total</td><td>${money(total)}</td></tr>
    </tbody>
  </table>`;
}

function documentHtml(title, body) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>
      body { font-family: "Segoe UI", system-ui, sans-serif; color: #1a1a1a; font-size: 12px; }
      h1 { font-size: 20px; margin: 0 0 4px; }
      h2 { font-size: 15px; margin: 18px 0 6px; }
      p { margin: 0 0 10px; color: #444; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
      th, td { border-bottom: 1px solid #ddd; text-align: left; padding: 6px 4px; }
      th { font-size: 11px; color: #555; }
      tr.total td { font-weight: 700; border-top: 2px solid #222; }
    </style></head><body>${body}</body></html>`;
}

/** PDF d'un professeur, ou de tous si teacherId est absent. Les totaux sont ceux du tableau. */
export function buildSalaryReportHtml(board, { teacherId, monthLabel } = {}) {
  const cards = teacherId
    ? board.cards.filter((card) => Number(card.teacher_id) === Number(teacherId))
    : board.cards;
  const total = Math.round(cards.reduce((s, card) => s + Number(card.amount || 0), 0) * 100) / 100;
  const body = `
    <h1>GSM Mohammedia — Salaires</h1>
    <p>${esc(monthLabel || board.month)} · Total ${money(total)} · Élèves ayant payé, comptés une seule fois</p>
    ${cards
      .map(
        (card) => `<h2>${esc(card.teacher_name)} — ${money(card.amount)} — ${card.student_count} élève${card.student_count > 1 ? 's' : ''}</h2>
        ${linesTable(card.lines)}`
      )
      .join('')}
  `;
  return documentHtml(`Salaires ${board.month}`, body);
}
