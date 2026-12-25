import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from '../api/client';
import { isSupabaseMode, supabase } from '../lib/supabase';

const AuthContext = createContext(null);

const USER_CACHE_KEY = 'gsm_user_cache';
// Sécurité : déconnexion automatique après une longue inactivité (poste partagé, téléphone perdu…)
const IDLE_LOGOUT_MS = 2 * 60 * 60 * 1000;
const ACTIVITY_KEY = 'gsm_last_activity';

function readCachedUser() {
  try {
    const raw = localStorage.getItem(USER_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  // Ouverture instantanée : on reprend le dernier utilisateur connu, puis on le vérifie en arrière-plan.
  const [user, setUser] = useState(() => (isSupabaseMode ? readCachedUser() : null));
  const [loading, setLoading] = useState(() => !(isSupabaseMode && readCachedUser()));

  useEffect(() => {
    try {
      if (user) localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
      else localStorage.removeItem(USER_CACHE_KEY);
    } catch {
      /* stockage indisponible */
    }
  }, [user]);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        if (isSupabaseMode) {
          const { data } = await supabase.auth.getSession();
          if (!data.session) {
            if (!cancelled) setUser(null);
            return;
          }
          setToken(data.session.access_token);
          const me = await api('/auth/me');
          if (!cancelled) setUser(me.user);
          return;
        }
        const t = getToken();
        if (!t) return;
        const d = await api('/auth/me');
        if (!cancelled) setUser(d.user);
      } catch {
        if (!cancelled) {
          setToken(null);
          setUser(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    boot();

    let sub;
    if (isSupabaseMode) {
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (session?.access_token) setToken(session.access_token);
        else setToken(null);
        // Déconnecté côté serveur (session expirée, autre appareil) : retour à l'écran de connexion
        if (!session && event === 'SIGNED_OUT' && !cancelled) setUser(null);
      });
      sub = data.subscription;
    }

    const onExpired = () => {
      if (cancelled) return;
      try {
        sessionStorage.setItem('gsm_login_notice', 'Votre session a expiré. Reconnectez-vous pour continuer.');
      } catch {
        /* rien */
      }
      setToken(null);
      setUser(null);
    };
    window.addEventListener('gsm:session-expired', onExpired);

    return () => {
      cancelled = true;
      sub?.unsubscribe?.();
      window.removeEventListener('gsm:session-expired', onExpired);
    };
  }, []);

  // Inactivité : 2 h sans action → déconnexion (vérifiée aussi au retour sur l'onglet)
  useEffect(() => {
    if (!user) return undefined;
    const mark = () => {
      try {
        localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
      } catch {
        /* rien */
      }
    };
    const check = async () => {
      let last = 0;
      try {
        last = Number(localStorage.getItem(ACTIVITY_KEY) || 0);
      } catch {
        last = 0;
      }
      if (last && Date.now() - last > IDLE_LOGOUT_MS) {
        try {
          sessionStorage.setItem('gsm_login_notice', 'Déconnexion automatique après 2 heures d’inactivité. Reconnectez-vous.');
          localStorage.removeItem(ACTIVITY_KEY);
        } catch {
          /* rien */
        }
        try {
          if (isSupabaseMode) {
            const { supabaseLogout } = await import('../api/supabaseApi');
            await supabaseLogout();
          }
        } catch {
          /* rien */
        }
        setToken(null);
        setUser(null);
      }
    };
    check();
    mark();
    let throttle = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - throttle > 30_000) {
        throttle = now;
        mark();
      }
    };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(check, 60_000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [user]);

  const value = useMemo(
    () => ({
      user,
      loading,
      async login(username, password) {
        setToken(null);
        try {
          localStorage.setItem(ACTIVITY_KEY, String(Date.now())); // nouvelle connexion = actif maintenant
        } catch {
          /* rien */
        }
        if (isSupabaseMode) {
          const { supabaseLogin } = await import('../api/supabaseApi');
          const data = await supabaseLogin(String(username).trim(), password);
          setToken(data.token);
          setUser(data.user);
          return;
        }
        const data = await api('/auth/login', { method: 'POST', body: { username, password } });
        setToken(data.token);
        setUser(data.user);
      },
      async changePassword(currentPassword, newPassword) {
        if (isSupabaseMode) {
          const { supabaseChangePassword } = await import('../api/supabaseApi');
          const data = await supabaseChangePassword(currentPassword, newPassword);
          setUser(data.user);
          return;
        }
        const data = await api('/auth/change-password', {
          method: 'POST',
          body: { current_password: currentPassword, new_password: newPassword },
        });
        if (data.token) setToken(data.token);
        setUser(data.user);
      },
      async updateMyName(name) {
        if (isSupabaseMode) {
          const { supabaseUpdateMyName } = await import('../api/supabaseApi');
          const data = await supabaseUpdateMyName(name);
          setUser((u) => ({ ...u, ...data.user }));
          return;
        }
        const data = await api('/auth/me', { method: 'PATCH', body: { name } });
        setUser((u) => ({ ...u, ...data.user }));
      },
      async logout() {
        if (isSupabaseMode) {
          const { supabaseLogout } = await import('../api/supabaseApi');
          await supabaseLogout();
        }
        setToken(null);
        setUser(null);
      },
    }),
    [user, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
