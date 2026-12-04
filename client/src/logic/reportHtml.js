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
      margin: 14mm 12mm 16mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      color: #1a1a1a;
      font-size: 11px;
      line-height: 1.45;
      margin: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .report-header {
      display: flex;
      align-items: center;
      gap: 16px;
      border-bottom: 2px solid #6224a2;
      padding-bottom: 12px;
      margin-bottom: 18px;
    }
    .report-logo {
      width: 56px;
      height: 56px;
      object-fit: contain;
      flex-shrink: 0;
    }
    .report-title-block h1 {
      margin: 0;
      font-size: 20px;
      color: #6224a2;
      letter-spacing: 0.02em;
    }
    .report-title-block .subtitle {
      margin: 4px 0 0;
      color: #555;
      font-size: 12px;
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 16px 24px;
      margin-bottom: 16px;
      color: #444;
      font-size: 10.5px;
    }
    h2.section-title {
      font-size: 13px;
      color: #6224a2;
      border-bottom: 1px solid #d0d7de;
      padding-bottom: 4px;
      margin: 20px 0 10px;
      page-break-after: avoid;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 8px;
    }
    .kpi {
      border: 1px solid #d0d7de;
      border-radius: 6px;
      padding: 8px 10px;
      background: #f8fafc;
    }
    .kpi .label { color: #666; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi .value { font-size: 16px; font-weight: 700; color: #6224a2; margin-top: 2px; }
    table.report-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 10px;
    }
    table.report-table th {
      background: #6224a2;
      color: #fff;
      font-weight: 600;
      text-align: left;
      padding: 6px 8px;
    }
    table.report-table td {
      border-bottom: 1px solid #e5e7eb;
      padding: 5px 8px;
      vertical-align: top;
    }
    table.report-table tr:nth-child(even) td { background: #f9fafb; }
    .status-paid { color: #15803d; font-weight: 600; }
    .status-late { color: #b91c1c; font-weight: 600; }
    .status-partial { color: #b45309; font-weight: 600; }
    .status-unpaid { color: #92400e; font-weight: 600; }
    .assignment-block {
      margin-bottom: 16px;
      page-break-inside: avoid;
    }
    .assignment-block h3 {
      margin: 0 0 6px;
      font-size: 11.5px;
      color: #334155;
    }
    .totals-box {
      margin-top: 20px;
      border: 2px solid #6224a2;
      border-radius: 8px;
      padding: 12px 16px;
      background: #f0f4f8;
      page-break-inside: avoid;
    }
    .totals-box h3 { margin: 0 0 8px; color: #6224a2; font-size: 13px; }
    .totals-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px 16px;
    }
    .totals-grid .item strong { display: block; font-size: 14px; color: #6224a2; }
    .report-footer {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      font-size: 9px;
      color: #888;
      display: flex;
      justify-content: space-between;
      padding: 0 12mm;
    }
    @media print {
      .report-footer { position: fixed; }
    }
  `;
}

function emptyRow(cols, message) {
  return `<tr><td colspan="${cols}" style="color:#666;font-style:italic">${esc(message)}</td></tr>`;
}

function moneyDh(n, exact = false) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '0 DH';
  if (exact) {
    const r = Math.round(x * 100) / 100;
    const text = Number.isInteger(r) ? String(r) : r.toFixed(2).replace('.', ',');
    return `${text} DH`;
  }
  return `${Math.round(x)} DH`;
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
    <header class="report-header">
      ${logo ? `<img class="report-logo" src="${logo}" alt="GSM" />` : ''}
      <div class="report-title-block">
        <h1>${esc(data.school_name)}</h1>
        <p class="subtitle">Rapport de classe — ${esc(data.level.name)}</p>
      </div>
    </header>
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
    <header class="report-header">
      ${logo ? `<img class="report-logo" src="${logo}" alt="GSM" />` : ''}
      <div class="report-title-block">
        <h1>${esc(data.teacher.full_name)}</h1>
        <p class="subtitle">${esc(data.school_name)} — élèves de ce professeur</p>
      </div>
    </header>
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

export function buildCenterReportHtml(data) {
  const logo = data.logoDataUri || null;
  const classes = data.classes || [];
  const s = data.summary || {};
  const body = `
    <header class="report-header">
      ${logo ? `<img class="report-logo" src="${logo}" alt="GSM" />` : ''}
      <div class="report-title-block">
        <h1>${esc(data.school_name)}</h1>
        <p class="subtitle">Rapport du centre</p>
      </div>
    </header>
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