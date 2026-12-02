import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api';
import { connectLive, disconnectLive, useLive } from '../live';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/auth/me')
      .then((d) => setUser(d.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));

    const onUnauthorized = () => setUser(null);
    window.addEventListener('auth:unauthorized', onUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(async (mobile, password) => {
    const d = await api.post('/auth/login', { mobile, password });
    setUser(d.user);
    return d.user;
  }, []);

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => {});
    setUser(null);
  }, []);

  // Live updates while logged in.
  const loggedIn = Boolean(user);
  useEffect(() => {
    if (!loggedIn) return;
    connectLive();
    return disconnectLive;
  }, [loggedIn]);

  // The Super Admin changed this user (Jamiats, limited access, deactivated, password reset):
  // reload it; a 401 logs the user out.
  useLive(['me'], () => {
    api.get('/auth/me').then((d) => setUser(d.user)).catch(() => {});
  });

  const isAdmin = user?.role === 'SUPER_ADMIN';

  return <AuthContext.Provider value={{ user, loading, login, logout, isAdmin }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
