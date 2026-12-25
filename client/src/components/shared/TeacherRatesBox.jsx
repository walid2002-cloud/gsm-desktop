import React, { useCallback, useEffect, useState } from 'react';
import { Percent, Check } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { formatMoney } from '../../utils/format';

function monthLabel(m) {
  const [y, mm] = String(m || '').split('-').map(Number);
  if (!y || !mm) return m;
  const s = new Date(y, mm - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Case « Pourcentages des professeurs » — visible et modifiable par l'administration seulement.
 * Un changement vaut pour tous les élèves de ce prof dans cette matière et cette classe,
 * à partir du mois en cours (les mois précédents gardent l'ancien pourcentage).
 */
export default function TeacherRatesBox({ subscriptionId }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'SECRETAIRE'; // peut voir et modifier
  const [modes, setModes] = useState({});
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const load = useCallback(() => {
    if (!isAdmin || !subscriptionId) return;
    api(`/subscriptions/${subscriptionId}/teacher-rates`)
      .then((d) => {
        setData(d);
        const next = {};
        const nextModes = {};
        for (const l of d.lines || []) {
          next[l.subject_id] = l.mode === 'fixed_per_student' ? String(l.fixed_amount ?? '') : String(l.percentage ?? '');
          nextModes[l.subject_id] = l.mode === 'fixed_per_student' ? 'fixed_per_student' : 'percentage';
        }
        setDraft(next);
        setModes(nextModes);
      })
      .catch((e) => {
        const m = String(e.message || '');
        setErr(/teacher_rate|does not exist|PGRST|42P01|42883/i.test(m)
          ? 'Cette case sera active après la mise à jour de la base de données.'
          : m || 'Chargement impossible');
      });
  }, [isAdmin, subscriptionId]);

  useEffect(() => {
    load();
  }, [load]);

  if (!isAdmin || !subscriptionId) return null;

  async function save(line) {
    setErr(null);
    setMsg(null);
    const raw = draft[line.subject_id];
    const mode = modes[line.subject_id] || line.mode;
    const value = Number(String(raw).replace(',', '.'));
    if (raw === '' || !Number.isFinite(value) || value < 0) return setErr('Valeur invalide.');
    if (mode !== 'fixed_per_student' && value > 100) return setErr('Le pourcentage doit être entre 0 et 100.');
    setBusy(line.subject_id);
    try {
      const res = await api('/teacher-rates', {
        method: 'POST',
        body: {
          teacher_id: line.teacher_id,
          level_id: data.level_id,
          subject_id: line.subject_id,
          ...(mode === 'fixed_per_student' ? { fixed_amount: value } : { percentage: value }),
        },
      });
      setMsg(
        `${line.teacher_name} · ${line.subject_name} : ${mode === 'fixed_per_student' ? formatMoney(value) + ' par élève' : value + ' %'} à partir de ${monthLabel(res.effective_month)} (${res.students} élève${res.students > 1 ? 's' : ''}).`
      );
      load();
    } catch (e) {
      setErr(e.message || 'Enregistrement impossible');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card teacher-rates-box">
      <div className="teacher-rates-head">
        <span className="teacher-rates-icon"><Percent size={16} /></span>
        <div>
          <strong>Pourcentages des professeurs</strong>
          <p className="muted">
            Administration et secrétariat. Pourcentage (ex. 10 %) ou montant fixe par élève (ex. 100 DH). Un changement s’applique à tous les élèves du professeur dans
            cette matière et cette classe, à partir de {monthLabel(data?.month)} ; les mois précédents ne changent pas.
          </p>
        </div>
      </div>
      {err && <div className="toast-error" style={{ marginBottom: 8 }}>{err}</div>}
      {msg && <div className="toast-success" style={{ marginBottom: 8 }}>{msg}</div>}
      {!data && !err && <div className="skeleton" style={{ height: 64 }} />}
      {data?.unavailable && (
        <div className="toast-error" style={{ marginBottom: 8 }}>
          Cette case sera active après la mise à jour de la base de données (migration du 25 décembre).
        </div>
      )}
      {data && !data.unavailable && (
        <div className="teacher-rates-list">
          {(data.lines || []).map((line) => {
            const mode = modes[line.subject_id] || line.mode;
            const fixed = mode === 'fixed_per_student';
            const origMode = line.mode === 'fixed_per_student' ? 'fixed_per_student' : 'percentage';
            const original = origMode === 'fixed_per_student' ? String(line.fixed_amount ?? '') : String(line.percentage ?? '');
            const changed = draft[line.subject_id] !== original || mode !== origMode;
            return (
              <div key={line.subject_id} className="teacher-rate-row">
                <div className="teacher-rate-who">
                  <strong>{line.subject_name}</strong>
                  <span className="muted">{line.teacher_name || 'Aucun professeur affecté'}</span>
                </div>
                <div className="teacher-rate-input">
                  <input
                    type="number"
                    min="0"
                    max={fixed ? undefined : 100}
                    step="0.5"
                    inputMode="decimal"
                    aria-label={`${fixed ? 'Montant par élève' : 'Pourcentage'} ${line.subject_name}`}
                    value={draft[line.subject_id] ?? ''}
                    disabled={!line.teacher_id || busy != null}
                    onChange={(e) => setDraft((d) => ({ ...d, [line.subject_id]: e.target.value }))}
                  />
                  <select
                    className="rate-mode"
                    aria-label={`Type de rémunération ${line.subject_name}`}
                    value={mode}
                    disabled={!line.teacher_id || busy != null}
                    onChange={(e) => {
                      const v = e.target.value;
                      setModes((m) => ({ ...m, [line.subject_id]: v }));
                      setDraft((d) => ({ ...d, [line.subject_id]: v === origMode ? original : '' }));
                    }}
                  >
                    <option value="percentage">%</option>
                    <option value="fixed_per_student">DH / élève</option>
                  </select>
                </div>
                <button
                  type="button"
                  className="btn small"
                  disabled={!line.teacher_id || !changed || busy != null}
                  onClick={() => save(line)}
                >
                  {busy === line.subject_id ? '…' : <><Check size={14} /> Enregistrer</>}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
