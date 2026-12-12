import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useList } from '../../hooks/useList';
import { useOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { DataTable } from '../../components/DataTable';
import { SelectFilter } from '../../components/filters';
import { Badge, Button, DocNo, Field, Input, Modal, PageHeader, Textarea } from '../../components/ui';
import { decimalStr, showServerError } from '../../utils/forms';
import { money, today } from '../../utils/format';

const schema = z.object({
  code: z.string().trim().max(30).optional(),
  name: z.string().trim().min(2, 'Enter the supplier name'),
  contact_person: z.string().trim().max(100).optional(),
  phone: z.string().trim().max(30).regex(/^[0-9+\-\s()]*$/, 'Use digits, spaces, + or - only').optional(),
  email: z.string().trim().email('Enter a valid email').optional().or(z.literal('')),
  address: z.string().trim().max(500).optional(),
  gst_number: z.string().trim().toUpperCase().regex(/^$|^[0-9]{2}[A-Z0-9]{13}$/, 'A GST number has 15 characters, like 24AABCS1234F1Z5').optional(),
  payment_terms: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
  opening_balance: decimalStr(2, 'Opening balance', { required: false }),
  opening_date: z.string().optional(),
  is_active: z.boolean(),
});

export function SupplierForm({ supplier, onClose, onSaved }) {
  const { toast } = useFeedback();
  const editing = Boolean(supplier?.id);
  const blank = { code: '', name: '', contact_person: '', phone: '', email: '', address: '', gst_number: '', payment_terms: '', notes: '', opening_balance: '', opening_date: today(), is_active: true };
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: editing
      ? Object.fromEntries(Object.keys(blank).map((k) => [k, k === 'is_active' ? Boolean(supplier.is_active)
        : k === 'opening_balance' ? (Number(supplier.opening_balance) ? String(Number(supplier.opening_balance)) : '')
        : k === 'opening_date' ? supplier.opening_date || today() : supplier[k] ?? '']))
      : blank,
  });
  const { register, handleSubmit, formState: { errors, isSubmitting } } = form;

  const submit = handleSubmit(async (v) => {
    try {
      const body = { ...v, code: v.code || null, opening_balance: v.opening_balance || (editing && supplier.opening_balance_id ? '0' : null) };
      const res = editing ? await api.put(`/suppliers/${supplier.id}`, body) : await api.post('/suppliers', body);
      toast(editing ? 'Supplier updated' : `Supplier ${res.code} added`);
      onSaved(res);
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} wide title={editing ? `Edit ${supplier.name}` : 'Add supplier'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={isSubmitting} onClick={submit}>{editing ? 'Save changes' : 'Add supplier'}</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Supplier name" required error={errors.name?.message}><Input autoFocus {...register('name')} /></Field>
        <Field label="Supplier code" hint={editing ? undefined : 'Leave empty to create one automatically'} error={errors.code?.message}><Input className="font-mono" placeholder="SUP-0001" {...register('code')} /></Field>
        <Field label="Contact person"><Input {...register('contact_person')} /></Field>
        <Field label="Phone number" error={errors.phone?.message}><Input inputMode="tel" {...register('phone')} /></Field>
        <Field label="Email" error={errors.email?.message}><Input type="email" {...register('email')} /></Field>
        <Field label="GST number" error={errors.gst_number?.message}><Input className="font-mono uppercase" {...register('gst_number')} /></Field>
        <Field label="Address" className="sm:col-span-2"><Textarea {...register('address')} /></Field>
        <Field label="Payment terms"><Input placeholder="30 days from invoice" {...register('payment_terms')} /></Field>
        <div />
        <Field label="Opening payable balance (₹)" error={errors.opening_balance?.message} hint="Amount owed before you started using this system. Not counted as a purchase">
          <Input inputMode="decimal" placeholder="0.00" {...register('opening_balance')} />
        </Field>
        <Field label="Opening balance as of"><Input type="date" {...register('opening_date')} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea {...register('notes')} /></Field>
        {editing && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4 accent-[#f39200]" {...register('is_active')} />Active (inactive suppliers cannot get new purchases)</label>}
      </form>
    </Modal>
  );
}

export function SuppliersPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { reloadSuppliers } = useOptions();
  const list = useList('/suppliers', { status: 'active' });
  const [open, setOpen] = useState(false);

  const columns = [
    { key: 'code', label: 'Code', render: (s) => <DocNo>{s.code}</DocNo> },
    { key: 'name', label: 'Supplier', render: (s) => <span className="font-medium">{s.name}</span> },
    { key: 'contact_person', label: 'Contact', sortable: false },
    { key: 'phone', label: 'Phone', sortable: false },
    { key: 'gst_number', label: 'GST number', sortable: false, render: (s) => (s.gst_number ? <span className="font-mono text-[13px]">{s.gst_number}</span> : '—') },
    { key: 'total_purchases', label: 'Purchases', type: 'money' },
    can('payments.view') && { key: 'outstanding', label: 'Outstanding', type: 'money', render: (s) => <span className={Number(s.outstanding) > 0 ? 'font-medium text-bad' : ''}>{money(s.outstanding)}</span> },
    { key: 'is_active', label: 'Status', sortable: false, render: (s) => (s.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>) },
  ].filter(Boolean);

  return (
    <>
      <PageHeader title="Suppliers" subtitle={can('payments.view') ? 'Suppliers of materials, with what is owed to each. Click a supplier for details' : 'Suppliers of materials. Click a supplier for details'}
        actions={can('suppliers.manage') && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)}>Add supplier</Button>} />
      <DataTable list={list} columns={columns} title="Suppliers" emptyText="No suppliers yet" onRowClick={(s) => navigate(`/suppliers/${s.id}`)}
        filters={<SelectFilter label="Status" value={list.query.status} onChange={(v) => list.setQuery({ status: v })} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />} />
      {open && <SupplierForm onClose={() => setOpen(false)} onSaved={() => { setOpen(false); list.reload(); reloadSuppliers(); }} />}
    </>
  );
}
