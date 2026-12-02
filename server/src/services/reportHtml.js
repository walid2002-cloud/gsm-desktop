const { getLogoDataUri, formatDateFr } = require('./reportData');

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function reportStyles(landscape = false) {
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

function renderPaymentTrackingTables(data) {
  const lists = data.payment_lists || { paid: [], unpaid: [], overdue_over_month: [] };
  const paid = lists.paid || [];
  const unpaid = lists.unpaid || [];
  const overdue = lists.overdue_over_month || [];
  return `
    <h2 class="section-title">Élèves qui ont payé (${paid.length})</h2>
    <table class="report-table">
      <thead><tr><th>Nom</th><th>Montant payé</th><th>Date du paiement</th></tr></thead>
      <tbody>
        ${
          paid.length === 0
            ? emptyRow(3, 'Aucun élève n’a encore payé pour ce mois.')
            : paid
                .map(
                  (st) => `<tr>
          <td>${esc(st.full_name)}</td>
          <td>${Math.round(st.paid_amount || 0)} DH</td>
          <td>${esc(st.payment_date_label || formatDateFr(st.payment_date))}</td>
        </tr>`
                )
                .join('')
        }
      </tbody>
    </table>

    <h2 class="section-title">Élèves qui n’ont pas encore payé (${unpaid.length})</h2>
    <table class="report-table">
      <thead><tr><th>Nom</th><th>Montant dû</th><th>Date d’échéance</th></tr></thead>
      <tbody>
        ${
          unpaid.length === 0
            ? emptyRow(3, 'Tous les élèves concernés ont payé ou sont en retard de plus d’un mois.')
            : unpaid
                .map(
                  (st) => `<tr>
          <td>${esc(st.full_name)}</td>
          <td>${Math.round(st.amount_due || 0)} DH</td>
          <td>${esc(st.due_date_label || formatDateFr(st.due_date))}</td>
        </tr>`
                )
                .join('')
        }
      </tbody>
    </table>

    <h2 class="section-title">Retard de plus d’un mois (${overdue.length})</h2>
    <table class="report-table">
      <thead><tr><th>Nom</th><th>Montant dû</th><th>Échéance</th><th>Jours de retard</th></tr></thead>
      <tbody>
        ${
          overdue.length === 0
            ? emptyRow(4, 'Aucun retard de plus d’un mois.')
            : overdue
                .map(
                  (st) => `<tr>
          <td>${esc(st.full_name)}</td>
          <td>${Math.round(st.amount_due || 0)} DH</td>
          <td>${esc(st.due_date_label || formatDateFr(st.due_date))}</td>
          <td>${st.days_late || 0} jour${st.days_late > 1 ? 's' : ''}</td>
        </tr>`
                )
                .join('')
        }
      </tbody>
    </table>
  `;
}

function statusClass(status) {
  if (status === 'paye') return 'status-paid';
  if (status === 'en_retard') return 'status-late';
  if (status === 'partiel') return 'status-partial';
  return 'status-unpaid';
}

function wrapReport(title, bodyHtml, { landscape = false } = {}) {
  const logo = getLogoDataUri();
  const logoHtml = logo ? `<img class="report-logo" src="${logo}" alt="GSM" />` : '';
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
    <span>GSM Sidi Moumen</span>
  </div>
</body>
</html>`;
}

function renderClassReport(data) {
  const s = data.summary;
  const body = `
    <header class="report-header">
      ${getLogoDataUri() ? `<img class="report-logo" src="${getLogoDataUri()}" alt="GSM" />` : ''}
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

    <h2 class="section-title">Résumé — ${esc(data.period_label)}${data.scope_label ? ` · ${esc(data.scope_label)}` : ''}</h2>
    <div class="kpi-grid">
      <div class="kpi"><div class="label">Total élèves</div><div class="value">${s.total_students}</div></div>
      <div class="kpi"><div class="label">Ont payé</div><div class="value">${s.paid_students}</div></div>
      <div class="kpi"><div class="label">Pas encore payé</div><div class="value">${s.unpaid_current ?? Math.max(0, (s.unpaid_students || 0) - (s.overdue_over_month || 0))}</div></div>
      <div class="kpi"><div class="label">Retard &gt; 1 mois</div><div class="value">${s.overdue_over_month ?? s.late_students ?? 0}</div></div>
    </div>

    ${renderPaymentTrackingTables(data)}

    <h2 class="section-title">Résumé des matières</h2>
    <table class="report-table">
      <thead>
        <tr><th>Matière</th><th>Professeur</th><th>Inscrits</th><th>Payés</th><th>Non payés</th></tr>
      </thead>
      <tbody>
        ${data.subjects
          .map(
            (sub) => `<tr>
          <td>${esc(sub.subject_name)}</td>
          <td>${esc(sub.teacher_name)}</td>
          <td>${sub.enrolled_count}</td>
          <td>${sub.paid_count}</td>
          <td>${sub.unpaid_count}</td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  return wrapReport(`Rapport de classe — ${data.level.name}`, body, { landscape: data.landscape });
}

function renderTeacherReport(data) {
  const t = data.totals;
  const body = `
    <header class="report-header">
      ${getLogoDataUri() ? `<img class="report-logo" src="${getLogoDataUri()}" alt="GSM" />` : ''}
      <div class="report-title-block">
        <h1>${esc(data.school_name)}</h1>
        <p class="subtitle">Liste des élèves — ${esc(data.teacher.full_name)}${data.scope_label ? ` · ${esc(data.scope_label)}` : ''}</p>
      </div>
    </header>
    <div class="meta-row">
      <span><strong>Téléphone :</strong> ${esc(data.teacher.phone)}</span>
      <span><strong>Période :</strong> ${esc(data.period_label)}</span>
      <span><strong>Généré le :</strong> ${formatDateFr(data.generated_at)}</span>
    </div>

    <h2 class="section-title">Classes et matières</h2>
    <table class="report-table">
      <thead>
        <tr><th>Classe</th><th>Matière</th><th>Tarif prof / élève</th><th>Élèves</th><th>Payés</th><th>Non payés</th></tr>
      </thead>
      <tbody>
        ${data.assignments
          .map(
            (a) => `<tr>
          <td>${esc(a.level_name)}</td>
          <td>${esc(a.subject_name)}</td>
          <td>${esc(a.rate_label)}</td>
          <td>${a.student_count}</td>
          <td>${a.paid_student_count}</td>
          <td>${a.unpaid_student_count}</td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table>

    <h2 class="section-title">Liste des élèves par matière</h2>
    ${data.sections
      .map(
        (sec) => `
      <div class="assignment-block">
        <h3>${esc(sec.level_name)} — ${esc(sec.subject_name)} (${sec.student_count} élève${sec.student_count > 1 ? 's' : ''})</h3>
        ${
          sec.payment_lists
            ? renderPaymentTrackingTables({ payment_lists: sec.payment_lists })
            : `<table class="report-table">
          <thead>
            <tr>
              <th>Nom élève</th><th>Classe</th><th>Matière</th><th>Prix mensuel</th><th>Part matière</th><th>Statut</th><th>Montant prof</th>
            </tr>
          </thead>
          <tbody>
            ${sec.students
              .map(
                (st) => `<tr>
              <td>${esc(st.full_name)}</td>
              <td>${esc(st.level_name)}</td>
              <td>${esc(st.subject_name)}</td>
              <td>${Math.round(st.monthly_price)} DH</td>
              <td>${Math.round(st.subject_amount)} DH</td>
              <td class="${statusClass(st.payment_status)}">${esc(st.payment_label)}</td>
              <td>${Math.round(st.teacher_amount)} DH</td>
            </tr>`
              )
              .join('')}
          </tbody>
        </table>`
        }
      </div>`
      )
      .join('')}

    <div class="totals-box">
      <h3>Total professeur — ${esc(data.period_label)}</h3>
      <div class="totals-grid">
        <div class="item"><span>Élèves</span><strong>${t.total_students}</strong></div>
        <div class="item"><span>Payés</span><strong>${t.paid_students}</strong></div>
        <div class="item"><span>Non payés</span><strong>${t.unpaid_students}</strong></div>
        <div class="item"><span>Dû au professeur</span><strong>${Math.round(t.teacher_due)} DH</strong></div>
        <div class="item"><span>Déjà payé</span><strong>${Math.round(t.teacher_paid)} DH</strong></div>
        <div class="item"><span>Reste à verser</span><strong>${Math.round(t.teacher_balance)} DH</strong></div>
      </div>
    </div>
  `;
  return wrapReport(`Fiche professeur — ${data.teacher.full_name}`, body, { landscape: data.landscape });
}

function renderStudentReport(data) {
  const st = data.student;
  const sub = data.subscription;
  const body = `
    <header class="report-header">
      ${getLogoDataUri() ? `<img class="report-logo" src="${getLogoDataUri()}" alt="GSM" />` : ''}
      <div class="report-title-block">
        <h1>${esc(data.school_name)}</h1>
        <p class="subtitle">Fiche élève — ${esc(st.full_name)}</p>
      </div>
    </header>
    <div class="meta-row">
      <span><strong>Classe :</strong> ${esc(st.level_name)}</span>
      <span><strong>Téléphone :</strong> ${esc(st.phone)}</span>
      <span><strong>Généré le :</strong> ${formatDateFr(data.generated_at)}</span>
    </div>

    <h2 class="section-title">Informations</h2>
    <table class="report-table">
      <tbody>
        <tr><td><strong>Nom</strong></td><td>${esc(st.full_name)}</td></tr>
        <tr><td><strong>Classe</strong></td><td>${esc(st.level_name)}</td></tr>
        <tr><td><strong>Matières</strong></td><td>${sub ? esc(sub.subjects) : '—'}</td></tr>
        <tr><td><strong>Prix mensuel</strong></td><td>${sub ? `${Math.round(sub.monthly_price)} DH` : '—'}</td></tr>
        <tr><td><strong>Prochaine échéance</strong></td><td>${sub ? esc(sub.due_date_label) : '—'}</td></tr>
        <tr><td><strong>Statut paiement</strong></td><td class="${sub ? statusClass(sub.payment_status) : ''}">${sub ? esc(sub.payment_label) : 'Non inscrit'}</td></tr>
      </tbody>
    </table>

    <h2 class="section-title">Historique récent des paiements</h2>
    ${
      data.payments.length === 0
        ? '<p>Aucun paiement enregistré.</p>'
        : `<table class="report-table">
      <thead><tr><th>Date</th><th>Montant</th><th>Reçu N°</th></tr></thead>
      <tbody>
        ${data.payments
          .map(
            (p) => `<tr>
          <td>${esc(p.date_label)}</td>
          <td>${Math.round(p.amount)} DH</td>
          <td>${esc(p.receipt)}</td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table>`
    }
  `;
  return wrapReport(`Fiche élève — ${st.full_name}`, body, { landscape: false });
}

function buildReportHtml(data) {
  if (data.type === 'class') return renderClassReport(data);
  if (data.type === 'teacher') return renderTeacherReport(data);
  if (data.type === 'student') return renderStudentReport(data);
  throw new Error('Type de rapport inconnu');
}

module.exports = { buildReportHtml, esc, wrapReport };
