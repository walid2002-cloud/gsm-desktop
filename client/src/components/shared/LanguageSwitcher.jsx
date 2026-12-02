import React from 'react';
import { useI18n } from '../../i18n/LanguageContext';

export default function LanguageSwitcher({ compact = false }) {
  const { lang, setLang, t } = useI18n();
  return (
    <div className={`lang-switcher${compact ? ' compact' : ''}`} role="group" aria-label="Language">
      <button type="button" className={lang === 'fr' ? 'active' : ''} onClick={() => setLang('fr')}>
        {t('lang.fr')}
      </button>
      <button type="button" className={lang === 'ar' ? 'active' : ''} onClick={() => setLang('ar')}>
        {t('lang.ar')}
      </button>
    </div>
  );
}
