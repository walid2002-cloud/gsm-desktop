import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import Logo from '../components/shared/Logo';
import { useI18n } from '../i18n/LanguageContext';

export default function ForceChangePassword() {
  const { user, loading, changePassword } = useAuth();
  const { t } = useI18n();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (loading) return <div className="login-wrap">Chargement…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.must_change_password) {
    return <Navigate to={user.role === 'ADMIN' ? '/adm' : '/sec'} replace />;
  }

  async function onSubmit(e) {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError(t('passwordMismatch'));
      return;
    }
    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
    } catch (err) {
      setError(err.message || t('changePasswordError'));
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
            <div className="muted">{t('changePasswordTitle')}</div>
          </div>
        </div>
        <p className="muted" style={{ marginTop: 12, lineHeight: 1.5 }}>
          {t('mustChangePassword')}
        </p>
        <form onSubmit={onSubmit} style={{ marginTop: 12 }}>
          <div className="field">
            <label>{t('currentPassword')}</label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>
          <div className="field">
            <label>{t('newPassword')}</label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
          </div>
          <div className="field">
            <label>{t('confirmPassword')}</label>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
          </div>
          {error && (
            <div style={{ color: 'var(--danger)', fontSize: 14, marginBottom: 10 }}>{error}</div>
          )}
          <button className="btn" disabled={busy} style={{ width: '100%' }}>
            {busy ? t('signingIn') : t('changePasswordSubmit')}
          </button>
        </form>
      </div>
    </div>
  );
}
