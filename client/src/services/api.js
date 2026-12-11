import axios from 'axios';

const TOKEN_KEY = 'spm_token'; // only the login token lives in the browser; all data is in MySQL

export const api = axios.create({ baseURL: '/api' });

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

api.interceptors.request.use((config) => {
  const t = tokenStore.get();
  if (t) config.headers.Authorization = `Bearer ${t}`;
  return config;
});

api.interceptors.response.use(
  (res) => res.data,
  (err) => {
    if (err.response?.status === 401 && tokenStore.get()) {
      tokenStore.clear();
      window.location.assign('/login?expired=1');
    }
    const data = err.response?.data;
    const e = new Error(data?.message || (err.response ? 'Request failed' : 'Cannot reach the server. Check that it is running'));
    e.fields = data?.fields;
    e.status = err.response?.status;
    return Promise.reject(e);
  },
);
