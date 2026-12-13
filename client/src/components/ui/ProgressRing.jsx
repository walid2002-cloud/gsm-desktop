import React from 'react';

/** Anneau de progression (0–100 %) avec le pourcentage au centre. */
export default function ProgressRing({ pct = 0, size = 64, stroke = 7, color = '#6d28d9', label }) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="progress-ring" style={{ width: size, height: size }} title={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#efedf4" strokeWidth={stroke} />
        <circle
          className="progress-ring-bar"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(p / 100) * c} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span style={{ color }}>{Math.round(p)}%</span>
    </div>
  );
}
