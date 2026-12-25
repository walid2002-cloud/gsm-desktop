import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';

const ROLE_LABEL = {
  ADMIN: 'Administrateur',
  SECRETAIRE: 'Secrétaire',
  ASSOCIE: 'Associé',
  PROPRIETAIRE: 'Propriétaire',
  ELEVE: 'Élève',
};
const emptyForm = () => ({ name: '', username: '', password: '', role: 'SECRETAIRE', student_id: '' });

export default function AdmUsers({ embedded }) {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [saving, setSaving] = useState(false);
  const [students, setStudents] = useState(null);
  const [studentQ, setStudentQ] = useState('');
  const [accountsQ, setAccountsQ] = useState('');

  async function load() {
    const d = await api('/users');
    setRows(d.users || []);
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  const isStudent = form.role === 'ELEVE';
  const isKiosk = form.role === 'ELEVE_COMMUN';
  useEffect(() => {
    if (isStudent && !students) {
      api('/students/light')
        .then((d) => setStudents(d.students || []))
        .catch((e) => setErr(e.message || 'Liste des élèves indisponible'));
    }
  }, [isStudent, students]);

  const studentsWithAccount = useMemo(
    () => new Set(rows.filter((u) => u.role === 'ELEVE' && u.student_id).map((u) => Number(u.student_id))),
    [rows]
  );
  const studentName = useMemo(() => Object.fromEntries((students || []).map((s) => [s.id, s])), [students]);
  const studentOptions = useMemo(() => {
    const q = studentQ.trim().toLowerCase();
    return (students || [])
      .filter((s) => !studentsWithAccount.has(Number(s.id)))
      .filter((s) => !q || s.full_name.toLowerCase().includes(q) || s.level_name.toLowerCase().includes(q))
      .slice(0, 50);
  }, [students, studentQ, studentsWithAccount]);
  const chosen = form.student_id ? studentName[Number(form.student_id)] : null;

  const staff = rows.filter((u) => u.role !== 'ELEVE');
  const studentAccounts = rows
    .filter((u) => u.role === 'ELEVE')
    .filter((u) => {
      const q = accountsQ.trim().toLowerCase();
      return !q || String(u.name).toLowerCase().includes(q) || String(u.username).toLowerCase().includes(q);
    });

  async function create(e) {
    e.preventDefault();
    if (saving) return;
    setErr('');
    setOk('');
    if (isStudent && !form.student_id) {
      setErr('Choisissez l’élève.');
      return;
    }
    setSaving(true);
    try {
      await api('/users', { method: 'POST', body: form });
      setOk(
        isStudent
          ? `Compte élève créé pour ${chosen?.full_name || 'l’élève'}. Donnez-lui son e-mail et son mot de passe.`
          : isKiosk
            ? 'Compte commun créé. Donnez cet e-mail et ce mot de passe aux élèves.'
            : 'Compte créé.'
      );
      setForm({ ...emptyForm(), role: form.role });
      setStudentQ('');
      await load();
    } catch (error) {
      setErr(error.message || 'Création impossible');
    } finally {
      setSaving(false);
    }
  }

  async function toggle(u) {
    const next = u.status === 'active' ? 'disabled' : 'active';
    await api('/users/' + u.id, { method: 'PATCH', body: { status: next } });
    await load();
  }

  const statusLabel = (s) => (s === 'active' ? 'Actif' : s === 'disabled' ? 'Désactivé' : s);

  return (
    <div>
      {!embedded && (
        <div className="topbar">
          <h2 style={{ margin: 0 }}>Comptes utilisateurs</h2>
        </div>
      )}
      <div className="grid users-grid" style={{ gridTemplateColumns: 'minmax(0, 1.45fr) minmax(300px, 0.9fr)', alignItems: 'start' }}>
        <div>
          <div className="card table-card">
            <table className="table">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Identifiant</th>
                  <th>Rôle</th>
                  <th>Statut</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {staff.map((u) => (
                  <tr key={u.id}>
                    <td>{u.name}</td>
                    <td>{u.username}</td>
                    <td>{ROLE_LABEL[u.role] || u.role}</td>
                    <td>{statusLabel(u.status)}</td>
                    <td>
                      {['SECRETAIRE', 'ASSOCIE', 'PROPRIETAIRE'].includes(u.role) && (
                        <button className="btn secondary btn-sm" type="button" onClick={() => toggle(u)}>
                          {u.status === 'active' ? 'Désactiver' : 'Activer'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card table-card" style={{ marginTop: 14 }}>
            <div className="users-students-head">
              <h3 style={{ margin: 0 }}>Comptes élèves ({rows.filter((u) => u.role === 'ELEVE').length})</h3>
              <input
                type="search"
                placeholder="Chercher un compte élève…"
                value={accountsQ}
                onChange={(e) => setAccountsQ(e.target.value)}
                aria-label="Chercher un compte élève"
              />
            </div>
            {studentAccounts.length === 0 ? (
              <div className="empty-state" style={{ padding: 16 }}>
                Aucun compte élève pour l’instant. Choisissez le rôle « Élève » dans le formulaire pour en créer un.
              </div>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Élève</th>
                    <th>E-mail</th>
                    <th>Statut</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {studentAccounts.map((u) => (
                    <tr key={u.id}>
                      <td>{u.student_id ? u.name : <strong>Compte commun (tous les élèves)</strong>}</td>
                      <td>{u.username}</td>
                      <td>{statusLabel(u.status)}</td>
                      <td>
                        <button className="btn secondary btn-sm" type="button" onClick={() => toggle(u)}>
                          {u.status === 'active' ? 'Désactiver' : 'Activer'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Créer un compte</h3>
          {err && <p className="toast-error">{err}</p>}
          {ok && <p className="users-ok" role="status">{ok}</p>}
          <form onSubmit={create} autoComplete="off">
            <div className="field">
              <label htmlFor="u-role">Rôle</label>
              <select
                id="u-role"
                value={form.role}
                onChange={(e) => {
                  setForm({ ...form, role: e.target.value, student_id: '' });
                  setErr('');
                  setOk('');
                }}
              >
                <option value="SECRETAIRE">Secrétaire</option>
                <option value="ASSOCIE">Associé (lecture seule)</option>
                <option value="PROPRIETAIRE">Propriétaire (tableau de bord seulement)</option>
                <option value="ELEVE_COMMUN">Élèves — compte commun (tous les élèves)</option>
                <option value="ELEVE">Élève — compte individuel</option>
              </select>
            </div>

            {isStudent ? (
              <div className="field">
                <label htmlFor="u-student-q">Élève</label>
                {chosen ? (
                  <div className="users-chosen">
                    <div>
                      <strong>{chosen.full_name}</strong>
                      <small>{chosen.level_name}</small>
                    </div>
                    <button type="button" className="btn secondary btn-sm" onClick={() => setForm({ ...form, student_id: '' })}>
                      Changer
                    </button>
                  </div>
                ) : (
                  <>
                    <input
                      id="u-student-q"
                      type="search"
                      placeholder="Tapez le nom de l’élève…"
                      value={studentQ}
                      onChange={(e) => setStudentQ(e.target.value)}
                      autoComplete="off"
                    />
                    <div className="users-pick" role="listbox" aria-label="Élèves sans compte">
                      {!students && <div className="muted">Chargement des élèves…</div>}
                      {students && studentOptions.length === 0 && (
                        <div className="muted">Aucun élève trouvé (ou ils ont tous déjà un compte).</div>
                      )}
                      {studentOptions.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          role="option"
                          aria-selected="false"
                          className="users-pick-item"
                          onClick={() => setForm({ ...form, student_id: String(s.id) })}
                        >
                          <span>{s.full_name}</span>
                          <small>{s.level_name}</small>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : isKiosk ? (
              <p className="muted" style={{ margin: '0 0 10px' }}>
                Un seul compte pour tous les élèves : ils cherchent leur nom puis ajoutent leur numéro et leur photo
                (seulement ce qui manque).
              </p>
            ) : (
              <div className="field">
                <label htmlFor="u-name">Nom affiché</label>
                <input
                  id="u-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  autoComplete="off"
                  required
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="u-email">
                {isStudent ? 'E-mail (Gmail) de l’élève' : isKiosk ? 'E-mail (Gmail) du compte commun' : 'E-mail (Gmail)'}
              </label>
              <input
                id="u-email"
                type="email"
                placeholder="exemple@gmail.com"
                inputMode="email"
                name="new-user-email"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                autoComplete="off"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="u-pass">Mot de passe</label>
              <input
                id="u-pass"
                type="password"
                name="new-user-password"
                autoComplete="new-password"
                minLength={6}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                required
              />
              <small className="muted">6 caractères minimum. Le navigateur ne le remplit plus tout seul.</small>
            </div>
            <button className="btn" disabled={saving}>
              {saving ? 'Création…' : isStudent ? 'Créer le compte élève' : isKiosk ? 'Créer le compte commun' : 'Créer'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
