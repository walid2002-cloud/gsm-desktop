import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { openWhatsApp } from '../../utils/whatsapp';
import LoadError from '../../components/shared/LoadError';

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
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>

      {err && <LoadError message={err} onRetry={loadAbsences} />}
      {absData?.migrationPending && (
        <div className="card" style={{ borderColor: '#d97706', marginBottom: 14, padding: 12 }}>
          Table Absences en attente de la migration SQL v3 (`20261210000001_gsm_v3_features.sql`).
        </div>
      )}

      <div className="card" style={{ padding: 14, marginBottom: 14 }}>
        <div className="filters-bar" style={{ marginBottom: 10 }}>
          {levels.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`btn btn-sm ${Number(levelId) === Number(l.id) ? '' : 'secondary'}`}
              onClick={() => setLevelId(l.id)}
            >
              {l.name}
            </button>
          ))}
        </div>

        <input
          type="search"
          className="hub-search"
          placeholder="Rechercher un élève (nom ou prénom)…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ marginBottom: 10 }}
        />

        <div className="filters-bar">
          {subjects.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`btn btn-sm ${Number(subjectId) === Number(s.id) ? '' : 'secondary'}`}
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
                    <input
                      type="checkbox"
                      checked={isAbs}
                      onChange={(e) => toggleAbsent(st.id, e.target.checked)}
                    />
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
