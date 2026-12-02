import React from 'react';
import logoUrl from '../../assets/gsm-logo.png';

/**
 * Logo officiel GSM. Source unique : toute la plateforme pointe ici,
 * un remplacement d'image suffit à mettre à jour l'application entière.
 */
export default function Logo({ size = 40, rounded = true, className = '', alt = 'GSM' }) {
  return (
    <img
      src={logoUrl}
      alt={alt}
      width={size}
      height={size}
      className={`gsm-logo ${className}`.trim()}
      style={{ borderRadius: rounded ? Math.round(size * 0.22) : 0 }}
    />
  );
}

export { logoUrl };
