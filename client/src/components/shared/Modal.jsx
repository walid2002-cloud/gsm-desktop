import React, { useEffect, useRef } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

export default function Modal({ title, children, onClose, wide }) {
  const overlayRef = useRef(null);

  useEffect(() => {
    function onKey(e) {
      if (e.key !== 'Escape') return;
      // Avec des modales empilées, seule celle du dessus se ferme.
      const overlays = document.querySelectorAll('.modal-overlay');
      if (overlays[overlays.length - 1] === overlayRef.current) onClose?.();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      ref={overlayRef}
      className="modal-overlay"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} className={`card modal-panel ${wide ? 'modal-wide' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{title}</h3>
          <button type="button" className="modal-close allow-readonly" onClick={onClose} aria-label="Fermer" title="Fermer">
            <X size={18} />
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
    <div className={`toast toast-${type}`} role="status">
      {type === 'success' ? (
        <CheckCircle2 className="toast-icon" size={18} aria-hidden="true" />
      ) : type === 'error' ? (
        <AlertTriangle className="toast-icon" size={18} aria-hidden="true" />
      ) : (
        <Info className="toast-icon" size={18} aria-hidden="true" />
      )}
      <span>{message}</span>
      {onClose && (
        <button type="button" className="toast-close" onClick={onClose} aria-label="Fermer">
          <X size={16} />
        </button>
      )}
    </div>
  );
}
