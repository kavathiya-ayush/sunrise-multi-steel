import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Tags, Pencil, Trash2 } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useList } from '../../hooks/useList';
import { useOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { DataTable } from '../../components/DataTable';
import { SelectFilter } from '../../components/filters';
import { Badge, Button, Field, Input, Modal, PageHeader, Select, StatusBadge, Textarea } from '../../components/ui';
import { decimalStr, showServerError } from '../../utils/forms';
import { today } from '../../utils/format';

const UNITS = ['KG', 'MT', 'Litre', 'Nos'];

const schema = z.object({
  code: z.string().trim().max(30).optional(),
  name: z.string().trim().min(2, 'Enter the material name'),
  category_id: z.string().min(1, 'Choose a category'),
  description: z.string().trim().max(500).optional(),
  base_unit: z.enum(UNITS, { message: 'Choose a unit' }),
  opening_stock: decimalStr(3, 'Opening stock'),
  opening_date: z.string().optional(),
  min_stock: decimalStr(3, 'Minimum stock'),
  default_rate: decimalStr(2, 'Default rate'),
  is_active: z.boolean(),
});

function useCategories() {
  const [cats, setCats] = useState([]);
  const reload = () => api.get('/categories').then(setCats);
  useEffect(() => { reload(); }, []);
  return [cats, reload];
}

function MaterialForm({ material, categories, onClose, onSaved }) {
  const { toast } = useFeedback();
  const editing = Boolean(material?.id);
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: editing
      ? { ...material, category_id: String(material.category_id), description: material.description || '', is_active: Boolean(material.is_active),
        opening_stock: String(Number(material.opening_stock)), min_stock: String(Number(material.min_stock)), default_rate: String(Number(material.default_rate)) }
      : { code: '', name: '', category_id: '', description: '', base_unit: 'KG', opening_stock: '0', opening_date: today(), min_stock: '0', default_rate: '0', is_active: true },
  });
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = form;
  const unit = watch('base_unit');

  const submit = handleSubmit(async (v) => {
    try {
      const body = { ...v, code: v.code || null, category_id: Number(v.category_id) };
      const res = editing ? await api.put(`/materials/${material.id}`, body) : await api.post('/materials', body);
      toast(editing ? 'Material updated' : `Material ${res.code} added`);
      onSaved();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} title={editing ? `Edit ${material.name}` : 'Add material'} wide
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={isSubmitting} onClick={submit}>{editing ? 'Save changes' : 'Add material'}</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Material name" required error={errors.name?.message}><Input autoFocus {...register('name')} /></Field>
        <Field label="Material code" hint={editing ? undefined : 'Leave empty to create one automatically'} error={errors.code?.message}>
          <Input {...register('code')} placeholder="MAT-0019" className="font-mono" />
        </Field>
        <Field label="Category" required error={errors.category_id?.message}>
          <Select {...register('category_id')}>
            <option value="">Choose a category</option>
            {categories.filter((c) => c.is_active || String(c.id) === String(material?.category_id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Base unit" required error={errors.base_unit?.message} hint="Stock is kept in this unit. KG and MT convert into each other">
          <Select {...register('base_unit')}>{UNITS.map((u) => <option key={u}>{u}</option>)}</Select>
        </Field>
        <Field label={`Opening stock (${unit})`} error={errors.opening_stock?.message} hint={editing ? 'Fixed after creation. Use Stock Adjustment to correct' : undefined}>
          <Input inputMode="decimal" disabled={editing} {...register('opening_stock')} />
        </Field>
        {!editing && <Field label="Opening stock counted on" error={errors.opening_date?.message}><Input type="date" max={today()} {...register('opening_date')} /></Field>}
        <Field label={`Minimum stock (${unit})`} error={errors.min_stock?.message} hint="Shown as low stock at or below this"><Input inputMode="decimal" {...register('min_stock')} /></Field>
        <Field label={`Default purchase rate (₹ per ${unit})`} error={errors.default_rate?.message} hint="Also values the opening stock"><Input inputMode="decimal" {...register('default_rate')} /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea {...register('description')} /></Field>
        {editing && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="size-4 accent-[#f39200]" {...register('is_active')} />Active (inactive materials cannot receive new stock)
          </label>
        )}
      </form>
    </Modal>
  );
}

function CategoriesModal({ categories, onClose, onChanged }) {
  const { toast } = useFeedback();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await api.post('/categories', { name }); setName(''); toast('Category added'); onChanged(); }
    catch (err) { toast(err.message, 'bad'); } finally { setBusy(false); }
  };
  const toggle = async (c) => {
    try { await api.put(`/categories/${c.id}`, { name: c.name, is_active: !c.is_active }); onChanged(); }
    catch (err) { toast(err.message, 'bad'); }
  };
  return (
    <Modal open onClose={onClose} title="Material categories">
      <form onSubmit={add} className="mb-4 flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category name" aria-label="New category name" />
        <Button type="submit" variant="primary" loading={busy} disabled={name.trim().length < 2}>Add</Button>
      </form>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {categories.map((c) => (
          <li key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="flex-1">{c.name}</span>
            <span className="num text-[13px] text-ink-3">{c.material_count} materials</span>
            <Button size="sm" variant="ghost" onClick={() => toggle(c)}>{c.is_active ? 'Deactivate' : 'Activate'}</Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function MaterialsPage() {
  const { can } = useAuth();
  const { confirm, toast } = useFeedback();
  const { reloadMaterials } = useOptions();
  const [categories, reloadCategories] = useCategories();
  const list = useList('/materials', { status: 'active' });
  const [editing, setEditing] = useState(null);
  const [catsOpen, setCatsOpen] = useState(false);

  const saved = () => { setEditing(null); list.reload(); reloadMaterials(); reloadCategories(); };
  const remove = async (m) => {
    if (!(await confirm({ title: `Delete ${m.name}?`, message: 'This only works for materials with no stock history. It cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try { await api.delete(`/materials/${m.id}`); toast('Material deleted'); saved(); } catch (e) { toast(e.message, 'bad'); }
  };

  const columns = [
    { key: 'name', label: 'Material', render: (m) => <><span className="font-medium">{m.name}</span><span className="block font-mono text-[11px] text-ink-3">{m.code}</span></> },
    { key: 'category', label: 'Category' },
    { key: 'current_stock', label: 'In store', type: 'qty', unitKey: 'base_unit' },
    { key: 'min_stock', label: 'Minimum', type: 'qty', unitKey: 'base_unit', sortable: false },
    { key: 'stock_status', label: 'Status', sortable: false, render: (m) => (m.is_active ? <StatusBadge value={m.stock_status} /> : <Badge>Inactive</Badge>) },
    ...(can('materials.manage') ? [{
      key: '_actions', label: '', render: (m) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(m)} aria-label={`Edit ${m.name}`} />
          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(m)} aria-label={`Delete ${m.name}`} />
        </div>
      ),
    }] : []),
  ];

  return (
    <>
      <PageHeader title="Materials" subtitle="Every material the store keeps, with its unit and minimum level"
        actions={<>
          {can('categories.manage') && <Button icon={Tags} onClick={() => setCatsOpen(true)}>Categories</Button>}
          {can('materials.manage') && <Button variant="primary" icon={Plus} onClick={() => setEditing({})}>Add material</Button>}
        </>} />
      <DataTable list={list} columns={columns} title="Materials" emptyText="No materials yet. Add the first one"
        filters={<>
          <SelectFilter label="Category" value={list.query.category_id} onChange={(v) => list.setQuery({ category_id: v })}
            options={categories.map((c) => ({ value: c.id, label: c.name }))} />
          <SelectFilter label="Status" value={list.query.status} onChange={(v) => list.setQuery({ status: v })} all="All"
            options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
        </>} />
      {editing && <MaterialForm material={editing} categories={categories} onClose={() => setEditing(null)} onSaved={saved} />}
      {catsOpen && <CategoriesModal categories={categories} onClose={() => setCatsOpen(false)} onChanged={reloadCategories} />}
    </>
  );
}

