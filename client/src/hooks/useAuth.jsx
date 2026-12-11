import { createContext, useContext, useEffect, useState } from 'react';
import { api, tokenStore } from '../services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(tokenStore.get()));

  useEffect(() => {
    if (!tokenStore.get()) return;
    api.get('/auth/me').then(setUser).catch(() => tokenStore.clear()).finally(() => setLoading(false));
  }, []);

  const login = async (username, password) => {
    const { token, user } = await api.post('/auth/login', { username, password });
    tokenStore.set(token);
    setUser(user);
  };
  const logout = () => {
    tokenStore.clear();
    setUser(null);
  };
  const can = (perm) => Boolean(user?.permissions.includes(perm));

  return <AuthContext.Provider value={{ user, loading, login, logout, can }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
