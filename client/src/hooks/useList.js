import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';

/** Loads a server-paged list and keeps its query (page, sort, search, filters). */
export function useList(endpoint, initial = {}, { skip = false } = {}) {
  const [query, setQueryState] = useState({ page: 1, pageSize: 20, ...initial });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(!skip);
  const [error, setError] = useState(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (skip || !endpoint) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const res = await api.get(endpoint, { params: clean(query) });
      if (n === seq.current) { setData(res); setError(null); }
    } catch (e) {
      if (n === seq.current) setError(e.message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [endpoint, query, skip]);

  useEffect(() => {
    const t = setTimeout(load, query.search ? 250 : 0); // wait for typing to pause
    return () => clearTimeout(t);
  }, [load, query.search]);

  // Any change other than the page itself goes back to page 1.
  const setQuery = (patch) => setQueryState((q) => ({ ...q, page: 1, ...patch }));
  const fetchAll = () => api.get(endpoint, { params: { ...clean(query), all: 1 } });

  return { data, loading, error, query, setQuery, reload: load, fetchAll };
}

const clean = (q) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '' && v != null));
