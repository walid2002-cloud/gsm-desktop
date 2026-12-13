import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from '../api/client';
import { isSupabaseMode, supabase } from '../lib/supabase';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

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
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        if (session?.access_token) setToken(session.access_token);
        else setToken(null);
      });
      sub = data.subscription;
    }

    return () => {
      cancelled = true;
      sub?.unsubscribe?.();
    };
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      async login(username, password) {
        setToken(null);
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
