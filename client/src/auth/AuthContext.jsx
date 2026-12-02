import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const t = getToken();
    if (!t) {
      setLoading(false);
      return undefined;
    }
    api('/auth/me')
      .then((d) => {
        if (!cancelled) setUser(d.user);
      })
      .catch(() => {
        if (!cancelled) setToken(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      async login(username, password) {
        setToken(null);
        const data = await api('/auth/login', { method: 'POST', body: { username, password } });
        setToken(data.token);
        setUser(data.user);
      },
      async changePassword(currentPassword, newPassword) {
        const data = await api('/auth/change-password', {
          method: 'POST',
          body: { current_password: currentPassword, new_password: newPassword },
        });
        if (data.token) setToken(data.token);
        setUser(data.user);
      },
      logout() {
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
