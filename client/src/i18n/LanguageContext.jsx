import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { dictionaries, defaultLang } from './translations';

const LANG_KEY = 'gsm_lang';
const LanguageContext = createContext(null);

function lookup(dict, path) {
  return path.split('.').reduce((acc, key) => (acc && acc[key] != null ? acc[key] : undefined), dict);
}

export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(() => localStorage.getItem(LANG_KEY) || defaultLang);

  const setLang = useCallback((next) => {
    const value = next === 'ar' ? 'ar' : 'fr';
    setLangState(value);
    localStorage.setItem(LANG_KEY, value);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang === 'ar' ? 'ar' : 'fr';
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.body.classList.toggle('rtl', lang === 'ar');
  }, [lang]);

  const t = useCallback(
    (key) => {
      const fromCurrent = lookup(dictionaries[lang], key);
      if (fromCurrent != null) return fromCurrent;
      const fromFr = lookup(dictionaries.fr, key);
      return fromFr != null ? fromFr : key;
    },
    [lang]
  );

  const value = useMemo(() => ({ lang, setLang, t, isRtl: lang === 'ar' }), [lang, setLang, t]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useI18n must be used within LanguageProvider');
  return ctx;
}
