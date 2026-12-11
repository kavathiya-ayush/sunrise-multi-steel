import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { Input, Select } from './ui';
import { SearchSelect } from './SearchSelect';
import { useOptions, materialOptions, supplierOptions } from '../hooks/useSettings';

const Label = ({ text, children }) => (
  <label className="block">
    <span className="mb-1 block text-[12px] text-ink-3">{text}</span>
    {children}
  </label>
);

export function DateRange({ query, setQuery }) {
  return (
    <>
      <Label text="From"><Input type="date" value={query.from || ''} onChange={(e) => setQuery({ from: e.target.value })} className="w-40" /></Label>
      <Label text="To"><Input type="date" value={query.to || ''} onChange={(e) => setQuery({ to: e.target.value })} className="w-40" /></Label>
    </>
  );
}

export function MaterialFilter({ query, setQuery }) {
  const { materials } = useOptions();
  return (
    <Label text="Material">
      <div className="w-56"><SearchSelect allowClear placeholder="All materials" options={materialOptions(materials, { activeOnly: false })}
        value={query.material_id} onChange={(v) => setQuery({ material_id: v })} /></div>
    </Label>
  );
}

/** Category dropdown for list and report filters; categories in the order of the plant's stock report. */
export function CategoryFilter({ query, setQuery }) {
  const [categories, setCategories] = useState([]);
  useEffect(() => { api.get('/categories').then(setCategories).catch(() => {}); }, []);
  return (
    <SelectFilter label="Category" all="All categories" value={query.category_id} onChange={(v) => setQuery({ category_id: v })}
      options={categories.map((c) => ({ value: c.id, label: c.name }))} />
  );
}

export function SupplierFilter({ query, setQuery }) {
  const { suppliers } = useOptions();
  return (
    <Label text="Supplier">
      <div className="w-56"><SearchSelect allowClear placeholder="All suppliers" options={supplierOptions(suppliers, { activeOnly: false })}
        value={query.supplier_id} onChange={(v) => setQuery({ supplier_id: v })} /></div>
    </Label>
  );
}

export function SelectFilter({ label, value, onChange, options, all = 'All' }) {
  return (
    <Label text={label}>
      <Select value={value || ''} onChange={(e) => onChange(e.target.value)} className="w-44">
        <option value="">{all}</option>
        {options.map((o) => (typeof o === 'string' ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
      </Select>
    </Label>
  );
}
