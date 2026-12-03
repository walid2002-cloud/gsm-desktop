/** Génération XLSX côté navigateur (templates, erreurs, rapports admin). */

function downloadWorkbook(wb, filename) {
  return import('xlsx').then((XLSX) => {
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  });
}

export async function downloadAoA(filename, sheetName, rows) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheetName);
  await downloadWorkbook(wb, filename);
}

export async function downloadJsonSheet(filename, sheetName, objects) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(objects || []), sheetName);
  await downloadWorkbook(wb, filename);
}

export function buildStudentsTemplateAoA(levels = []) {
  return {
    eleves: [
      ['Nom complet', 'Téléphone', 'Niveau / Filière', "Date d'entrée"],
      ['Amine Benali', '0612345678', '2ème Bac Sciences Physiques', '01/09/2026'],
      ['Sara Alaoui', '0623456789', '1ère Bac', '01/09/2026'],
    ],
    niveaux: [['Niveau autorisé', 'Cycle'], ...levels.map((l) => [l.name, l.cycle])],
  };
}

export function buildTeachersTemplateAoA(levels = [], subjectsByLevel = {}) {
  const classes = [['Classe', 'Matières autorisées (séparées par ;)']];
  for (const l of levels) {
    const subs = subjectsByLevel[l.id] || [];
    classes.push([l.name, subs.map((s) => s.name).join('; ')]);
  }
  return {
    profs: [
      ['Nom complet', 'Téléphone', 'Email', 'Classe', 'Matière', 'Pourcentage'],
      ['Ahmed El Mansouri', '0612345678', 'ahmed@email.com', '2ème Bac Sciences Physiques', 'Mathématiques', '30'],
    ],
    classes,
  };
}

export function buildErrorRows(rows, type) {
  if (type === 'students') {
    return [
      ['Ligne', 'Nom', 'Téléphone', 'Niveau', 'Statut', 'Motif'],
      ...(rows || []).map((r) => [
        r.line || r._line || '',
        r.full_name || '',
        r.phone || r.student_phone || '',
        r.level_raw || '',
        r.status || '',
        r.message || '',
      ]),
    ];
  }
  return [
    ['Ligne', 'Nom', 'Classe', 'Matière', 'Statut', 'Motif'],
    ...(rows || []).map((r) => [
      r.line || r._line || '',
      r.full_name || '',
      r.level_raw || '',
      r.subject_raw || '',
      r.status || '',
      r.message || '',
    ]),
  ];
}

export async function downloadMultiSheet(filename, sheets) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name.slice(0, 31));
  }
  await downloadWorkbook(wb, filename);
}
