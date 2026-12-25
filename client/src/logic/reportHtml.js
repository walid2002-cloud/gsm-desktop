export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatDateFr(iso) {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('fr-FR');
}

export function reportStyles(landscape = false) {
  return `
    @page {
      size: A4 ${landscape ? 'landscape' : 'portrait'};
      margin: 12mm 11mm 16mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: "Plus Jakarta Sans", "Segoe UI", system-ui, -apple-system, sans-serif;
      color: #1c1527;
      font-size: 10.5px;
      line-height: 1.45;
      margin: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .report-header {
      position: relative;
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 16px 18px;
      margin-bottom: 12px;
      border-radius: 14px;
      color: #fff;
      background: linear-gradient(125deg, #2a0f52 0%, #4c1c82 45%, #7c3aed 100%);
      overflow: hidden;
    }
    .report-header::after {
      content: '';
      position: absolute;
      right: -40px;
      top: -60px;
      width: 200px;
      height: 200px;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(196, 167, 255, 0.55), transparent 70%);
    }
    .report-logo, .report-logo-badge {
      width: 46px;
      height: 46px;
      object-fit: contain;
      flex-shrink: 0;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.15);
      padding: 4px;
    }
    .report-logo-badge {
      display: grid;
      place-items: center;
      font-weight: 800;
      font-size: 13px;
      letter-spacing: 0.04em;
    }
    .report-title-block { position: relative; z-index: 1; }
    .report-title-block h1 {
      margin: 0;
      font-size: 18px;
      font-weight: 800;
      color: #fff;
      letter-spacing: -0.01em;
    }
    .report-title-block .subtitle {
      margin: 3px 0 0;
      color: rgba(255, 255, 255, 0.82);
      font-size: 11.5px;
      font-weight: 600;
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 14px;
      font-size: 9.5px;
    }
    .meta-row span {
      padding: 3px 9px;
      border-radius: 999px;
      background: #f3eefb;
      color: #4c1c82;
    }
    h2.section-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12.5px;
      font-weight: 800;
      color: #1c1527;
      margin: 18px 0 8px;
      page-break-after: avoid;
    }
    h2.section-title::before {
      content: '';
      width: 4px;
      height: 14px;
      border-radius: 4px;
      background: #7c3aed;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
      gap: 8px;
      margin-bottom: 8px;
    }
    .kpi {
      position: relative;
      border: 1px solid #ebe8f1;
      border-radius: 10px;
      padding: 9px 11px 9px 14px;
      background: #fbfafd;
      overflow: hidden;
    }
    .kpi::before {
      content: '';
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 4px;
      background: #7c3aed;
    }
    .kpi:nth-child(2)::before { background: #16a34a; }
    .kpi:nth-child(3)::before { background: #e1a540; }
    .kpi:nth-child(4)::before { background: #e8506f; }
    .kpi:nth-child(5)::before { background: #2563eb; }
    .kpi .label { color: #726b85; font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .kpi .value { font-size: 15px; font-weight: 800; color: #1c1527; margin-top: 2px; }
    table.report-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      margin-bottom: 12px;
      font-size: 9.5px;
      border: 1px solid #ebe8f1;
      border-radius: 10px;
      overflow: hidden;
    }
    table.report-table th {
      background: #f3eefb;
      color: #4c1c82;
      font-weight: 700;
      font-size: 8.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      text-align: left;
      padding: 6px 8px;
    }
    table.report-table td {
      border-top: 1px solid #f1eef5;
      padding: 5px 8px;
      vertical-align: top;
    }
    table.report-table tr:nth-child(even) td { background: #fbfafd; }
    table.report-table tr { page-break-inside: avoid; }
    .status-paid { color: #0b7a45; font-weight: 700; }
    .status-late { color: #b42318; font-weight: 700; }
    .status-partial { color: #a35204; font-weight: 700; }
    .status-unpaid { color: #92400e; font-weight: 700; }
    .assignment-block { margin-bottom: 14px; page-break-inside: avoid; }
    .assignment-block h3 { margin: 0 0 6px; font-size: 11px; color: #3d3550; }
    .totals-box {
      margin-top: 18px;
      border-radius: 12px;
      padding: 12px 16px;
      background: linear-gradient(125deg, #f6f0ff, #fbfafd);
      border: 1px solid #dccbf3;
      page-break-inside: avoid;
    }
    .totals-box h3 { margin: 0 0 8px; color: #4c1c82; font-size: 12.5px; }
    .totals-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 16px; }
    .totals-grid .item strong { display: block; font-size: 14px; color: #1c1527; }
    .chart-block {
      display: flex;
      align-items: center;
      gap: 18px;
      padding: 10px 14px;
      margin: 4px 0 10px;
      border: 1px solid #ebe8f1;
      border-radius: 12px;
      page-break-inside: avoid;
    }
    .chart-legend { flex: 1; width: 100%; border-collapse: collapse; font-size: 10px; }
    .chart-legend td { padding: 4px 6px; border-bottom: 1px solid #f1eef5; }
    .chart-legend td.num { text-align: right; font-weight: 700; white-space: nowrap; }
    .chart-legend td.pct { text-align: right; color: #726b85; width: 44px; }
    .swatch { display: inline-block; width: 9px; height: 9px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
    .bar { height: 6px; border-radius: 6px; background: #efedf4; overflow: hidden; min-width: 80px; }
    .bar > i { display: block; height: 100%; border-radius: 6px; background: linear-gradient(90deg, #7c3aed, #a78bfa); }
    .report-footer {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      font-size: 8.5px;
      color: #8a83a0;
      display: flex;
      justify-content: space-between;
      padding: 6px 11mm 0;
      border-top: 1px solid #ebe8f1;
    }
    @media print {
      .report-footer { position: fixed; }
    }
  `;
}

