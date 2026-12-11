import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';

const SettingsContext = createContext(null);
const OptionsContext = createContext(null);

/** Company settings plus the material / supplier lists used by dropdowns, loaded once after login. */
export function DataProvider({ children }) {
  const [settings, setSettings] = useState(null);
  const [materials, setMaterials] = useState([]);
  const [suppliers, setSuppliers] = useState([]);

  const reloadSettings = useCallback(() => api.get('/settings').then(setSettings), []);
  const reloadMaterials = useCallback(() => api.get('/materials/options').then(setMaterials), []);
  const reloadSuppliers = useCallback(() => api.get('/suppliers/options').then(setSuppliers), []);

  // Load once after login. If the server was restarting, keep trying every few seconds
  // instead of leaving the dropdowns empty until the page is reloaded.
  useEffect(() => {
    let stop = false, timer;
    const load = async () => {
      const results = await Promise.allSettled([reloadSettings(), reloadMaterials(), reloadSuppliers()]);
      if (!stop && results.some((r) => r.status === 'rejected')) timer = setTimeout(load, 4000);
    };
    load();
    return () => { stop = true; clearTimeout(timer); };
  }, [reloadSettings, reloadMaterials, reloadSuppliers]);

  return (
    <SettingsContext.Provider value={{ settings, reloadSettings }}>
      <OptionsContext.Provider value={{ materials, suppliers, reloadMaterials, reloadSuppliers }}>{children}</OptionsContext.Provider>
    </SettingsContext.Provider>
  );
}

export const useSettings = () => useContext(SettingsContext)?.settings;
export const useSettingsReload = () => useContext(SettingsContext).reloadSettings;
export const useOptions = () => useContext(OptionsContext);

/** Dropdown options in SearchSelect shape. */
export const materialOptions = (list, { activeOnly = true } = {}) =>
  list.filter((m) => !activeOnly || m.is_active).map((m) => ({ value: m.id, label: m.name, meta: m.code, group: m.category }));
export const supplierOptions = (list, { activeOnly = true } = {}) =>
  list.filter((s) => !activeOnly || s.is_active).map((s) => ({ value: s.id, label: s.name, meta: s.code }));
