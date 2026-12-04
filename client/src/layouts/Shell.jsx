import React, { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api/client';
import GlobalSearch from '../components/shared/GlobalSearch';
import LanguageSwitcher from '../components/shared/LanguageSwitcher';
import Logo from '../components/shared/Logo';
import { usePaymentRefresh } from '../context/DataRefreshContext';
import { useLivePolling } from '../hooks/useLivePolling';
import { useI18n } from '../i18n/LanguageContext';

export default function AdminShell({ links, title, subtitle, variant }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { t } = useI18n();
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

  useLivePolling(loadAlertCount, 60000);

  usePaymentRefresh(loadAlertCount);

  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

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
          ☰
          {alertCount > 0 && <span className="nav-badge">{alertCount}</span>}
        </button>
        <Logo size={28} />
        <span className="mobile-topbar-title">GSM Mohammedia · {title}</span>
      </header>
      {menuOpen && <div className="mobile-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className="sidebar">
        <div className="brand">
          <Logo size={36} />
          <span className="brand-text">
            GSM Mohammedia
            <small>{title}</small>
          </span>
        </div>
        {subtitle && <div className="sidebar-subtitle">{subtitle}</div>}
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.to === '/sec' || l.to === '/adm'}
            className={({ isActive }) => 'navlink' + (isActive ? ' active' : '')}
          >
            {l.label}
            {l.badge && alertCount > 0 && <span className="nav-badge">{alertCount}</span>}
          </NavLink>
        ))}
        <div className="sidebar-footer">
          <LanguageSwitcher compact />
          <div className="sidebar-user">{user?.name}</div>
          <NavLink to="/change-password?volontaire=1" className="navlink">
            {t('changeMyPassword')}
          </NavLink>
          <button
            className="btn ghost"
            style={{ width: '100%', color: '#ede7f6' }}
            onClick={() => {
              logout();
              navigate('/login');
            }}
          >
            {t('logout')}
          </button>
        </div>
      </aside>
      <main className="main">
        <div className="main-top">
          <GlobalSearch basePath={basePath} />
        </div>
        <Outlet />
      </main>
    </div>
  );
}
