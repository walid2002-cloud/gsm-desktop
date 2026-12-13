import React, { useState } from 'react';

export const DONUT_COLORS = ['#e8506f', '#5150ef', '#e1a540', '#4aa37c', '#9b5de5', '#22a6c4', '#f07a3a', '#64748b'];

/**
 * Diagramme en anneau + légende détaillée (montant, %, sous-ligne).
 * segments : [{ label, value, color?, sub?, display? }]
 */
export default function DonutChart({
  title,
  aside,
  segments = [],
  centerLabel,
  centerValue,
  centerUnit,
  footer,
  format = (n) => String(Math.round(n)),
  size = 220,
  thickness = 30,
  onSelect,
}) {
  const [hover, setHover] = useState(null);
  const items = segments
    .map((s, i) => ({ ...s, value: Math.max(0, Number(s.value) || 0), color: s.color || DONUT_COLORS[i % DONUT_COLORS.length] }));
  const total = items.reduce((a, s) => a + s.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const gap = items.filter((s) => s.value > 0).length > 1 ? 3 : 0;
  let offset = 0;

  return (
    <div className="card donut-card">
      {(title || aside) && (
        <div className="donut-head">
          {title && <h3>{title}</h3>}
          {aside && <span className="muted">{aside}</span>}
        </div>
      )}
      <div className="donut-body">
        <div className="donut-svg-wrap" style={{ width: size, height: size }}>
          <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={title || 'Diagramme'}>
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#efedf4" strokeWidth={thickness} />
            {total > 0 &&
              items.map((s, i) => {
                const len = (s.value / total) * c;
                const dash = Math.max(0, len - gap);
                const el = (
                  <circle
                    key={s.label}
                    className="donut-seg"
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={hover === i ? thickness + 6 : thickness}
                    strokeDasharray={`${dash} ${c - dash}`}
                    strokeDashoffset={-offset}
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                    style={{ animationDelay: `${i * 90}ms` }}
                    onMouseEnter={() => setHover(i)}
                    onMouseLeave={() => setHover(null)}
                  />
                );
                offset += len;
                return el;
              })}
          </svg>
          <div className="donut-center">
            <span>{hover != null ? items[hover].label : centerLabel}</span>
            <strong>{hover != null ? items[hover].display ?? format(items[hover].value) : centerValue}</strong>
            {hover == null && centerUnit && <small>{centerUnit}</small>}
            {hover != null && total > 0 && <small>{Math.round((items[hover].value / total) * 100)} %</small>}
          </div>
        </div>
        <ul className="donut-legend">
          {items.map((s, i) => {
            const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
            const Tag = onSelect ? 'button' : 'div';
            return (
              <li key={s.label}>
                <Tag
                  type={onSelect ? 'button' : undefined}
                  className={`donut-legend-row${hover === i ? ' is-hover' : ''}${onSelect ? ' is-link' : ''}`}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onClick={onSelect ? () => onSelect(s, i) : undefined}
                >
                  <span className="donut-swatch" style={{ background: s.color }} />
                  <span className="donut-legend-main">
                    <strong>{s.label}</strong>
                    {s.sub && <span className="muted">{s.sub}</span>}
                  </span>
                  <span className="donut-legend-value">
                    <strong>{s.display ?? format(s.value)}</strong>
                    <span className="muted">{pct} %</span>
                  </span>
                </Tag>
              </li>
            );
          })}
        </ul>
      </div>
      {footer && <p className="donut-footer muted">{footer}</p>}
    </div>
  );
}
