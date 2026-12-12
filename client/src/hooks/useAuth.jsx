import { createContext, useContext, useEffect, useState } from 'react';
import { api, tokenStore } from '../services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(tokenStore.get()));

  useEffect(() => {
    if (!tokenStore.get()) return;
    // Only a refused token logs the user out. If the server is restarting or the phone lost Wi-Fi,
    // keep the token and try again, instead of making them type the password again.
    let stop = false, timer;
    const check = () => api.get('/auth/me').then((u) => { if (!stop) { setUser(u); setLoading(false); } }).catch((e) => {
      if (stop) return;
      if (e.status === 401 || e.status === 403) { tokenStore.clear(); setLoading(false); } else timer = setTimeout(check, 3000);
    });
    check();
    return () => { stop = true; clearTimeout(timer); };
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
