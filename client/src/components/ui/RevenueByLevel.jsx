import React from 'react';
import DonutChart from './DonutChart';
import { formatMoney } from '../../utils/format';
import { formatMonthLabel } from '../../utils/month';
import { CYCLE_ORDER } from '../../utils/cycles';

/** « Recettes par niveau » à partir de /class-analytics/monthly-overview. */
export default function RevenueByLevel({ overview, month, onOpen }) {
  if (!overview?.cycles) return null;
  const levels = CYCLE_ORDER.flatMap((c) => overview.cycles[c] || []);
  if (!levels.length) return null;
  const total = levels.reduce((a, l) => a + Number(l.collected_total || 0), 0);
  const students = levels.reduce((a, l) => a + Number(l.total_students || 0), 0);
  return (
    <DonutChart
      title="Recettes par niveau"
      aside={formatMonthLabel(month)}
      centerLabel="Recettes"
      centerValue={formatMoney(total).replace(' DH', '')}
      centerUnit="DH"
      format={formatMoney}
      segments={levels.map((l) => ({
        label: l.level_name,
        value: l.collected_total,
        sub: `${l.total_students} élèves${Number(l.remaining_total) > 0 ? ` · reste ${formatMoney(l.remaining_total)}` : ''}`,
        levelId: l.level_id,
      }))}
      onSelect={onOpen ? (seg) => onOpen(seg.levelId) : undefined}
      footer={`${students} élèves · argent réellement encaissé sur les échéances du mois`}
    />
  );
}
