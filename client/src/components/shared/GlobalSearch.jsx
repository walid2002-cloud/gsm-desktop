import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useI18n } from '../../i18n/LanguageContext';

export default function GlobalSearch({ basePath }) {
  const nav = useNavigate();
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const wrapRef = React.useRef(null);

  useEffect(() => {
    if (q.trim().length < 2) {
      setData(null);
      return;
    }
    const timer = setTimeout(() => {
      api('/search?q=' + encodeURIComponent(q.trim()))
        .then(setData)
        .catch(() => setData(null));
    }, 220);
    return () => clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    function onDoc(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  function pick(kind, item) {
    setQ('');
    setOpen(false);
    if (kind === 'student') nav(`${basePath}/eleves?student=${item.id}`);
    else if (kind === 'teacher') {
      if (basePath === '/adm') nav(`/adm/profs?tab=paie&teacher=${item.id}`);
    } else if (kind === 'receipt') nav(`${basePath === '/adm' ? '/adm/finances?tab=encaissements' : '/sec/recus'}`);
    else if (kind === 'class') nav(basePath === '/adm' ? `/adm/classes` : `${basePath}/eleves`);
  }

  const groups = [
    { key: 'students', kind: 'student', label: t('nav.students'), items: data?.students || [] },
    { key: 'teachers', kind: 'teacher', label: t('nav.teachers'), items: data?.teachers || [] },
    { key: 'receipts', kind: 'receipt', label: t('nav.receipts'), items: data?.receipts || [] },
    { key: 'classes', kind: 'class', label: t('nav.classes'), items: data?.classes || [] },
  ];
  const empty = groups.every((g) => g.items.length === 0);

  return (
    <div className="global-search" ref={wrapRef}>
      <Search className="global-search-icon" size={17} aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        placeholder={t('search')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      <kbd className="global-search-kbd" aria-hidden="true">Ctrl K</kbd>
      {open && q.trim().length >= 2 && (
        <div className="global-search-results">
          {empty && <div className="search-empty">{t('noResults')}</div>}
          {groups.map(
            (g) =>
              g.items.length > 0 && (
                <div key={g.key}>
                  <div className="search-group-label">{g.label}</div>
                  {g.items.map((item) => (
                    <button
                      key={`${g.key}-${item.id || item.receipt_number}`}
                      type="button"
                      className="search-item"
                      onClick={() => pick(g.kind, item)}
                    >
                      <strong>
                        {item.full_name || item.receipt_number || item.name}
                        {item.code && <span className="student-id">{item.code}</span>}
                      </strong>
                      <span>
                        {item.level_name || item.phone || item.student_name || item.cycle || ''}
                      </span>
                    </button>
                  ))}
                </div>
              )
          )}
        </div>
      )}
    </div>
  );
}
