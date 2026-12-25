function humanizeClientError(message, status, code) {
  const raw = String(message || '');
  const blob = `${code || ''} ${raw}`.toUpperCase();
  if (blob.includes('SQLITE_CONSTRAINT_FOREIGNKEY') || blob.includes('FOREIGN KEY') || blob.includes('23503')) {
    return 'Impossible de supprimer cet élément car il possède déjà un historique.';
  }
  if (blob.includes('SQLITE_CONSTRAINT_UNIQUE') || blob.includes('23505')) {
    return 'Cette information existe déjà.';
  }
  if (blob.includes('SQLITE') || blob.includes('POSTGRES')) {
    return 'Erreur de base de données. Réessayez ou contactez l’administrateur.';
  }
  if (status === 401) {
    if (/identifiant/i.test(raw)) return raw || 'Identifiants incorrects';
    return 'Session expirée. Reconnectez-vous.';
  }
  if (status === 403) return 'Vous n’avez pas l’autorisation pour cette action.';
  if (
    status === 503 ||
    blob.includes('API_NOT_CONFIGURED') ||
    blob.includes('API_UNREACHABLE') ||
    (status === 404 && /NOT_FOUND|COULD NOT BE FOUND/.test(blob))
  ) {
    return 'Le serveur GSM n’est pas connecté à ce site. Utilisez l’application locale (npm run web).';
  }
  if (status === 404) return raw && raw.length < 120 ? raw : 'Élément introuvable.';
  if (status === 423) return raw || 'Ce mois est clôturé. Réouvrez-le pour modifier les paiements.';
  if (/FAILED TO FETCH|NETWORKERROR|LOAD FAILED|ECONNREFUSED/.test(blob)) {
    return 'Le serveur GSM n’est pas joignable. Sur le site Vercel, l’API n’est pas encore hébergée — utilisez l’application locale (npm run web).';
  }
  return raw || 'Une erreur s’est produite. Réessayez.';
}

const TOKEN_KEY = 'gsm_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(t) {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

function resolveApiBase() {
  const explicit = import.meta.env.VITE_API_URL || import.meta.env.VITE_GSM_API_URL;
  if (explicit) return String(explicit).replace(/\/$/, '');
  // Prod web Netlify = Supabase only (pas d’Express). Desktop file:// garde le port local.
  if (import.meta.env.PROD && typeof window !== 'undefined' && window.location?.protocol !== 'file:') {
    return '';
  }
  if (import.meta.env.DEV) return '';
  if (typeof window !== 'undefined' && window.location?.protocol === 'file:') {
    return 'http://127.0.0.1:6828';
  }
  return '';
}

export const API_BASE = resolveApiBase();

export async function api(path, options = {}) {
  const { isSupabaseMode } = await import('../lib/supabase');
  if (isSupabaseMode && path !== '/auth/login') {
    try {
      const { supabaseApi } = await import('./supabaseApi');
      const opts = { ...options };
      if (opts.body && typeof opts.body === 'string') {
        try {
          opts.body = JSON.parse(opts.body);
        } catch {
          /* keep */
        }
      }
      const { ensureFreshSession, isAuthError, signalSessionExpired } = await import('./session');
      // Session expirée (onglet resté ouvert) : on la renouvelle avant d'envoyer, sinon tout part sans connexion
      if (!(await ensureFreshSession())) {
        signalSessionExpired();
        const e = new Error('Session expirée. Reconnectez-vous.');
        e.status = 401;
        throw e;
      }
      try {
        return await supabaseApi(path, opts);
      } catch (first) {
        if (!isAuthError(first)) throw first;
        // Jeton refusé : un renouvellement puis un seul nouvel essai
        if (await ensureFreshSession(true)) return await supabaseApi(path, opts);
        signalSessionExpired();
        first.status = 401;
        throw first;
      }
    } catch (e) {
      if (e.status === 501) throw e;
      const err = new Error(humanizeClientError(e.message, e.status, e.data?.code));
      err.status = e.status || 400;
      err.data = e.data || { error: err.message };
      throw err;
    }
  }

  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token && path !== '/auth/login') headers.Authorization = `Bearer ${token}`;
  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  let res;
  try {
    res = await fetch(`${API_BASE}/api${path}`, { ...options, headers });
  } catch (e) {
    const err = new Error(humanizeClientError(e.message || 'Impossible de charger les données. Réessayer.'));
    err.status = 0;
    throw err;
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const err = new Error(humanizeClientError(data.error || res.statusText, res.status, data.code));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export async function apiDownload(path, fileName) {
  const { isSupabaseMode } = await import('../lib/supabase');
  if (isSupabaseMode) {
    const data = await api(path);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || `gsm-backup-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return;
  }
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}/api${path}`, { headers });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || res.statusText);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const served = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
  a.download = fileName || served?.[1] || 'export.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
