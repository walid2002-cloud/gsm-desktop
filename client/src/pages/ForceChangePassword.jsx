import React, { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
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

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const voluntary = searchParams.get('volontaire') === '1';
  const [done, setDone] = useState(false);

  if (loading) return <div className="login-wrap">Chargement…</div>;
  if (!user) return <Navigate to="/login" replace />;
  const home = user.role === 'SECRETAIRE' ? '/sec' : user.role === 'PROPRIETAIRE' ? '/proprio' : user.role === 'ELEVE' ? '/eleve' : '/adm';
  if (!user.must_change_password && (!voluntary || done)) {
    return <Navigate to={home} replace />;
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
      setDone(true);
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
            <div className="login-brand-name">GSM Mohammedia</div>
            <div className="muted">{t('changePasswordTitle')}</div>
          </div>
        </div>
        {!voluntary && (
          <p className="muted" style={{ marginTop: 12, lineHeight: 1.5 }}>
            {t('mustChangePassword')}
          </p>
        )}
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
          {voluntary && !user.must_change_password && (
            <button
              type="button"
              className="btn secondary"
              style={{ width: '100%', marginTop: 8 }}
              onClick={() => navigate(home)}
            >
              {t('back')}
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
