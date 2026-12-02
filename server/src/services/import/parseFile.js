const XLSX = require('xlsx');

const ALLOWED_EXT = new Set(['csv', 'xlsx', 'xls']);

function getExtension(fileName) {
  const m = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

function parseWorkbook(buffer, fileName) {
  const ext = getExtension(fileName);
  if (!ALLOWED_EXT.has(ext)) {
    throw new Error('Format non supporté. Utilisez .xlsx, .xls ou .csv');
  }
  const opts = { type: 'buffer', raw: false, codepage: 65001 };
  if (ext === 'csv') {
    opts.type = 'buffer';
  }
  const wb = XLSX.read(buffer, opts);
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('Fichier vide');
  const sheet = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  if (!rows.length) throw new Error('Aucune ligne de données trouvée');
  return { rows, sheetNames: wb.SheetNames };
}

function decodeUpload(body) {
  const { fileName, fileBase64 } = body || {};
  if (!fileName || !fileBase64) throw new Error('Fichier requis');
  const buffer = Buffer.from(fileBase64, 'base64');
  if (buffer.length > 8 * 1024 * 1024) throw new Error('Fichier trop volumineux (max 8 Mo)');
  return parseWorkbook(buffer, fileName);
}

function buildTemplateWorkbook(type, levels = [], subjectsByLevel = {}) {
  const wb = XLSX.utils.book_new();
  if (type === 'students') {
    const data = [
      ['Nom complet', 'Téléphone', 'Niveau / Filière', "Date d'entrée"],
      ['Amine Benali', '0612345678', '2ème Bac Sciences Physiques', '01/09/2026'],
      ['Sara Alaoui', '0623456789', '1ère Bac', '01/09/2026'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Élèves');
    const levelsSheet = [['Niveau autorisé', 'Cycle'], ...levels.map((l) => [l.name, l.cycle])];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(levelsSheet), 'Niveaux autorisés');
  } else {
    const data = [
      ['Nom complet', 'Téléphone', 'Email', 'Classe', 'Matière', 'Pourcentage'],
      ['Ahmed El Mansouri', '0612345678', 'ahmed@email.com', '2ème Bac Sciences Physiques', 'Mathématiques', '30'],
      ['Ahmed El Mansouri', '0612345678', '', '2ème Bac Sciences de la Vie et de la Terre', 'Mathématiques', '30'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Professeurs');
    const levelsSheet = [['Classe', 'Matières autorisées (séparées par ;)' ]];
    for (const l of levels) {
      const subs = subjectsByLevel[l.id] || [];
      levelsSheet.push([l.name, subs.map((s) => s.name).join('; ')]);
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(levelsSheet), 'Classes et matières');
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function buildErrorReport(rows, type) {
  const headers =
    type === 'students'
      ? ['Ligne', 'Nom', 'Téléphone', 'Niveau', 'Statut', 'Motif']
      : ['Ligne', 'Nom', 'Classe', 'Matière', 'Statut', 'Motif'];
  const data = [headers];
  for (const r of rows) {
    if (type === 'students') {
      data.push([
        r.line,
        r.full_name || '',
        r.phone || '',
        r.level_raw || '',
        r.status,
        r.message || '',
      ]);
    } else {
      data.push([
        r.line,
        r.full_name || '',
        r.level_raw || '',
        r.subject_raw || '',
        r.status,
        r.message || '',
      ]);
    }
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Erreurs');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  parseWorkbook,
  decodeUpload,
  buildTemplateWorkbook,
  buildErrorReport,
  getExtension,
  ALLOWED_EXT,
};
