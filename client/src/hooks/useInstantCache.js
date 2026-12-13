import { useCallback, useState } from 'react';
import { useAuth } from '../auth/AuthContext';

/**
 * État mémorisé dans le navigateur : à l'ouverture, on affiche tout de suite
 * les derniers chiffres connus, puis ils sont remplacés dès que Supabase répond.
 */
export function useInstantCache(name, initial = null) {
  const { user } = useAuth();
  const key = `gsm_cache:${user?.id ?? 'anon'}:${name}`;
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (v) => {
      setValue(v);
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {
        /* stockage indisponible : on garde juste l'état */
      }
    },
    [key]
  );
  return [value, set];
}
