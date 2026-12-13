import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { studentCode } from '../../utils/studentCode';

/** Classe de chaque élève (id → nom de classe), chargée une fois et partagée. */
let levelById = null;
let loading = null;
let lastRefresh = 0;
const listeners = new Set();

function loadLevels() {
  if (!loading) {
    loading = api('/students/codes')
      .then((d) => {
        levelById = d?.levels || {};
      })
      .catch(() => {
        levelById = levelById || {};
        loading = null;
      })
      .finally(() => listeners.forEach((fn) => fn()));
  }
  return loading;
}

/** À appeler après un ajout / changement de classe pour rafraîchir les codes. */
export function refreshStudentCodes() {
  loading = null;
  return loadLevels();
}

export function useStudentLevel(id) {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    if (!levelById) loadLevels();
    else if (id != null && !(Number(id) in levelById) && Date.now() - lastRefresh > 30000) {
      // Élève ajouté depuis le dernier chargement : on recharge (au plus toutes les 30 s).
      lastRefresh = Date.now();
      refreshStudentCodes();
    }
    return () => listeners.delete(fn);
  }, [id]);
  return levelById?.[Number(id)];
}

/**
 * Badge d'identifiant élève (ex. TC-0123).
 * levelName est facultatif : sans lui, la classe est retrouvée automatiquement.
 */
export default function StudentId({ id, levelName, className = '' }) {
  const known = useStudentLevel(id);
  if (id == null || id === '') return null;
  const code = studentCode(id, known || levelName);
  return (
    <span className={`student-id ${className}`.trim()} title="Identifiant élève">
      {code}
    </span>
  );
}
