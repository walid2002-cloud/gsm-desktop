import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import LanguageSwitcher from '../components/shared/LanguageSwitcher';
import Logo from '../components/shared/Logo';
import { Lock, Mail } from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';

export default function Login() {
  const { user, login } = useAuth();
  const { t } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice] = useState(() => {
    try {
      const n = sessionStorage.getItem('gsm_login_notice');
      if (n) sessionStorage.removeItem('gsm_login_notice');
      return n || '';
    } catch {
      return '';
    }
  });
  const [busy, setBusy] = useState(false);

  if (user) {
    if (user.must_change_password) return <Navigate to="/change-password" replace />;
    return <Navigate to={user.role === 'SECRETAIRE' ? '/sec' : user.role === 'PROPRIETAIRE' ? '/proprio' : user.role === 'ELEVE' ? '/eleve' : '/adm'} replace />;
  }

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
    } catch (err) {
      const fromApi = err.status === 401 ? err.data?.error || 'Identifiants incorrects' : err.message;
      setError(fromApi || 'Connexion impossible');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap login-split">
      <section className="login-hero" aria-hidden="true">
        <div className="login-hero-inner">
          <Logo size={64} />
          <h1>GSM Mohammedia</h1>
          <p>{t('loginTagline')}</p>
        </div>
        <div className="login-hero-orb orb-1" />
        <div className="login-hero-orb orb-2" />
      </section>
      <div className="login-panel">
        <div className="card login-card">
          <div className="login-brand">
            <Logo size={52} />
            <div>
              <div className="login-brand-name">GSM Mohammedia</div>
              <div className="muted">{t('loginTitle')}</div>
            </div>
          </div>
          <LanguageSwitcher />
          <form onSubmit={onSubmit} className="login-form">
            <div className="field">
              <label htmlFor="login-email">{t('email')}</label>
              <div className="input-icon">
                <Mail size={17} aria-hidden="true" />
                <input
                  id="login-email"
                  type="email"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="login-password">{t('password')}</label>
              <div className="input-icon">
                <Lock size={17} aria-hidden="true" />
                <input
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>
            </div>
            {notice && !error && <div className="login-notice">{notice}</div>}
            {error && <div className="form-error login-error">{error}</div>}
            <button className="btn btn-lg btn-block" disabled={busy}>
              {busy ? t('signingIn') : t('signIn')}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
