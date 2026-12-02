export function monthToPeriod(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    period_start: `${monthStr}-01`,
    period_end: `${monthStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function formatMonthLabel(monthStr) {
  if (!monthStr) return '—';
  const [y, m] = monthStr.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}
