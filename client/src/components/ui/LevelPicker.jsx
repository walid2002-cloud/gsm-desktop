import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, GraduationCap, School } from 'lucide-react';
import { levelsGroupedForSelect } from '../../utils/cycles';

const CYCLE_ICON = { lycee: GraduationCap, college: School, primaire: BookOpen };

/**
 * Sélecteur de classe moderne (remplace la liste déroulante du système).
 * value / onChange travaillent avec l'identifiant en texte, comme un <select>.
 */
export default function LevelPicker({
  levels = [],
  value,
  onChange,
  placeholder = 'Choisir une classe',
  disabled = false,
  required = false,
  ariaLabel = 'Classe',
  allowEmpty = false,
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef(null);
  const listId = useId();
  const groups = useMemo(() => levelsGroupedForSelect(levels), [levels]);
  const flat = useMemo(() => groups.flatMap((g) => g.levels.map((l) => ({ ...l, cycle: g.cycle, cycleLabel: g.label }))), [groups]);
  const selected = flat.find((l) => String(l.id) === String(value ?? ''));

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [open]);

  useEffect(() => {
    if (open) setActive(Math.max(0, flat.findIndex((l) => String(l.id) === String(value ?? ''))));
  }, [open, flat, value]);

  function choose(id) {
    onChange?.(id == null ? '' : String(id));
    setOpen(false);
  }

  function onKey(e) {
    if (disabled) return;
    if (!open && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(flat.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (flat[active]) choose(flat[active].id);
    }
  }

  const SelIcon = selected ? CYCLE_ICON[selected.cycle] || GraduationCap : GraduationCap;
  let idx = -1;

  return (
    <div className={`level-picker ${open ? 'open' : ''} ${disabled ? 'disabled' : ''}`} ref={rootRef}>
      <button
        type="button"
        className="level-picker-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
      >
        <span className={`level-picker-icon cycle-${selected?.cycle || 'none'}`}>
          <SelIcon size={16} />
        </span>
        <span className="level-picker-text">
          {selected ? (
            <>
              <strong>{selected.name}</strong>
              <small>{selected.cycleLabel}</small>
            </>
          ) : (
            <span className="level-picker-placeholder">{placeholder}</span>
          )}
        </span>
        <ChevronDown size={16} className="level-picker-chevron" />
      </button>
      {required && (
        <input
          className="level-picker-required"
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value ?? ''}
          onChange={() => {}}
          onFocus={() => setOpen(true)}
        />
      )}
      {open && (
        <div className="level-picker-panel" role="listbox" id={listId} aria-label={ariaLabel}>
          {allowEmpty && (
            <button type="button" className="level-picker-item empty" onClick={() => choose('')}>
              <span>{placeholder}</span>
            </button>
          )}
          {groups.map((g) => {
            const Icon = CYCLE_ICON[g.cycle] || GraduationCap;
            return (
              <div key={g.cycle} className="level-picker-group">
                <div className="level-picker-group-title">
                  <Icon size={13} /> {g.label}
                </div>
                {g.levels.map((l) => {
                  idx += 1;
                  const isSel = String(l.id) === String(value ?? '');
                  const myIdx = idx;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      role="option"
                      aria-selected={isSel}
                      className={`level-picker-item cycle-${g.cycle} ${isSel ? 'selected' : ''} ${active === myIdx ? 'active' : ''}`}
                      onMouseEnter={() => setActive(myIdx)}
                      onClick={() => choose(l.id)}
                    >
                      <span className="dot" />
                      <span className="name">{l.name}</span>
                      {isSel && <Check size={16} className="check" />}
                    </button>
                  );
                })}
              </div>
            );
          })}
          {flat.length === 0 && <div className="level-picker-empty">Aucune classe</div>}
        </div>
      )}
    </div>
  );
}
