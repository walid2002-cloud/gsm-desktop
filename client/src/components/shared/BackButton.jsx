import React from 'react';
import { ArrowLeft } from 'lucide-react';

/**
 * Bouton Retour réutilisable pour les navigations imbriquées.
 * @param {object} props
 * @param {() => void} props.onClick
 * @param {string} [props.label='Retour']
 * @param {string} [props.ariaLabel]
 */
export default function BackButton({ onClick, label = 'Retour', ariaLabel }) {
  return (
    <button
      type="button"
      className="nav-back-btn"
      onClick={onClick}
      aria-label={ariaLabel || label}
    >
      <ArrowLeft className="nav-back-icon" size={16} aria-hidden="true" />
      {label}
    </button>
  );
}