export const CHART_COLORS = ['#e8506f', '#5150ef', '#e1a540', '#4aa37c', '#9b5de5', '#22a6c4', '#f07a3a', '#64748b'];

/** Anneau SVG imprimable : segments [{ label, value, color? }]. */
export function svgDonut(segments, { size = 120, thickness = 20, centerTop = '', centerBottom = '' } = {}) {
  const items = (segments || []).map((s, i) => ({
    ...s,
    value: Math.max(0, Number(s.value) || 0),
    color: s.color || CHART_COLORS[i % CHART_COLORS.length],
  }));
  const total = items.reduce((a, s) => a + s.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const half = size / 2;
  let offset = 0;
  const arcs = total
    ? items
        .map((s) => {
          const len = (s.value / total) * c;
          const el = `<circle cx="${half}" cy="${half}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${thickness}" stroke-dasharray="${Math.max(0, len - 1.5)} ${c}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${half} ${half})" />`;
          offset += len;
          return el;
        })
        .join('')
    : '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
    <circle cx="${half}" cy="${half}" r="${r}" fill="none" stroke="#efedf4" stroke-width="${thickness}" />
    ${arcs}
    <text x="${half}" y="${half - 2}" text-anchor="middle" font-size="15" font-weight="800" fill="#1c1527" font-family="system-ui, sans-serif">${esc(centerTop)}</text>
    <text x="${half}" y="${half + 13}" text-anchor="middle" font-size="8.5" fill="#726b85" font-family="system-ui, sans-serif">${esc(centerBottom)}</text>
  </svg>`;
}

/** Bloc graphique + légende détaillée (valeur et %). */
export function chartBlock(segments, { format = (n) => String(n), centerTop = '', centerBottom = '' } = {}) {
  const items = (segments || []).map((s, i) => ({ ...s, color: s.color || CHART_COLORS[i % CHART_COLORS.length] }));
  const total = items.reduce((a, s) => a + Math.max(0, Number(s.value) || 0), 0);
  const rows = items
    .map((s) => {
      const pct = total > 0 ? Math.round((Math.max(0, Number(s.value) || 0) / total) * 100) : 0;
      return `<tr><td><span class="swatch" style="background:${s.color}"></span>${esc(s.label)}${s.sub ? ` <span style="color:#726b85">· ${esc(s.sub)}</span>` : ''}</td><td class="num">${esc(format(Number(s.value) || 0))}</td><td class="pct">${pct} %</td></tr>`;
    })
    .join('');
  return `<div class="chart-block">${svgDonut(items, { centerTop, centerBottom })}<table class="chart-legend"><tbody>${rows}</tbody></table></div>`;
}

/** En-tête violet commun à tous les documents. */
export function reportHeaderHtml(title, subtitle, logo) {
  return `<header class="report-header">
      ${logo ? `<img class="report-logo" src="${logo}" alt="GSM" />` : '<div class="report-logo-badge">GSM</div>'}
      <div class="report-title-block">
        <h1>${esc(title)}</h1>
        ${subtitle ? `<p class="subtitle">${esc(subtitle)}</p>` : ''}
      </div>
    </header>`;
}

function emptyRow(cols, message) {
  return `<tr><td colspan="${cols}" style="color:#666;font-style:italic">${esc(message)}</td></tr>`;
}

function moneyDh(n, exact = false) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '0 DH';
  const r = exact ? Math.round(x * 100) / 100 : Math.round(x);
  const digits = exact && !Number.isInteger(r) ? 2 : 0;
  const text = r.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace(/[\u202f\u00a0]/g, ' ');
  return `${text} DH`;
}

function subjectNamesCell(st) {
  const lines = st.subject_lines || [];
  if (!lines.length) return '—';
  return lines.map((l) => esc(l.subject_name)).join('<br>');
}

function renderPaymentTrackingTables(data) {
  const lists = data.payment_lists || { paid: [], unpaid: [], overdue_over_month: [] };
  const paid = lists.paid || [];
  const unpaid = lists.unpaid || [];
  const overdue = lists.overdue_over_month || [];
  const exact = Boolean(data.show_teacher_share);
  const showSubjects = Boolean(data.show_student_subjects);
  const unpaidTitle = data.unpaid_title || 'Élèves qui n’ont pas encore payé';
  const lateTitle = data.late_title || 'Retard de plus d’un mois';
  const dh = (n) => moneyDh(n, exact);
  const notEnrolled = data.not_enrolled || [];
  const paidCols = (exact ? 4 : 3) + (showSubjects ? 1 : 0);
  const unpaidCols = 4 + (showSubjects ? 1 : 0);
  const subjectTh = showSubjects ? '<th>Matières</th>' : '';
  const subjectTd = (st) => (showSubjects ? `<td>${subjectNamesCell(st)}</td>` : '');
  const notEnrolledBlock =
    notEnrolled.length === 0
      ? ''
      : `
    <h2 class="section-title">Élèves pas encore inscrits (${notEnrolled.length})</h2>
    <p style="color:#666;font-size:12px;margin:0 0 8px">Présents dans la classe sans inscription (matières / tarif) — hors tableaux de paiement.</p>
    <table class="report-table">
      <thead><tr><th>Nom</th><th>Statut</th></tr></thead>
      <tbody>
        ${notEnrolled
          .map((st) => `<tr><td>${esc(st.full_name)}</td><td>Pas encore inscrit</td></tr>`)
          .join('')}
      </tbody>
    </table>`;
  return `
    ${notEnrolledBlock}
    <h2 class="section-title">Élèves qui ont payé (${paid.length})</h2>
    <table class="report-table">
      <thead><tr><th>Nom</th>${subjectTh}<th>Montant payé</th>${exact ? '<th>Part professeur</th>' : ''}<th>Date du paiement</th></tr></thead>
      <tbody>
        ${
          paid.length === 0
            ? emptyRow(paidCols, 'Aucun élève n’a encore payé pour ce mois.')
            : paid
                .map(
                  (st) => `<tr>
          <td>${esc(st.full_name)}</td>
          ${subjectTd(st)}
          <td>${dh(st.paid_amount ?? st.paid_this_month)}</td>
          ${exact ? `<td>${dh(st.teacher_share)}</td>` : ''}
          <td>${esc(st.payment_date_label || formatDateFr(st.payment_date))}</td>
        </tr>`
                )
                .join('')
        }
        ${
          exact && paid.length
            ? `<tr>
          <td><strong>Total</strong></td>
          ${showSubjects ? '<td></td>' : ''}
          <td><strong>${dh(paid.reduce((s, st) => s + Number(st.paid_amount ?? st.paid_this_month ?? 0), 0))}</strong></td>
          <td><strong>${dh(paid.reduce((s, st) => s + Number(st.teacher_share || 0), 0))}</strong></td>
          <td></td>
        </tr>`
            : ''
        }
      </tbody>
    </table>

    <h2 class="section-title">${esc(unpaidTitle)} (${unpaid.length})</h2>
    <table class="report-table">
      <thead><tr><th>Nom</th>${subjectTh}<th>Montant dû</th><th>Date d’échéance</th><th>Jours</th></tr></thead>
      <tbody>
        ${
          unpaid.length === 0
            ? emptyRow(unpaidCols, 'Personne dans cette liste.')
            : unpaid
                .map(
                  (st) => `<tr>
          <td>${esc(st.full_name)}</td>
          ${subjectTd(st)}
          <td>${dh(st.amount_due ?? st.remaining_this_month)}</td>
          <td>${esc(st.due_date_label || formatDateFr(st.due_date))}</td>
          <td>${st.days_late || 0}</td>
        </tr>`
                )
                .join('')
        }
      </tbody>
    </table>

    <h2 class="section-title">${esc(lateTitle)} (${overdue.length})</h2>
    <table class="report-table">
      <thead><tr><th>Nom</th>${subjectTh}<th>Montant dû</th><th>Échéance</th><th>Jours de retard</th></tr></thead>
      <tbody>
        ${
          overdue.length === 0
            ? emptyRow(unpaidCols, 'Personne dans cette liste.')
            : overdue
                .map(
                  (st) => `<tr>
          <td>${esc(st.full_name)}</td>
          ${subjectTd(st)}
          <td>${dh(st.amount_due ?? st.remaining_this_month)}</td>
          <td>${esc(st.due_date_label || formatDateFr(st.due_date))}</td>
          <td>${st.days_late || 0} jour${Number(st.days_late) > 1 ? 's' : ''}</td>
        </tr>`
                )
                .join('')
        }
      </tbody>
    </table>
  `;
}

function wrapReport(title, bodyHtml, { landscape = false, logoDataUri = null } = {}) {
  const logoHtml = logoDataUri ? `<img class="report-logo" src="${logoDataUri}" alt="GSM" />` : '';
  const generated = formatDateFr(new Date().toISOString());
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>${esc(title)}</title>
  <style>${reportStyles(landscape)}</style>
</head>
<body>
  ${bodyHtml}
  <div class="report-footer">
    <span>${esc(title)} — Généré le ${generated}</span>
    <span>GSM Mohammedia</span>
  </div>
</body>
</html>`;
}

export function buildClassReportHtml(data) {
  const s = data.summary;
  const logo = data.logoDataUri || null;
  const body = `
    ${reportHeaderHtml(data.school_name, `Rapport de classe — ${data.level.name}`, logo)}
    <div class="meta-row">
      <span><strong>Période :</strong> ${esc(data.period_label)}</span>
      <span><strong>Année scolaire :</strong> ${esc(data.school_year)}</span>
      <span><strong>Généré le :</strong> ${formatDateFr(data.generated_at)}</span>
    </div>

    <h2 class="section-title">Résumé — ${esc(data.period_label)}</h2>
    <div class="kpi-grid">
      <div class="kpi"><div class="label">Total élèves</div><div class="value">${s?.total_students ?? s?.total ?? 0}</div></div>
      <div class="kpi"><div class="label">Ont payé</div><div class="value">${s?.paid_students ?? s?.paid ?? 0}</div></div>
      <div class="kpi"><div class="label">Pas encore payé</div><div class="value">${s?.unpaid_current ?? Math.max(0, (s?.unpaid_students || 0) - (s?.overdue_over_month || 0))}</div></div>
      <div class="kpi"><div class="label">Retard &gt; 1 mois</div><div class="value">${s?.overdue_over_month ?? s?.late_students ?? s?.late ?? 0}</div></div>
      <div class="kpi"><div class="label">À encaisser</div><div class="value">${moneyDh(s?.remaining_to_collect ?? s?.remaining_total)}</div></div>
    </div>
    ${chartBlock(
      [
        { label: 'Ont payé', value: s?.paid_students ?? s?.paid ?? 0, color: '#4aa37c' },
        {
          label: 'Pas encore payé',
          value: s?.unpaid_current ?? Math.max(0, (s?.unpaid_students || 0) - (s?.overdue_over_month || 0)),
          color: '#e1a540',
        },
        { label: 'Retard > 1 mois', value: s?.overdue_over_month ?? s?.late_students ?? s?.late ?? 0, color: '#e8506f' },
      ],
      {
        format: (n) => `${n} élève${n > 1 ? 's' : ''}`,
        centerTop: String(s?.total_students ?? s?.total ?? 0),
        centerBottom: 'élèves',
      }
    )}

    ${
      (data.subjects || []).length
        ? `<h2 class="section-title">Matières et professeurs</h2>
    <table class="report-table">
      <thead>
        <tr><th>Matière</th><th>Professeur</th><th>Inscrits</th><th>Payés</th><th>Pas encore payés</th></tr>
      </thead>
      <tbody>
        ${data.subjects
          .map(
            (sub) => `<tr>
          <td>${esc(sub.subject_name)}</td>
          <td>${esc(sub.teacher_name || '—')}</td>
          <td>${sub.enrolled_count ?? 0}</td>
          <td>${sub.paid_count ?? 0}</td>
          <td>${sub.unpaid_count ?? 0}</td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table>`
        : ''
    }

  ${renderPaymentTrackingTables({ ...data, show_student_subjects: (data.subjects || []).length > 0 })}
  `;
  return wrapReport(`Rapport de classe — ${data.level.name}`, body, {
    landscape: data.landscape,
    logoDataUri: logo,
  });
}

const TEACHER_LISTS = {
  unpaid_title: 'Pas encore payé (7 jours ou moins)',
  late_title: 'Retard de plus de 7 jours',
};

export function buildTeacherReportHtml(data) {
  const logo = data.logoDataUri || null;
  const sections = (data.sections || []).filter((sec) => (sec.student_count || 0) > 0 || data.scope_label);
  const counts = sections.reduce(
    (acc, sec) => {
      const lists = sec.payment_lists || {};
      acc.total += sec.student_count || 0;
      acc.paid += (lists.paid || []).length;
      acc.soon += (lists.unpaid || []).length;
      acc.late += (lists.overdue_over_month || []).length;
      return acc;
    },
    { total: 0, paid: 0, soon: 0, late: 0 }
  );
  const body = `
    ${reportHeaderHtml(data.teacher.full_name, `${data.school_name} — élèves de ce professeur`, logo)}
    <div class="meta-row">
      <span><strong>Période :</strong> ${esc(data.period_label)}</span>
      ${data.teacher.phone ? `<span><strong>Téléphone :</strong> ${esc(data.teacher.phone)}</span>` : ''}
      ${data.scope_label ? `<span><strong>Périmètre :</strong> ${esc(data.scope_label)}</span>` : ''}
    </div>
    <div class="kpi-grid">
      <div class="kpi"><div class="label">Élèves</div><div class="value">${counts.total}</div></div>
      <div class="kpi"><div class="label">Ont payé</div><div class="value">${counts.paid}</div></div>
      <div class="kpi"><div class="label">≤ 7 jours</div><div class="value">${counts.soon}</div></div>
      <div class="kpi"><div class="label">&gt; 7 jours</div><div class="value">${counts.late}</div></div>
    </div>
    ${
      sections.length === 0
        ? '<p>Aucun élève pour ce professeur sur cette période.</p>'
        : sections
            .map(
              (sec) => `
      <h2 class="section-title">${esc(sec.level_name)} — ${esc(sec.subject_name)}</h2>
      ${renderPaymentTrackingTables({ payment_lists: sec.payment_lists, ...TEACHER_LISTS })}`
            )
            .join('')
    }
  `;
  return wrapReport(`Professeur — ${data.teacher.full_name}`, body, {
    landscape: false,
    logoDataUri: logo,
  });
}

function moneyPlain(n) {
  const x = Math.round(Number(n || 0) * 100) / 100;
  const digits = Number.isInteger(x) ? 0 : 2;
  return `${x.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: 2 }).replace(/[\u202f\u00a0]/g, ' ')} DH`;
}

/**
 * Fiche professeur sur UNE SEULE PAGE A4 :
 *   1. son salaire du mois (et déjà versé / reste à verser),
 *   2. un tableau : chaque groupe avec le nombre d'élèves qui ont payé et sa part,
 *   3. un diagramme : une barre par groupe avec le nombre d'élèves payés (pas de liste de noms).
 * groups: [{ title, students: [{ name, paid, share }], subtotal }]
 * salary: { amount, paid, remaining } ou null (sans montants)
 */
export function buildTeacherSalaryPdfHtml({ teacherName, periodLabel, groups = [], salary = null, schoolName = 'GSM Mohammedia' }) {
  const withMoney = !!salary;
  const totalStudents = groups.reduce((a, g) => a + g.students.length, 0);
  const groupCount = groups.length;
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;

  const salaryBlock = withMoney
    ? `<div class="sal-box">
        <div class="sal-main"><div class="sal-l">Salaire du mois</div><div class="sal-v">${moneyPlain(salary.amount)}</div></div>
        <div><div class="sal-l">Déjà versé</div><div class="sal-v2">${moneyPlain(salary.paid || 0)}</div></div>
        <div><div class="sal-l">Reste à verser</div><div class="sal-v2">${moneyPlain(salary.remaining ?? salary.amount)}</div></div>
      </div>`
    : '';

  const summaryRows = groups
    .map((g) => {
      return `<tr><td>${esc(g.title)}</td><td class="c"><strong>${g.students.length}</strong></td>${
        withMoney ? `<td class="r"><strong>${moneyPlain(g.subtotal)}</strong></td>` : ''
      }</tr>`;
    })
    .join('');
  const summary = `<table class="sum">
      <thead><tr><th>Groupe</th><th class="c">Élèves payés</th>${withMoney ? '<th class="r">Part du professeur</th>' : ''}</tr></thead>
      <tbody>${summaryRows || `<tr><td colspan="${withMoney ? 3 : 2}">Aucun élève payé ce mois</td></tr>`}</tbody>
      <tfoot><tr><td>Total</td><td class="c">${totalStudents}</td>${withMoney ? `<td class="r">${moneyPlain(salary.amount)}</td>` : ''}</tr></tfoot>
    </table>`;

  // Diagramme : une barre par groupe, longueur = nombre d'élèves payés
  const maxCount = Math.max(1, ...groups.map((g) => g.students.length));
  const chart = groups.length
    ? `<div class="chart"><div class="chart-t">Élèves payés par groupe</div>${groups
        .map((g) => {
          const n = g.students.length;
          const w = Math.max(n ? 6 : 0, Math.round((n / maxCount) * 100));
          return `<div class="bar-row"><div class="bar-l">${esc(g.title)}</div><div class="bar-track"><div class="bar" style="width:${w}%"><span>${n}</span></div></div>${
            withMoney ? `<div class="bar-m">${moneyPlain(g.subtotal)}</div>` : ''
          }</div>`;
        })
        .join('')}</div>`
    : '';

  const body = `
    <div class="tp-head">
      <div class="tp-school">${esc(schoolName)}</div>
      <h1>${esc(teacherName)}</h1>
      <div class="tp-period">${esc(periodLabel)} · ${plural(totalStudents, 'élève')} payé${totalStudents > 1 ? 's' : ''} · ${plural(groupCount, 'groupe')}</div>
    </div>
    ${salaryBlock}
    ${summary}
    ${chart}
    <div class="tp-sign"><div>Signature du professeur</div><div>Cachet et signature du centre</div></div>`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(teacherName)} — ${esc(periodLabel)}</title>
  <style>
    @page { size: A4; margin: 10mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; }
    body { font-family: 'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif; color: #1f1633; font-size: 11px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { height: 276mm; overflow: hidden; display: flex; flex-direction: column; }
    .tp-head { border-bottom: 3px solid #4c1c82; padding-bottom: 6px; margin-bottom: 8px; }
    .tp-school { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: #6d28d9; font-weight: 700; }
    h1 { margin: 1px 0; font-size: 22px; }
    .tp-period { color: #5b5370; font-size: 11px; }
    .sal-box { display: flex; gap: 8px; margin-bottom: 8px; }
    .sal-box > div { flex: 1; border: 1px solid #d9cff0; border-radius: 8px; padding: 7px 12px; }
    .sal-box .sal-main { flex: 1.4; background: #4c1c82; color: #fff; border-color: #4c1c82; }
    .sal-l { font-size: 9.5px; text-transform: uppercase; letter-spacing: .06em; opacity: .85; }
    .sal-v { font-size: 24px; font-weight: 800; }
    .sal-v2 { font-size: 16px; font-weight: 700; margin-top: 3px; }
    .sum { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 12px; }
    .sum th { text-align: left; font-size: 9.5px; text-transform: uppercase; letter-spacing: .05em; color: #5b5370; border-bottom: 1.5px solid #d9cff0; padding: 4px 8px; }
    .sum td { padding: 4px 8px; border-bottom: 1px solid #efe9f8; }
    .sum tfoot td { font-weight: 800; background: #f3eefb; border-bottom: 0; }
    .sum .c { text-align: center; width: 70px; }
    .sum .r { text-align: right; white-space: nowrap; width: 140px; }
    .chart { margin-top: 4mm; border: 1px solid #e4dcf3; border-radius: 10px; padding: 5mm 6mm; }
    .chart-t { font-size: 10px; text-transform: uppercase; letter-spacing: .06em; color: #5b5370; font-weight: 700; margin-bottom: 4mm; }
    .bar-row { display: grid; grid-template-columns: 62mm 1fr auto; align-items: center; gap: 4mm; margin-bottom: 4mm; font-size: 11.5px; }
    .bar-l { font-weight: 600; }
    .bar-track { background: #f3eefb; border-radius: 6px; height: 9mm; overflow: hidden; }
    .bar { height: 100%; background: linear-gradient(90deg, #6224a2, #7c3aed); border-radius: 6px; display: flex; align-items: center; justify-content: flex-end; padding-right: 3mm; min-width: 9mm; }
    .bar span { color: #fff; font-weight: 800; font-size: 14px; }
    .bar-m { font-weight: 800; color: #4c1c82; white-space: nowrap; min-width: 26mm; text-align: right; }
    .tp-note { font-size: 9px; color: #5b5370; margin: 1mm 0 0; }
    .tp-sign { display: flex; gap: 24px; margin-top: auto; padding-top: 4mm; }
    .tp-sign div { flex: 1; border-top: 1px solid #b9b0cc; padding-top: 4px; color: #5b5370; font-size: 9.5px; height: 16mm; }
  </style></head><body><div class="page">${body}</div></body></html>`;
}

