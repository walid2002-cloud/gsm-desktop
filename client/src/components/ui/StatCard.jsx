import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import CountUp from './CountUp';

/**
 * Carte chiffre clé : icône colorée, valeur animée, squelette pendant le chargement.
 * tone : violet | green | blue | amber | red | pink | teal | slate
 */
export default function StatCard({
  icon: Icon,
  label,
  value,
  format,
  tone = 'violet',
  hint,
  onClick,
  loading = false,
  valueClass = '',
  className = '',
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`card stat stat-v2 tone-${tone}${onClick ? ' stat-clickable' : ''}${loading ? ' is-loading' : ''} ${className}`.trim()}
    >
      <div className="stat-v2-head">
        {Icon && (
          <span className="stat-icon" aria-hidden="true">
            <Icon size={18} strokeWidth={2.2} />
          </span>
        )}
        <div className="label">{label}</div>
        {onClick && <ArrowUpRight className="stat-v2-arrow" size={16} aria-hidden="true" />}
      </div>
      <div className={`value ${valueClass}`.trim()}>
        {loading ? <span className="skeleton skeleton-value" /> : <CountUp value={value} format={format} />}
      </div>
      {hint != null && (
        <span className="stat-click-hint">{loading ? <span className="skeleton skeleton-text" /> : hint}</span>
      )}
    </Tag>
  );
}
