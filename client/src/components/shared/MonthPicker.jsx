import React from 'react';
import { formatMonthLabel } from '../../utils/month';

function shiftMonth(monthStr, delta) {
  const [y, m] = monthStr.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function MonthPicker({ month, onChange }) {
  return (
    <div className="month-picker">
      <button type="button" className="btn secondary btn-sm" onClick={() => onChange(shiftMonth(month, -1))} aria-label="Mois précédent">
        ‹
      </button>
      <span className="month-picker-label">{formatMonthLabel(month)}</span>
      <button type="button" className="btn secondary btn-sm" onClick={() => onChange(shiftMonth(month, 1))} aria-label="Mois suivant">
        ›
      </button>
    </div>
  );
}
