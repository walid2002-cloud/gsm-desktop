import React from 'react';

export default function Modal({ title, children, onClose, wide }) {
  return (
    <div
      className="modal-overlay"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={`card modal-panel ${wide ? 'modal-wide' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{title}</h3>
          <button type="button" className="btn secondary btn-sm allow-readonly" onClick={onClose}>
            Fermer
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toast({ type, message, onClose }) {
  if (!message) return null;
  return (
    <div className={`toast toast-${type}`}>
      <span>{message}</span>
      {onClose && (
        <button type="button" className="toast-close" onClick={onClose}>
          ×
        </button>
      )}
    </div>
  );
}
