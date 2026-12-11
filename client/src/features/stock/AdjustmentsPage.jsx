import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Scale } from 'lucide-react';
import * as D from '@decimal';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useList } from '../../hooks/useList';
import { useOptions, materialOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { DataTable } from '../../components/DataTable';
import { CategoryFilter, DateRange, MaterialFilter } from '../../components/filters';
import { SearchSelect } from '../../components/SearchSelect';
import { Button, Field, Input, Modal, PageHeader, Select, Textarea, cx } from '../../components/ui';
import { decimalStr, newRequestId, showServerError } from '../../utils/forms';
import { date, qty, today, ROLE_LABEL } from '../../utils/format';

const schema = z.object({
  adj_date: z.string().min(1, 'Choose the date'),
  material_id: z.coerce.string().min(1, 'Choose a material'),
  physical_stock: decimalStr(3, 'Physical stock'),
  reason: z.string().trim().min(5, 'Explain the reason in a few words'),
  approved_by: z.string().min(1, 'Choose who approved this'),
});

function AdjustmentForm({ onClose, onSaved }) {
  const { toast } = useFeedback();
  const { materials, reloadMaterials } = useOptions();
  const [approvers, setApprovers] = useState([]);
  const [requestId] = useState(newRequestId);
  useEffect(() => { api.get('/users/approvers').then(setApprovers); }, []);
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { adj_date: today(), material_id: '', physical_stock: '', reason: '', approved_by: '' } });
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = form;
  const [materialId, physical] = watch(['material_id', 'physical_stock']);
  const m = materials.find((x) => String(x.id) === String(materialId));
  let diff = null;
  try { if (m && physical !== '') diff = D.parse(physical, D.QTY) - D.qty(m.current_stock); } catch { /* not a number yet */ }

  const submit = handleSubmit(async (v) => {
    try {
      const res = await api.post('/stock/adjustments', { ...v, material_id: Number(v.material_id), approved_by: Number(v.approved_by), request_id: requestId });
      toast(res.duplicate ? 'This adjustment was already saved' : `${res.adjustment_no} saved. Stock corrected`);
      reloadMaterials();
      onSaved();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} title="Stock adjustment" wide
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={isSubmitting} disabled={diff === 0n} onClick={submit}>Save adjustment</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Date of physical count" required error={errors.adj_date?.message}><Input type="date" max={today()} {...register('adj_date')} /></Field>
        <Field label="Material" required error={errors.material_id?.message} className="sm:col-span-2" hint={m && m.category}>
          <SearchSelect options={materialOptions(materials)} value={materialId} onChange={(v) => setValue('material_id', v, { shouldValidate: true })} placeholder="Search material" />
        </Field>
        <Field label="System stock"><div className="num flex h-10 items-center rounded-lg bg-raised px-3 text-sm">{m ? qty(m.current_stock, m.base_unit) : '—'}</div></Field>
        <Field label={`Actual physical stock${m ? ` (${m.base_unit})` : ''}`} required error={errors.physical_stock?.message}><Input inputMode="decimal" {...register('physical_stock')} /></Field>
        <Field label="Difference" hint={diff === 0n ? 'Matches the system. No adjustment needed' : undefined}>
          <div className={cx('num flex h-10 items-center rounded-lg bg-raised px-3 text-sm font-medium', diff > 0n && 'text-good', diff < 0n && 'text-bad')}>
            {diff == null ? '—' : `${diff > 0n ? '+' : ''}${qty(D.fmtQty(diff), m.base_unit)}`}
          </div>
        </Field>
        <Field label="Approved by" required error={errors.approved_by?.message} hint="An admin or manager">
          <Select {...register('approved_by')}><option value="">Choose</option>{approvers.map((a) => <option key={a.id} value={a.id}>{a.name} ({ROLE_LABEL[a.role]})</option>)}</Select>
        </Field>
        <Field label="Reason for adjustment" required error={errors.reason?.message} className="sm:col-span-2">
          <Textarea {...register('reason')} placeholder="Monthly physical verification, weighbridge difference" />
        </Field>
        <p className="text-[13px] text-ink-3 sm:col-span-2">Extra stock is valued at the current average cost; a shortage leaves at average cost. The original balance is kept in the record.</p>
      </form>
    </Modal>
  );
}

export function AdjustmentsPage() {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const list = useList('/stock/adjustments');
  const columns = [
    { key: 'adj_date', label: 'Date', type: 'date',
      render: (a) => <><span className="whitespace-nowrap">{date(a.adj_date)}</span><span className="block font-mono text-[11px] text-ink-3">{a.adjustment_no}</span></> },
    { key: 'material_name', label: 'Material', render: (a) => <>{a.material_name}<span className="block text-[12px] text-ink-3">{a.category}</span></> },
    { key: 'system_stock', label: 'Book → counted', sortable: false, className: 'whitespace-nowrap',
      render: (a) => <span className="num">{qty(a.system_stock)} → <b className="font-medium">{qty(a.physical_stock, a.base_unit)}</b></span> },
    { key: 'difference', label: 'Difference', type: 'qty', unitKey: 'base_unit',
      render: (a) => <span className={Number(a.difference) < 0 ? 'text-bad' : 'text-good'}>{Number(a.difference) > 0 ? '+' : ''}{qty(a.difference, a.base_unit)}</span> },
    { key: 'value_change', label: 'Value change', type: 'money' },
    { key: 'reason', label: 'Reason', sortable: false, className: 'min-w-48 max-w-72' },
    { key: 'approved_by_name', label: 'Approved by', sortable: false },
  ];
  return (
    <>
      <PageHeader title="Adjustments" subtitle="When a physical count does not match the book stock. Each one keeps the balance before and after"
        actions={can('stock.adjust') && <Button variant="primary" icon={Scale} onClick={() => setOpen(true)}>New adjustment</Button>} />
      <DataTable list={list} columns={columns} title="Stock adjustments" emptyText="No adjustments yet"
        filters={<><DateRange query={list.query} setQuery={list.setQuery} /><CategoryFilter query={list.query} setQuery={list.setQuery} /><MaterialFilter query={list.query} setQuery={list.setQuery} /></>} />
      {open && <AdjustmentForm onClose={() => setOpen(false)} onSaved={() => { setOpen(false); list.reload(); }} />}
    </>
  );
}
