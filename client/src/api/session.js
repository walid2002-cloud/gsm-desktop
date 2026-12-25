import { supabase } from '../lib/supabase';
import { setToken } from './client';

/**
 * Garantit un jeton de connexion valide avant chaque requête.
 * @param {boolean} force renouveler même si le jeton semble encore valide
 * @returns {Promise<boolean>} false si la session ne peut pas être renouvelée
 */
export async function ensureFreshSession(force = false) {
  try {
    const { data } = await supabase.auth.getSession();
    let session = data?.session || null;
    const expiresAt = Number(session?.expires_at || 0) * 1000;
    if (!session || force || (expiresAt && expiresAt - Date.now() < 60_000)) {
      const { data: refreshed, error } = await supabase.auth.refreshSession();
      if (error || !refreshed?.session) return !!session && !force && expiresAt > Date.now();
      session = refreshed.session;
    }
    if (session?.access_token) setToken(session.access_token);
    return !!session;
  } catch {
    return false;
  }
}

export function isAuthError(e) {
  const blob = `${e?.data?.code || ''} ${e?.message || ''}`;
  // Uniquement les refus liés à l'absence de connexion (rôle anon), jamais un simple manque de droit
  return /Non authentifi|JWT expired|invalid JWT|PGRST30[0-9]|\bTO anon\b/i.test(blob);
}

let signalled = false;
export function signalSessionExpired() {
  if (signalled) return;
  signalled = true;
  setTimeout(() => {
    signalled = false;
  }, 3000);
  window.dispatchEvent(new CustomEvent('gsm:session-expired'));
}
