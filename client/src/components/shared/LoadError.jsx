import React from 'react';

export default function LoadError({ message, onRetry }) {
  return (
    <div className="load-error card">
      <p>{message || 'Impossible de charger les données. Réessayer.'}</p>
      {onRetry && (
        <button type="button" className="btn secondary" onClick={onRetry}>
          Réessayer
        </button>
      )}
    </div>
  );
}
