import { supabase } from '../lib/supabase';
import { setToken } from './client';

// Jeton connu en mémoire : on ne consulte Supabase que s'il approche de l'expiration.
// (Avant : une vérification par requête, exécutées l'une après l'autre → pages lentes.)
let knownExpiry = 0;
let inflight = null;

async function check(force) {
  try {
    const { data } = await supabase.auth.getSession();
    let session = data?.session || null;
    let expiresAt = Number(session?.expires_at || 0) * 1000;
    if (!session || force || (expiresAt && expiresAt - Date.now() < 60_000)) {
      const { data: refreshed, error } = await supabase.auth.refreshSession();
      if (error || !refreshed?.session) {
        const stillValid = !!session && !force && expiresAt > Date.now();
        knownExpiry = stillValid ? expiresAt : 0;
        return stillValid;
      }
      session = refreshed.session;
      expiresAt = Number(session.expires_at || 0) * 1000;
    }
    if (session?.access_token) setToken(session.access_token);
    knownExpiry = session ? expiresAt : 0;
    return !!session;
  } catch {
    knownExpiry = 0;
    return false;
  }
}

/**
 * Garantit un jeton de connexion valide avant une requête.
 * Instantané tant que le jeton est valide plus de 2 minutes ; une seule vérification à la fois.
 */
export function ensureFreshSession(force = false) {
  if (!force && knownExpiry - Date.now() > 120_000) return Promise.resolve(true);
  if (!inflight) {
    inflight = check(force).finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export function forgetSessionCache() {
  knownExpiry = 0;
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
