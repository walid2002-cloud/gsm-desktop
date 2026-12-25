import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { prefetchPages } from '../pageLoaders';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  BookOpen,
  CalendarX2,
  Circle,
  CreditCard,
  GraduationCap,
  HandCoins,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  PhoneCall,
  Receipt,
  Settings,
  Users,
  Wallet,
  WalletCards,
  X, Lock, ShieldCheck, ScrollText } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api/client';
import GlobalSearch from '../components/shared/GlobalSearch';
import LanguageSwitcher from '../components/shared/LanguageSwitcher';
import Logo from '../components/shared/Logo';
import { usePaymentRefresh } from '../context/DataRefreshContext';
import { useLivePolling } from '../hooks/useLivePolling';
import { useI18n } from '../i18n/LanguageContext';

/** Icône associée à chaque route du menu (le libellé vient toujours de App.jsx). */
const NAV_ICONS = {
  '/sec': LayoutDashboard,
  '/adm': LayoutDashboard,
  '/sec/eleves': Users,
  '/adm/eleves': Users,
  '/sec/paiements': CreditCard,
  '/sec/profs': GraduationCap,
  '/adm/profs-suivi': GraduationCap,
  '/sec/alertes': Bell,
  '/sec/a-appeler': PhoneCall,
  '/sec/recus': Receipt,
  '/sec/charges': WalletCards,
  '/adm/charges': WalletCards,
  '/sec/absences': CalendarX2,
  '/adm/absences': CalendarX2,
  '/adm/classes': BookOpen,
  '/adm/salaires': HandCoins,
  '/adm/finances': Wallet,
  '/adm/profs-a-regler': HandCoins,
  '/adm/parametres': Settings,
};

function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

export default function AdminShell({ links, title, subtitle, variant }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { t, lang } = useI18n();
  const isSec = variant === 'secretary';
  const basePath = isSec ? '/sec' : '/adm';
  const [alertCount, setAlertCount] = useState(0);

  const loadAlertCount = useCallback(async () => {
    try {
      const d = await api('/alerts/count');
      setAlertCount(d.count || 0);
    } catch {
      setAlertCount(0);
    }
  }, []);

  useEffect(() => {
    loadAlertCount();
  }, [loadAlertCount]);

  useEffect(() => {
    prefetchPages();
  }, []);

  useLivePolling(loadAlertCount, 60000);

  usePaymentRefresh(loadAlertCount);

  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  const todayRaw = new Date().toLocaleDateString(lang === 'ar' ? 'ar-MA' : 'fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const today = todayRaw.charAt(0).toUpperCase() + todayRaw.slice(1);

  function doLogout() {
    logout();
    navigate('/login');
  }

  return (
    <div className={'layout' + (menuOpen ? ' menu-open' : '') + (user?.role === 'ASSOCIE' ? ' role-readonly' : '')}>
      <header className="mobile-topbar">
        <button
          type="button"
          className="mobile-menu-btn"
          aria-label="Menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
          {alertCount > 0 && <span className="nav-badge">{alertCount}</span>}
        </button>
        <Logo size={28} />
        <span className="mobile-topbar-title">{title}</span>
        <button type="button" className="mobile-logout-btn allow-readonly" onClick={doLogout} aria-label={t('logout')} title={t('logout')}>
          <LogOut size={18} />
        </button>
      </header>
      {menuOpen && <div className="mobile-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className="sidebar">
        <div className="brand">
          <Logo size={38} />
          <span className="brand-text">
            GSM Mohammedia
            <small>{title}</small>
          </span>
        </div>
        {subtitle && <div className="sidebar-subtitle">{subtitle}</div>}
        <nav className="sidebar-nav">
          {links.map((l) => {
            const Icon = NAV_ICONS[l.to] || Circle;
            return (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.to === '/sec' || l.to === '/adm'}
                className={({ isActive }) => 'navlink' + (isActive ? ' active' : '')}
              >
                <Icon className="navlink-icon" size={18} strokeWidth={2} aria-hidden="true" />
                <span className="navlink-label">{l.label}</span>
                {l.badge && alertCount > 0 && <span className="nav-badge">{alertCount}</span>}
              </NavLink>
            );
          })}
        </nav>
        <div className="sidebar-footer">
          <LanguageSwitcher compact />
          <div className="sidebar-user-card">
            <span className="avatar" aria-hidden="true">
              {initials(user?.name)}
            </span>
            <span className="sidebar-user-meta">
              <span className="sidebar-user">{user?.name}</span>
              <small>{title}</small>
            </span>
          </div>
          <div className="sidebar-footer-actions">
            <NavLink to="/change-password?volontaire=1" className="navlink navlink-sm">
              <KeyRound className="navlink-icon" size={16} aria-hidden="true" />
              <span className="navlink-label">{t('changeMyPassword')}</span>
            </NavLink>
            <button type="button" className="navlink navlink-sm navlink-logout" onClick={doLogout}>
              <LogOut className="navlink-icon" size={16} aria-hidden="true" />
              <span className="navlink-label">{t('logout')}</span>
            </button>
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="main-top">
          <GlobalSearch basePath={basePath} />
          <div className="main-top-right">
            <span className="main-top-date">{today}</span>
            {isSec && (
              <NavLink to="/sec/alertes" className="icon-btn" aria-label={t('nav.alerts')}>
                <Bell size={18} />
                {alertCount > 0 && <span className="icon-btn-dot">{alertCount > 99 ? '99+' : alertCount}</span>}
              </NavLink>
            )}
            <span className="avatar avatar-sm" title={user?.name}>
              {initials(user?.name)}
            </span>
          </div>
        </div>
        <div className="page-content">
          <Suspense
            fallback={
              <div className="page-loading" aria-busy="true">
                <span className="skeleton" style={{ width: '38%', height: 28 }} />
                <span className="skeleton" style={{ width: '100%', height: 120 }} />
                <span className="skeleton" style={{ width: '100%', height: 260 }} />
              </div>
            }
          >
            <div key={location.pathname} className="page-3d">
              <Outlet />
            </div>
          </Suspense>
          <footer className="app-footer">
            <span className="app-footer-brand">GSM Mohammedia · Gestion du centre · v2.6</span>
            <span className="app-footer-trust">
              <span><Lock size={12} /> Connexion chiffrée</span>
              <span><ShieldCheck size={12} /> Accès selon le rôle</span>
              <span><ScrollText size={12} /> Journal d’activité</span>
            </span>
          </footer>
        </div>
      </main>
    </div>
  );
}
