import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Camera, Check, Lock, LogOut, Phone, Search } from 'lucide-react';
import '../../styles/student.css';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import Logo from '../../components/shared/Logo';

const PHONE_RE = /^(\+212|00212|0)[5-7][0-9]{8}$/;
const cleanPhone = (v) => String(v || '').replace(/[\s.\-()]/g, '');
const prettyPhone = (v) => {
  const c = cleanPhone(v);
  return /^0\d{9}$/.test(c) ? c.replace(/(\d{2})(?=\d)/g, '$1 ').trim() : v || '';
};

/** Réduit la photo (640 px max, JPEG) avant l'envoi : plus rapide et moins lourd. */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 640;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Photo illisible'))), 'image/jpeg', 0.85);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Ce fichier n’est pas une photo lisible.'));
    };
    img.src = url;
  });
}

export default function StudentHome() {
  const { user } = useAuth();
  // Compte commun (aucun élève lié) : chaque élève cherche son nom
  if (user && !user.student_id) return <KioskHome />;
  return <OwnStudentHome />;
}

function StudentHeader({ onLogout }) {
  return (
    <header className="st-head">
      <div className="st-brand">
        <Logo size={34} />
        <span>GSM Mohammedia</span>
      </div>
      <button type="button" className="st-logout" onClick={onLogout} aria-label="Se déconnecter">
        <LogOut size={18} />
        <span>Sortir</span>
      </button>
    </header>
  );
}