/** Regroupe les lignes de salaire d'un professeur par classe et matière (élève compté une fois par groupe). */
export function groupSalaryLines(lines = []) {
  const groups = new Map();
  for (const line of lines) {
    const title = `${line.level_name || '—'} — ${line.subject_name || 'Matière'}`;
    if (!groups.has(title)) groups.set(title, new Map());
    const g = groups.get(title);
    const key = String(line.student_id ?? line.student_name);
    const cur = g.get(key) || { name: line.student_name, paid: 0, share: 0 };
    cur.paid += Number(line.subject_pool || 0);
    cur.share += Number(line.teacher_share || 0);
    g.set(key, cur);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'fr'))
    .map(([title, map]) => {
      const students = [...map.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'fr', { sensitivity: 'base' }));
      return { title, students, subtotal: Math.round(students.reduce((a, x) => a + x.share, 0) * 100) / 100 };
    });
}

export function buildCenterReportHtml(data) {
  const logo = data.logoDataUri || null;
  const classes = data.classes || [];
  const s = data.summary || {};
  const body = `
    ${reportHeaderHtml(data.school_name, `Rapport du centre`, logo)}
    <div class="meta-row">
      <span><strong>Période :</strong> ${esc(data.period_label)}</span>
      <span><strong>Généré le :</strong> ${formatDateFr(data.generated_at)}</span>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><div class="label">Élèves</div><div class="value">${s.total_students ?? 0}</div></div>
      <div class="kpi"><div class="label">Ont payé</div><div class="value">${s.paid_students ?? 0}</div></div>
      <div class="kpi"><div class="label">Pas encore payé</div><div class="value">${s.unpaid_current ?? 0}</div></div>
      <div class="kpi"><div class="label">Retard &gt; 1 mois</div><div class="value">${s.overdue_over_month ?? 0}</div></div>
    </div>
    ${chartBlock(
      [
        { label: 'Ont payé', value: s.paid_students ?? 0, color: '#4aa37c' },
        { label: 'Pas encore payé', value: s.unpaid_current ?? 0, color: '#e1a540' },
        { label: 'Retard > 1 mois', value: s.overdue_over_month ?? 0, color: '#e8506f' },
      ],
      { format: (n) => `${n} élève${n > 1 ? 's' : ''}`, centerTop: String(s.total_students ?? 0), centerBottom: 'élèves' }
    )}
    ${
      classes.length
        ? `<h2 class="section-title">Taux de paiement par classe</h2>
    <table class="report-table"><thead><tr><th>Classe</th><th>Élèves</th><th>Ont payé</th><th style="width:40%">Progression</th></tr></thead><tbody>
    ${classes
      .map((cls) => {
        const t = Number(cls.summary?.total_students || 0);
        const p = Number(cls.summary?.paid_students || 0);
        const pct = t > 0 ? Math.round((p / t) * 100) : 0;
        return `<tr><td><strong>${esc(cls.level_name)}</strong></td><td>${t}</td><td>${p}</td><td><div style="display:flex;align-items:center;gap:8px"><div class="bar" style="flex:1"><i style="width:${pct}%"></i></div><strong>${pct} %</strong></div></td></tr>`;
      })
      .join('')}
    </tbody></table>`
        : ''
    }
    ${
      classes.length === 0
        ? '<p>Aucune classe avec des élèves pour cette période.</p>'
        : classes
            .map(
              (cls) => `
      <h2 class="section-title">${esc(cls.level_name)} — ${cls.summary?.total_students ?? 0} élève${(cls.summary?.total_students ?? 0) > 1 ? 's' : ''}</h2>
      ${
        (cls.subjects || []).length
          ? `<table class="report-table">
        <thead><tr><th>Matière</th><th>Professeur</th><th>Inscrits</th><th>Payés</th></tr></thead>
        <tbody>
          ${cls.subjects
            .map(
              (sub) => `<tr>
            <td>${esc(sub.subject_name)}</td>
            <td>${esc(sub.teacher_name || '—')}</td>
            <td>${sub.enrolled_count ?? 0}</td>
            <td>${sub.paid_count ?? 0}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>`
          : ''
      }
      ${renderPaymentTrackingTables({
        payment_lists: cls.payment_lists,
        not_enrolled: cls.not_enrolled,
        show_student_subjects: true,
      })}`
            )
            .join('')
    }
  `;
  return wrapReport(`Centre — ${data.period_label}`, body, { logoDataUri: logo });
}