import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import LanguageSwitcher from '../components/shared/LanguageSwitcher';
import Logo from '../components/shared/Logo';
import { useI18n } from '../i18n/LanguageContext';

export default function Login() {
  const { user, login } = useAuth();
  const { t } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) {
    if (user.must_change_password) return <Navigate to="/change-password" replace />;
    return <Navigate to={user.role === 'SECRETAIRE' ? '/sec' : '/adm'} replace />;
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
    <div className="login-wrap">
      <div className="card login-card">
        <div className="login-brand">
          <Logo size={72} />
          <div>
            <div className="login-brand-name">GSM Mohammedia</div>
            <div className="muted">{t('loginTitle')}</div>
          </div>
        </div>
        <LanguageSwitcher />
        <form onSubmit={onSubmit} style={{ marginTop: 12 }}>
          <div className="field">
            <label>{t('email')}</label>
            <input
              type="email"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
            />
          </div>
          <div className="field">
            <label>{t('password')}</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>
          {error && (
            <div style={{ color: 'var(--danger)', fontSize: 14, marginBottom: 10 }}>{error}</div>
          )}
          <button className="btn" disabled={busy} style={{ width: '100%' }}>
            {busy ? t('signingIn') : t('signIn')}
          </button>
        </form>
      </div>
    </div>
  );
}
