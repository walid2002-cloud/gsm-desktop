import React from 'react';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useI18n } from '../../i18n/LanguageContext';

function greeting(lang) {
  const h = new Date().getHours();
  if (lang === 'ar') return h < 18 ? 'صباح الخير' : 'مساء الخير';
  return h < 18 ? 'Bonjour' : 'Bonsoir';
}

/** Bandeau d'accueil animé en haut des tableaux de bord. */
export default function DashboardHero({ subtitle, highlights = [], actions = null }) {
  const { user } = useAuth();
  const { lang } = useI18n();
  const first = String(user?.name || '').split(/\s+/)[0];
  const date = new Date().toLocaleDateString(lang === 'ar' ? 'ar-MA' : 'fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return (
    <section className="dash-hero">
      <div className="dash-hero-glow g1" aria-hidden="true" />
      <div className="dash-hero-glow g2" aria-hidden="true" />
      <div className="dash-hero-grid" aria-hidden="true" />
      <div className="dash-hero-main">
        <span className="dash-hero-date">
          <Sparkles size={14} aria-hidden="true" /> {date.charAt(0).toUpperCase() + date.slice(1)}
        </span>
        <h1>
          {greeting(lang)}
          {first ? `, ${first}` : ''} <span className="wave" aria-hidden="true">👋</span>
        </h1>
        {subtitle && <p>{subtitle}</p>}
        {actions && <div className="dash-hero-actions">{actions}</div>}
      </div>
      {highlights.length > 0 && (
        <div className="dash-hero-highlights">
          {highlights.map((h) =>
            h.onClick ? (
              <button key={h.label} type="button" className="dash-hero-kpi is-link allow-readonly" onClick={h.onClick}>
                <span>
                  {h.label} <ArrowUpRight size={13} aria-hidden="true" />
                </span>
                <strong>{h.value}</strong>
              </button>
            ) : (
              <div key={h.label} className="dash-hero-kpi">
                <span>{h.label}</span>
                <strong>{h.value}</strong>
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
}