/** Compte commun : chercher son nom → compléter numéro et photo (seulement ce qui manque). */
function KioskHome() {
  const { logout } = useAuth();
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState(null);
  const [phone, setPhone] = useState('');
  const [photoBlob, setPhotoBlob] = useState(null);
  const [preview, setPreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const fileRef = useRef(null);

  useEffect(() => {
    if (picked || done) return undefined;
    const term = q.trim();
    if (term.length < 2) {
      setList([]);
      return undefined;
    }
    setSearching(true);
    const h = setTimeout(() => {
      api(`/kiosk/students?q=${encodeURIComponent(term)}`)
        .then((d) => setList(d.students || []))
        .catch((e) => setErr(e.message || 'Recherche impossible'))
        .finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(h);
  }, [q, picked, done]);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  function reset() {
    setQ('');
    setList([]);
    setPicked(null);
    setPhone('');
    setPhotoBlob(null);
    setPreview(null);
    setErr('');
    setDone(null);
  }

  // Après « Merci », retour automatique à la recherche pour l'élève suivant
  useEffect(() => {
    if (!done) return undefined;
    const h = setTimeout(reset, 8000);
    return () => clearTimeout(h);
  }, [done]);

  async function pickPhoto(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setErr('');
    if (f.size > 15 * 1024 * 1024) {
      setErr('Photo trop lourde (15 Mo maximum).');
      return;
    }
    try {
      const blob = await compressImage(f);
      setPhotoBlob(blob);
      setPreview(URL.createObjectURL(blob));
    } catch (ex) {
      setErr(ex.message);
    }
  }

  const phoneClean = cleanPhone(phone);
  const phoneOk = phoneClean === '' || PHONE_RE.test(phoneClean);
  const canSave = picked && !saving && phoneOk && ((picked.needs_phone && phoneClean) || (picked.needs_photo && photoBlob));

  async function save(e) {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setErr('');
    try {
      let photoPath = null;
      if (picked.needs_photo && photoBlob) {
        const { uploadStudentPhoto } = await import('../../api/supabaseApi');
        photoPath = await uploadStudentPhoto(picked.id, photoBlob);
      }
      const r = await api('/kiosk/fill', {
        method: 'POST',
        body: { student_id: picked.id, phone: picked.needs_phone && phoneClean ? phoneClean : null, photo_path: photoPath },
      });
      setDone(r);
    } catch (ex) {
      setErr(ex.message || 'Enregistrement impossible');
    } finally {
      setSaving(false);
    }
  }

  const firstOf = (n) => String(n || '').trim().split(/\s+/)[0];

  return (
    <div className="st-page" translate="no">
      <StudentHeader onLogout={logout} />
      <main className="st-main">
        {done ? (
          <div className="st-card st-done" role="status">
            <div className="st-done-ic" aria-hidden="true">
              <Check size={40} />
            </div>
            <h1 className="st-hello">Merci {firstOf(done.full_name)} !</h1>
            <p className="st-sub">
              {done.phone_saved && done.photo_saved
                ? 'Ton numéro et ta photo sont enregistrés.'
                : done.phone_saved
                  ? 'Ton numéro est enregistré.'
                  : 'Ta photo est enregistrée.'}
            </p>
            <button type="button" className="st-save" onClick={reset}>
              Élève suivant
            </button>
          </div>
        ) : !picked ? (
          <>
            <h1 className="st-hello">Bienvenue 👋</h1>
            <p className="st-sub">Cherche ton nom, puis ajoute ton numéro et ta photo.</p>
            <div className="st-card">
              <label className="st-field" htmlFor="kiosk-q">
                <span>
                  <Search size={15} aria-hidden="true" /> Ton nom
                </span>
                <input
                  id="kiosk-q"
                  type="search"
                  autoComplete="off"
                  placeholder="Tape ton nom ou ton prénom"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  autoFocus
                />
              </label>
              {err && <div className="st-error" role="alert">{err}</div>}
              {q.trim().length >= 2 && !searching && list.length === 0 && (
                <p className="st-note">Aucun élève trouvé. Vérifie l’orthographe ou demande à la secrétaire.</p>
              )}
              <div className="st-results" role="list">
                {list.map((s) => {
                  const complete = !s.needs_phone && !s.needs_photo;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="listitem"
                      className="st-result"
                      onClick={() => {
                        setPicked(s);
                        setErr('');
                      }}
                    >
                      <span className="st-result-name">
                        <strong>{s.full_name}</strong>
                        <small>{s.level_name}</small>
                      </span>
                      <span className={`st-result-tag${complete ? ' ok' : ''}`}>
                        {complete ? 'Déjà complet ✓' : 'À compléter'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <form className="st-card" onSubmit={save}>
            <button type="button" className="st-back" onClick={() => setPicked(null)}>
              <ArrowLeft size={16} aria-hidden="true" /> Ce n’est pas moi
            </button>
            <div className="st-info">
              <div className="st-info-row">
                <span>Nom</span>
                <strong>{picked.full_name}</strong>
              </div>
              <div className="st-info-row">
                <span>Classe</span>
                <strong>{picked.level_name || '—'}</strong>
              </div>
            </div>

            {picked.needs_photo ? (
              <div className="st-photo-wrap">
                <button type="button" className="st-photo" onClick={() => fileRef.current?.click()} aria-label="Ajouter ma photo">
                  {preview ? <img src={preview} alt="Ma photo" /> : <span className="st-initials"><Camera size={40} /></span>}
                  <span className="st-cam" aria-hidden="true">
                    <Camera size={18} />
                  </span>
                </button>
                <button type="button" className="st-link" onClick={() => fileRef.current?.click()}>
                  {preview ? 'Reprendre la photo' : 'Ajouter ma photo'}
                </button>
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickPhoto} />
              </div>
            ) : (
              <p className="st-already">
                <Check size={16} aria-hidden="true" /> Photo déjà enregistrée. Pour la changer, vois la secrétaire.
              </p>
            )}

            {picked.needs_phone ? (
              <label className="st-field" htmlFor="kiosk-phone">
                <span>
                  <Phone size={15} aria-hidden="true" /> Mon numéro de téléphone
                </span>
                <input
                  id="kiosk-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  placeholder="06 12 34 56 78"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  aria-invalid={!phoneOk}
                />
                {!phoneOk && <small className="st-bad">10 chiffres, par exemple 06 12 34 56 78</small>}
              </label>
            ) : (
              <p className="st-already">
                <Check size={16} aria-hidden="true" /> Numéro déjà enregistré. Pour le changer, vois la secrétaire.
              </p>
            )}

            {err && <div className="st-error" role="alert">{err}</div>}
            {!picked.needs_phone && !picked.needs_photo ? (
              <button type="button" className="st-save" onClick={reset}>
                Tout est déjà complet — retour
              </button>
            ) : (
              <button type="submit" className="st-save" disabled={!canSave}>
                {saving ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            )}
            <p className="st-lock">
              <Lock size={13} aria-hidden="true" /> Tu peux seulement ajouter ce qui manque.
            </p>
          </form>
        )}
      </main>
    </div>
  );
}

function OwnStudentHome() {
  const { user, logout } = useAuth();
  const [me, setMe] = useState(null);
  const [err, setErr] = useState('');
  const [phone, setPhone] = useState('');
  const [photoBlob, setPhotoBlob] = useState(null);
  const [preview, setPreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    api('/student/me')
      .then((d) => {
        setMe(d);
        setPhone(prettyPhone(d.student_phone || ''));
      })
      .catch((e) => setErr(e.message || 'Chargement impossible'));
  }, []);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  async function pickPhoto(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setErr('');
    setSaved(false);
    if (f.size > 15 * 1024 * 1024) {
      setErr('Photo trop lourde (15 Mo maximum).');
      return;
    }
    try {
      const blob = await compressImage(f);
      setPhotoBlob(blob);
      setPreview(URL.createObjectURL(blob));
    } catch (ex) {
      setErr(ex.message);
    }
  }

  const phoneClean = cleanPhone(phone);
  const phoneOk = phoneClean === '' || PHONE_RE.test(phoneClean);
  const phoneChanged = phoneClean !== cleanPhone(me?.student_phone || '');
  const canSave = !saving && phoneOk && (phoneChanged || !!photoBlob) && !(phoneClean === '' && !photoBlob);

  async function save(e) {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setErr('');
    setSaved(false);
    try {
      let photoPath = null;
      if (photoBlob) {
        const { uploadStudentPhoto } = await import('../../api/supabaseApi');
        photoPath = await uploadStudentPhoto(me.student_id, photoBlob);
      }
      const d = await api('/student/contact', {
        method: 'POST',
        body: { phone: phoneChanged && phoneClean ? phoneClean : null, photo_path: photoPath },
      });
      setMe(d);
      setPhone(prettyPhone(d.student_phone || ''));
      setPhotoBlob(null);
      setPreview(null);
      setSaved(true);
    } catch (ex) {
      setErr(ex.message || 'Enregistrement impossible');
    } finally {
      setSaving(false);
    }
  }

  const first = String(me?.full_name || user?.name || '').trim().split(/\s+/)[0] || '';
  const initials = String(me?.full_name || user?.name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  const photoSrc = preview || me?.photo_url || null;

  return (
    <div className="st-page" translate="no">
      <StudentHeader onLogout={logout} />

      <main className="st-main">
        <h1 className="st-hello">Salut {first} 👋</h1>
        <p className="st-sub">Ajoute ton numéro et ta photo, puis appuie sur « Enregistrer ».</p>

        {!me && !err && <div className="st-card st-loading">Chargement…</div>}
        {err && !me && <div className="st-card st-error" role="alert">{err}</div>}

        {me && (
          <form className="st-card" onSubmit={save}>
            <div className="st-photo-wrap">
              <button
                type="button"
                className="st-photo"
                onClick={() => fileRef.current?.click()}
                aria-label={photoSrc ? 'Changer ma photo' : 'Ajouter ma photo'}
              >
                {photoSrc ? <img src={photoSrc} alt="Ma photo" /> : <span className="st-initials">{initials}</span>}
                <span className="st-cam" aria-hidden="true">
                  <Camera size={18} />
                </span>
              </button>
              <button type="button" className="st-link" onClick={() => fileRef.current?.click()}>
                {photoSrc ? 'Changer ma photo' : 'Ajouter ma photo'}
              </button>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickPhoto} />
              {preview && <small className="st-note">Nouvelle photo choisie : appuie sur « Enregistrer ».</small>}
            </div>

            <div className="st-info">
              <div className="st-info-row">
                <span>Nom</span>
                <strong>{me.full_name}</strong>
              </div>
              <div className="st-info-row">
                <span>Classe</span>
                <strong>{me.level_name || '—'}</strong>
              </div>
              {me.subjects?.length > 0 && (
                <div className="st-info-row st-subjects">
                  <span>Matières</span>
                  <div>
                    {me.subjects.map((s) => (
                      <em key={s}>{s}</em>
                    ))}
                  </div>
                </div>
              )}
              <p className="st-lock">
                <Lock size={13} aria-hidden="true" /> Ces informations sont gérées par le centre.
              </p>
            </div>

            <label className="st-field" htmlFor="st-phone">
              <span>
                <Phone size={15} aria-hidden="true" /> Mon numéro de téléphone
              </span>
              <input
                id="st-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="06 12 34 56 78"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setSaved(false);
                }}
                aria-invalid={!phoneOk}
              />
              {!phoneOk && <small className="st-bad">10 chiffres, par exemple 06 12 34 56 78</small>}
            </label>

            {err && <div className="st-error" role="alert">{err}</div>}
            {saved && (
              <div className="st-ok" role="status">
                <Check size={18} aria-hidden="true" /> C’est enregistré. Merci !
              </div>
            )}

            <button type="submit" className="st-save" disabled={!canSave}>
              {saving ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
