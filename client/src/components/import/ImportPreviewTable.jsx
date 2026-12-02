import React from 'react';

const STATUS_CLASS = {
  valid: 'success',
  duplicate: 'warning',
  error: 'danger',
};

const STATUS_LABEL = {
  valid: 'Valide',
  duplicate: 'Doublon',
  error: 'Erreur',
};

export default function ImportPreviewTable({ rows, type = 'students', duplicateActions, onDuplicateAction }) {
  const isTeachers = type === 'teachers';

  return (
    <div className="import-preview-wrap">
      <table className="table table-simple import-preview-table">
        <thead>
          <tr>
            <th>Ligne</th>
            <th>Nom</th>
            {!isTeachers && <th>Téléphone</th>}
            {isTeachers && <th>Email</th>}
            <th>{isTeachers ? 'Classe' : 'Niveau'}</th>
            {isTeachers && <th>Matière</th>}
            {isTeachers && <th>%</th>}
            <th>Statut</th>
            <th>Motif</th>
            {!isTeachers && <th></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.line} className={`import-row-${r.status}`}>
              <td>{r.line}</td>
              <td>{r.full_name || '—'}</td>
              {!isTeachers && <td>{r.phone || '—'}</td>}
              {isTeachers && <td>{r.email || '—'}</td>}
              <td>{r.level_name || r.level_raw || '—'}</td>
              {isTeachers && <td>{r.subject_name || r.subject_raw || '—'}</td>}
              {isTeachers && <td>{r.percentage != null ? `${r.percentage} %` : r.percentage_raw || '—'}</td>}
              <td>
                <span className={`badge ${STATUS_CLASS[r.status] || 'muted'}`}>
                  {STATUS_LABEL[r.status] || r.status}
                </span>
              </td>
              <td className="import-message-cell">{r.message}</td>
              {!isTeachers && r.status === 'duplicate' && (
                <td>
                  <select
                    value={duplicateActions?.[r.line] || r.duplicate_action || 'skip'}
                    onChange={(e) => onDuplicateAction?.(r.line, e.target.value)}
                    className="import-dup-select"
                  >
                    <option value="skip">Ignorer</option>
                    <option value="import">Importer quand même</option>
                    <option value="update">Mettre à jour</option>
                  </select>
                </td>
              )}
              {!isTeachers && r.status !== 'duplicate' && <td></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
