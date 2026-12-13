import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { API_BASE, api, apiDownload, getToken } from '../../api/client';
import AdmUsers from './Users';
import { useAuth } from '../../auth/AuthContext';
import { Database, Globe, UserRound } from 'lucide-react';
import AdmActivity from './Activity';
import AdmSubjects from './Subjects';
import FormulasSettingsTab from './FormulasSettingsTab';

const TABS = [
  { id: 'general', label: 'Général' },
  { id: 'formulas', label: 'Formules & Associés' },
  { id: 'users', label: 'Utilisateurs' },
  { id: 'classes', label: 'Classes & matières' },
  { id: 'backup', label: 'Sauvegarde' },
  { id: 'journal', label: "Journal d'activité" },
];

export default function AdmSettings() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'general';
  const [dbPath, setDbPath] = useState('');
  const [userDataDir, setUserDataDir] = useState('');
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const restoreInputRef = useRef(null);
  const isDesktop = Boolean(window.gsmDesktop?.backupDatabase);

  useEffect(() => {
    (async () => {
      try {
        if (window.gsmDesktop?.getDbPath) {
          const r = await window.gsmDesktop.getDbPath();
          setDbPath(r.path || '');
          setUserDataDir(r.userDataDir || '');
        } else {
          const r = await api('/meta/db-path');
          setDbPath(r.dbPath || '');
          setUserDataDir(r.userDataDir || '');
        }
      } catch (e) {
        setErr(e.message || 'Impossible de lire le chemin de la base');
      }
    })();
  }, []);

  async function backup() {
    setErr(null);
    setMsg(null);
    if (window.gsmDesktop?.backupDatabase) {
      const r = await window.gsmDesktop.backupDatabase();
      if (r?.ok) setMsg('Sauvegarde créée : ' + r.path);
      else if (r?.canceled) setMsg('Opération annulée.');
      else setErr(r?.error || 'Échec sauvegarde');
      return;
    }
    try {
      await apiDownload('/meta/backup');
      setMsg('Sauvegarde téléchargée.');
    } catch (e) {
      setErr(e.message || 'Échec sauvegarde');
    }
  }

  async function restore() {
    setErr(null);
    setMsg(null);
    if (window.gsmDesktop?.restoreDatabase) {
      const r = await window.gsmDesktop.restoreDatabase();
      if (r?.ok) {
        setMsg('Base restaurée. Rechargement…');
        setTimeout(() => window.location.reload(), 800);
      } else if (r?.canceled) setMsg('Opération annulée.');
      else setErr(r?.error || 'Échec restauration');
      return;
    }
    restoreInputRef.current?.click();
  }

  async function restoreFromFile(file) {
    if (!file) return;
    if (!window.confirm('Attention : cette action va remplacer la base actuelle. Continuer ?')) return;
    setRestoring(true);
    setErr(null);
    setMsg(null);
    try {
      const headers = { 'Content-Type': 'application/octet-stream' };
      const token = getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${API_BASE}/api/meta/restore`, {
        method: 'POST',
        headers,
        body: file,
      });
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: text };
      }
      if (!res.ok) throw new Error(data.error || 'Échec restauration');
      setMsg('Base restaurée. Relancez GSM (`npm run web`) puis rechargez cette page.');
    } catch (e) {
      setErr(e.message || 'Échec restauration');
    } finally {
      setRestoring(false);
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  }

  async function openFolder() {
    setErr(null);
    if (!window.gsmDesktop?.openUserDataFolder) {
      setErr('Le dossier des données est sur l’ordinateur qui lance GSM.');
      return;
    }
    await window.gsmDesktop.openUserDataFolder();
    setMsg('Dossier des données ouvert.');
  }

  return (
    <div>
      <div className="topbar">
        <div>
          <h2 style={{ margin: 0 }}>Paramètres</h2>
          <p className="muted page-subtitle">Configuration, utilisateurs et sauvegarde.</p>
        </div>
      </div>

      <div className="tab-bar">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab-btn ${tab === t.id ? 'active' : ''}`}
            onClick={() => setParams({ tab: t.id })}
          >
            {t.label}
          </button>
        ))}
      </div>

      {msg && <div className="card toast-success">{msg}</div>}
      {err && <div className="card toast-error">{err}</div>}

      {tab === 'general' && (
        <div className="settings-grid">
          <ProfileCard onDone={setMsg} onError={setErr} />
          <div className="card settings-card">
            <h3>
              <span className="stat-icon tone-blue" aria-hidden="true">
                {dbPath === 'supabase' ? <Globe size={18} /> : <Database size={18} />}
              </span>
              Données
            </h3>
            {dbPath === 'supabase' ? (
              <>
                <p className="muted">
                  Vos données sont en ligne (Supabase) : l’appli fonctionne depuis n’importe quel ordinateur ou téléphone,
                  avec la même base pour l’administration et le secrétariat.
                </p>
                <span className="chip-stat ok">En ligne · synchronisé</span>
              </>
            ) : (
              <>
                <p className="muted">Les données restent sur l’ordinateur qui lance l’application.</p>
                <div className="field">
                  <label>Fichier de données</label>
                  <input readOnly value={dbPath || '—'} />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'formulas' && <FormulasSettingsTab />}
      {tab === 'users' && <AdmUsers embedded />}
      {tab === 'classes' && <AdmSubjects embedded />}
      {tab === 'journal' && <AdmActivity embedded />}

      {tab === 'backup' && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Sauvegarde & restauration</h3>
          <p className="muted">Créez une copie de la base avant toute opération importante.</p>
          {userDataDir && (
            <div className="field">
              <label>Dossier application</label>
              <input readOnly value={userDataDir} />
            </div>
          )}
          <input
            ref={restoreInputRef}
            type="file"
            accept=".sqlite,.db,application/octet-stream"
            hidden
            onChange={(e) => restoreFromFile(e.target.files?.[0]).catch((err2) => setErr(err2.message))}
          />
          <div className="action-group" style={{ marginTop: 16 }}>
            <button type="button" className="btn" onClick={() => backup().catch((e) => setErr(e.message))}>
              Sauvegarder
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={restoring}
              onClick={() => restore().catch((e) => setErr(e.message))}
            >
              {restoring ? 'Restauration…' : 'Restaurer'}
            </button>
            {isDesktop && (
              <button type="button" className="btn secondary" onClick={() => openFolder().catch((e) => setErr(e.message))}>
                Ouvrir le dossier
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ProfileCard({ onDone, onError }) {
  const { user, updateMyName } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setName(user?.name || '');
  }, [user?.name]);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await updateMyName(name);
      onDone?.('Nom mis à jour.');
    } catch (ex) {
      onError?.(ex.message || 'Erreur');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card settings-card" onSubmit={submit}>
      <h3>
        <span className="stat-icon tone-violet" aria-hidden="true">
          <UserRound size={18} />
        </span>
        Mon profil
      </h3>
      <p className="muted">Ce nom s’affiche dans le menu et dans le message d’accueil (« Bonjour, … »).</p>
      <div className="field">
        <label htmlFor="my-name">Nom affiché</label>
        <input id="my-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
      </div>
      <button type="submit" className="btn" disabled={busy || !name.trim() || name.trim() === user?.name}>
        {busy ? 'Enregistrement…' : 'Enregistrer'}
      </button>
    </form>
  );
}
