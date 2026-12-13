import { CheckCircle2 } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { openWhatsApp } from '../../utils/whatsapp';
import LoadError from '../../components/shared/LoadError';

function shiftIsoDate(isoDate, deltaDays) {
  const [y, m, d] = String(isoDate || '').split('-').map(Number);
  if (!y || !m || !d) return new Date().toISOString().slice(0, 10);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export default function AbsencesPage() {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [levels, setLevels] = useState([]);
  const [levelId, setLevelId] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [subjectId, setSubjectId] = useState(null);
  const [students, setStudents] = useState([]);
  const [absData, setAbsData] = useState(null);
  const [search, setSearch] = useState('');
  const [err, setErr] = useState(null);

  useEffect(() => {
    api('/levels')
      .then((r) => {
        const list = r.levels || [];
        setLevels(list);
        if (list.length) setLevelId(list[0].id);
      })
      .catch((e) => setErr(e.message));
  }, []);

  useEffect(() => {
    if (!levelId) return;
    Promise.all([
      api(`/subjects/by-level/${levelId}`),
      api(`/students?level_id=${levelId}&status=active`),
    ])
      .then(([sRes, stRes]) => {
        const subList = sRes.subjects || [];
        setSubjects(subList);
        setSubjectId(subList[0]?.id || null);
        setStudents(stRes.students || []);
      })
      .catch((e) => setErr(e.message));
  }, [levelId]);

  const loadAbsences = useCallback(async () => {
    if (!levelId) return;
    const q = `/absences?date=${encodeURIComponent(date)}&level_id=${levelId}${subjectId ? `&subject_id=${subjectId}` : ''}`;
    const res = await api(q);
    setAbsData(res);
  }, [date, levelId, subjectId]);

  useEffect(() => {
    loadAbsences().catch((e) => setErr(e.message));
  }, [loadAbsences]);

  const absentSet = useMemo(() => new Set((absData?.today_absent_ids || []).map(Number)), [absData]);

  const monthlyCountByStudent = useMemo(() => {
    const map = {};
    for (const item of absData?.items || []) {
      const sid = Number(item.student_id);
      map[sid] = (map[sid] || 0) + 1;
    }
    return map;
  }, [absData]);

  const monthlyDatesByStudent = useMemo(() => {
    const map = {};
    for (const item of absData?.items || []) {
      const sid = Number(item.student_id);
      if (!map[sid]) map[sid] = [];
      if (item.absence_date) map[sid].push(item.absence_date);
    }
    return map;
  }, [absData]);

  const highAbsenceStudents = useMemo(() => {
    return students
      .map((s) => ({
        ...s,
        absencesCount: monthlyCountByStudent[Number(s.id)] || 0,
        absenceDates: [...new Set(monthlyDatesByStudent[Number(s.id)] || [])].sort(),
      }))
      .filter((s) => s.absencesCount >= 3)
      .sort((a, b) => b.absencesCount - a.absencesCount || String(a.full_name || '').localeCompare(String(b.full_name || ''), 'fr'));
  }, [students, monthlyCountByStudent, monthlyDatesByStudent]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => String(s.full_name || '').toLowerCase().includes(q));
  }, [students, search]);

  const currentLevel = levels.find((l) => Number(l.id) === Number(levelId));
  const currentSubject = subjects.find((s) => Number(s.id) === Number(subjectId));

  async function toggleAbsent(studentId, nextAbsent) {
    if (!levelId || !subjectId) return;
    setErr(null);
    try {
      await api('/absences/toggle', {
        method: 'POST',
        body: {
          absence_date: date,
          level_id: Number(levelId),
          subject_id: Number(subjectId),
          student_id: Number(studentId),
          absent: nextAbsent,
        },
      });
      await loadAbsences();
    } catch (e) {
      setErr(e.message || 'Impossible d’enregistrer l’absence.');
    }
  }

  return (
    <div>
      <div className="topbar" style={{ marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0 }}>Absences</h2>
          <p className="muted page-subtitle" style={{ margin: 0 }}>
            Suivi par séance et récapitulatif mensuel (alerte en rouge à partir de 3 absences).
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm secondary"
            onClick={() => setDate((d) => shiftIsoDate(d, -1))}
            title="Jour précédent"
          >
            ‹ Précédent
          </button>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date de la séance" />
          <button
            type="button"
            className="btn btn-sm secondary"
            onClick={() => setDate(new Date().toISOString().slice(0, 10))}
          >
            Aujourd’hui
          </button>
          <button
            type="button"
            className="btn btn-sm secondary"
            onClick={() => setDate((d) => shiftIsoDate(d, 1))}
            title="Jour suivant"
          >
            Suivant ›
          </button>
        </div>
      </div>

      {err && <LoadError message={err} onRetry={loadAbsences} />}
      {absData?.migrationPending && (
        <div className="card" style={{ borderColor: '#d97706', marginBottom: 14, padding: 12 }}>
          Table Absences en attente de la migration SQL v3 (`20261210000001_gsm_v3_features.sql`).
        </div>
      )}

      {highAbsenceStudents.length === 0 ? (
        <div className="alert-strip ok">
          <CheckCircle2 size={18} />
          <strong>Aucun élève n’a atteint 3 absences ce mois-ci dans cette classe.</strong>
        </div>
      ) : (
      <div
        className="card"
        style={{
          padding: 14,
          marginBottom: 14,
          borderColor: highAbsenceStudents.length > 0 ? '#dc2626' : undefined,
          background: highAbsenceStudents.length > 0 ? '#fef2f2' : undefined,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: highAbsenceStudents.length > 0 ? 10 : 0 }}>
          <strong style={{ color: highAbsenceStudents.length > 0 ? '#b91c1c' : 'var(--text)' }}>
            Élèves très absents ce mois (3 absences et plus) — {highAbsenceStudents.length}
          </strong>
          <span className="muted" style={{ fontSize: 12 }}>
            Mois : {date.slice(0, 7)}
          </span>
        </div>
        {highAbsenceStudents.length === 0 ? (
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            Aucun élève n’a atteint 3 absences ce mois-ci dans cette classe.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {highAbsenceStudents.map((s) => (
              <div
                key={s.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                  padding: '8px 10px',
                  background: '#fff',
                  borderRadius: 8,
                  border: '1px solid #fecaca',
                }}
              >
                <div>
                  <strong>{s.full_name}</strong>{' '}
                  <span className="badge danger" style={{ marginLeft: 6 }}>
                    {s.absencesCount} absences
                  </span>
                  {s.absenceDates.length > 0 && (
                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      Dates : {s.absenceDates.join(', ')}
                    </div>
                  )}
                </div>
                {s.parent_phone ? (
                  <button
                    type="button"
                    className="btn btn-sm secondary"
                    onClick={() =>
                      openWhatsApp(
                        s.parent_phone,
                        `Bonjour, nous vous informons que ${s.full_name} cumule ${s.absencesCount} absences ce mois-ci (${currentLevel?.name || ''}).`
                      )
                    }
                  >
                    Prévenir le parent
                  </button>
                ) : (
                  <span className="muted" style={{ fontSize: 12 }}>Tél. parent non renseigné</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      )}

      <div className="card absences-filters">
        <div className="absences-filters-row">
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="abs-level">Classe</label>
            <select id="abs-level" value={levelId || ''} onChange={(e) => setLevelId(Number(e.target.value))}>
              {levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ margin: 0, flex: 1 }}>
            <label htmlFor="abs-search">Élève</label>
            <input
              id="abs-search"
              type="search"
              className="hub-search"
              placeholder="Rechercher un élève (nom ou prénom)…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <div className="tab-bar" style={{ margin: '14px 0 0' }}>
          {subjects.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`tab-btn ${Number(subjectId) === Number(s.id) ? 'active' : ''}`}
              onClick={() => setSubjectId(s.id)}
            >
              {s.name}
            </button>
          ))}
        </div>
      </div>

      <div className="card table-card">
        <div style={{ padding: '10px 14px', fontWeight: 700, borderBottom: '1px solid var(--border)' }}>
          {currentLevel?.name || '—'} · {currentSubject?.name || '—'} · {filteredStudents.length} élèves ·{' '}
          {absentSet.size} absent{absentSet.size > 1 ? 's' : ''}
        </div>
        <table className="table table-simple">
          <thead>
            <tr>
              <th>Élève</th>
              <th>Absent</th>
              <th>Absences ce mois</th>
              <th>Prévenir le parent</th>
            </tr>
          </thead>
          <tbody>
            {filteredStudents.map((st) => {
              const isAbs = absentSet.has(Number(st.id));
              const count = monthlyCountByStudent[Number(st.id)] || 0;
              const phone = st.parent_phone || st.student_phone;
              return (
                <tr key={st.id} style={isAbs ? { background: 'rgba(220, 38, 38, 0.08)' } : undefined}>
                  <td><strong>{st.full_name}</strong></td>
                  <td>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isAbs}
                      className={`presence-toggle ${isAbs ? 'is-absent' : ''}`}
                      onClick={() => toggleAbsent(st.id, !isAbs)}
                    >
                      <span className="presence-dot" />
                      {isAbs ? 'Absent' : 'Présent'}
                    </button>
                  </td>
                  <td>
                    <span style={{ fontWeight: 700, color: count >= 3 ? '#dc2626' : undefined }}>
                      {count}
                    </span>
                  </td>
                  <td>
                    {isAbs ? (
                      phone ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-whatsapp"
                          onClick={() =>
                            openWhatsApp(
                              phone,
                              `Salam, Centre GSM Mohammedia. ${st.full_name} était absent(e) aujourd’hui au cours de ${currentSubject?.name || ''} (${currentLevel?.name || ''}). Merci de nous contacter.`
                            )
                          }
                        >
                          Prévenir le parent
                        </button>
                      ) : (
                        <span className="muted">Pas de numéro</span>
                      )
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
