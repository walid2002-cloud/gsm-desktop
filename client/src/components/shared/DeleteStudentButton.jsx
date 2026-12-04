import React, { useState } from 'react';
import { api } from '../../api/client';

function studentIdOf(student) {
  return student?.id || student?.student_id;
}

export default function DeleteStudentButton({ student, onDeleted, onError, className = 'btn danger-outline btn-sm' }) {
  const [busy, setBusy] = useState(false);
  const id = studentIdOf(student);
  if (!id) return null;

  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={async (e) => {
        e.stopPropagation();
        const name = student.full_name || 'cet élève';
        if (
          !window.confirm(
            `Supprimer ${name} ?\n\nL’élève, son inscription et ses paiements seront effacés. Cette action est définitive.`
          )
        ) {
          return;
        }
        setBusy(true);
        try {
          await api(`/students/${id}`, { method: 'DELETE' });
          await onDeleted?.(student);
        } catch (err) {
          if (onError) onError(err);
          else window.alert(err.message || 'Impossible de supprimer cet élève.');
        } finally {
          setBusy(false);
        }
      }}
    >
      Supprimer
    </button>
  );
}
