import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import LanguageSwitcher from '../components/shared/LanguageSwitcher';
import Logo from '../components/shared/Logo';
import { useI18n } from '../i18n/LanguageContext';

export default function Login() {
  const { user, login } = useAuth();
  const { t } = useI18n();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) {
    return <Navigate to={user.role === 'ADMIN' ? '/adm' : '/sec'} replace />;
  }

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err.message || 'Connexion impossible');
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
            <div className="login-brand-name">GSM</div>
            <div className="muted">{t('loginTitle')}</div>
          </div>
        </div>
        <LanguageSwitcher />
        <form onSubmit={onSubmit} style={{ marginTop: 12 }}>
          <div className="field">
            <label>{t('username')}</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
          </div>
          <div className="field">
            <label>{t('password')}</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </div>
          {error && (
            <div style={{ color: 'var(--danger)', fontSize: 14, marginBottom: 10 }}>{error}</div>
          )}
          <button className="btn" disabled={busy} style={{ width: '100%' }}>
            {busy ? t('signingIn') : t('signIn')}
          </button>
        </form>
        <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 16, lineHeight: 1.55 }}>
          <div>
            <strong>Admin</strong> : utilisateur <code style={{ fontSize: 11 }}>admin</code> — mot de passe{' '}
            <code style={{ fontSize: 11 }}>AdminGSM2026!</code>
          </div>
          <div style={{ marginTop: 8 }}>
            <strong>Secrétariat</strong> : utilisateur <code style={{ fontSize: 11 }}>secretaire</code> (sans accent) — mot
            de passe <code style={{ fontSize: 11 }}>SecretaireGSM2026!</code> (avec un <strong>i</strong>, pas un é)
          </div>
          <div style={{ marginTop: 8 }}>Après connexion, changez ces mots de passe (écran Comptes pour l’admin).</div>
        </div>
      </div>
    </div>
  );
}
