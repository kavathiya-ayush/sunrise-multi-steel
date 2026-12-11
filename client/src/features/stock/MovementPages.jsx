import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { PackagePlus, PackageMinus, Undo2 } from 'lucide-react';
import * as D from '@decimal';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useList } from '../../hooks/useList';
import { useOptions, useSettings, materialOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { DataTable } from '../../components/DataTable';
import { DateRange, MaterialFilter, SelectFilter } from '../../components/filters';
import { SearchSelect } from '../../components/SearchSelect';
import { Badge, Button, Field, Input, Modal, PageHeader, Select, Textarea } from '../../components/ui';
import { decimalStr, newRequestId, showServerError } from '../../utils/forms';
import { date, money, qty, today } from '../../utils/format';

/** Units a material can be entered in: KG and MT convert, the others only to themselves. */
export const unitsFor = (base) => (['KG', 'MT'].includes(base) ? ['KG', 'MT'] : [base]);

/** Quantity in `unit` expressed in the material's base unit, exact. */
export function toBase(quantity, unit, base) {
  const q = D.parse(quantity, D.QTY);
  if (unit === base) return q;
  return unit === 'MT' ? q * 1000n : D.div(q, D.QTY, 1000n, 0, D.QTY);
}
const safe = (fn) => { try { return fn(); } catch { return null; } };

function MovementForm({ kind, onClose, onSaved }) {
  const inward = kind === 'inward';
  const { toast } = useFeedback();
  const settings = useSettings();
  const { materials, reloadMaterials } = useOptions();
  const [requestId] = useState(newRequestId);

  const schema = z.object({
    txn_date: z.string().min(1, 'Choose the date'),
    material_id: z.coerce.string().min(1, 'Choose a material'),
    quantity: decimalStr(3, 'Quantity', { positive: true }),
    unit: z.string().min(1, 'Choose a unit'),
    department: z.string().min(1, inward ? 'Choose the department returning it' : 'Choose who the material is issued to'),
    purpose: z.string().optional(),
    reference_no: z.string().max(50).optional(),
    location: z.string().optional(),
    remarks: z.string().max(500).optional(),
  });
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { txn_date: today(), material_id: '', quantity: '', unit: '', department: '' } });
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = form;
  const [materialId, quantity, unit] = watch(['material_id', 'quantity', 'unit']);
  const material = materials.find((m) => String(m.id) === String(materialId));

  const pickMaterial = (id) => {
    const m = materials.find((x) => String(x.id) === String(id));
    setValue('material_id', id, { shouldValidate: true });
    setValue('unit', m?.base_unit || '');
  };

  // Live preview with the same exact decimal code the server uses; the server recalculates on save.
  const baseQty = material && unit && safe(() => toBase(quantity, unit, material.base_unit));
  const short = !inward && material && baseQty != null && baseQty > D.qty(material.current_stock);
  const value = material && baseQty != null && D.fmtMoney(D.mul(baseQty, D.QTY, D.parse(material.avg_cost, D.COST), D.COST, D.MONEY));

  const submit = handleSubmit(async (v) => {
    try {
      const { department, ...rest } = v;
      const body = { ...rest, material_id: Number(v.material_id), [inward ? 'returned_from' : 'issued_to']: department, request_id: requestId };
      const res = await api.post(`/stock/${kind}`, body);
      toast(res.duplicate ? 'This entry was already saved' : `${res.txn_no} saved. Stock updated`);
      reloadMaterials();
      onSaved();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} wide title={inward ? 'Return to store' : 'Stock out'}
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={isSubmitting} disabled={short && !settings?.allow_negative_stock} onClick={submit}>{inward ? 'Save return' : 'Save stock out'}</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" required error={errors.txn_date?.message}><Input type="date" max={today()} {...register('txn_date')} /></Field>
        <Field label="Material" required error={errors.material_id?.message} className="sm:col-span-2"
          hint={material && `${material.category} · In store: ${qty(material.current_stock, material.base_unit)} · Average cost ${money(material.avg_cost)} per ${material.base_unit}`}>
          <SearchSelect options={materialOptions(materials)} value={materialId} onChange={pickMaterial} placeholder="Search material" invalid={Boolean(errors.material_id)} />
        </Field>
        <Field label="Quantity" required error={errors.quantity?.message || (short ? `Only ${qty(material.current_stock, material.base_unit)} in stock` : undefined)}>
          <Input inputMode="decimal" {...register('quantity')} />
        </Field>
        <Field label="Unit" required error={errors.unit?.message}>
          <Select {...register('unit')} disabled={!material}>{(material ? unitsFor(material.base_unit) : ['']).map((u) => <option key={u} value={u}>{u || 'Choose material first'}</option>)}</Select>
        </Field>
        <Field label={inward ? 'Returned from / department' : 'Issued to / department'} required error={errors.department?.message}>
          <Select {...register('department')}><option value="">Choose</option>{settings?.departments.map((d) => <option key={d}>{d}</option>)}</Select>
        </Field>
        <Field label="Value at average cost"><div className="num flex h-10 items-center rounded-lg bg-raised px-3 text-sm font-medium">{value ? money(value) : '—'}</div></Field>
        {!inward && <Field label="Issue purpose"><Input {...register('purpose')} placeholder="Heat no. 2417 charging" /></Field>}
        <Field label="Reference number"><Input {...register('reference_no')} placeholder={inward ? 'Return slip number' : 'Issue slip number'} /></Field>
        {inward && <p className="text-[13px] text-ink-3 sm:col-span-2">Only for unused material coming back to the store. Goods from a supplier are entered once, with Goods received, which adds the stock and the bill together.</p>}
        {settings?.locations.length > 0 && (
          <Field label="Store or location"><Select {...register('location')}><option value="">Not set</option>{settings.locations.map((l) => <option key={l}>{l}</option>)}</Select></Field>
        )}
        <Field label="Remarks" className="sm:col-span-2"><Textarea {...register('remarks')} /></Field>
      </form>
    </Modal>
  );
}

const TYPE_LABEL = { IN: 'Stock in', OUT: 'Stock out' };

/** Stock in and stock out on one page: one list, two buttons, a type filter. */
export function StockEntriesPage() {
  const { can } = useAuth();
  const { toast, confirm } = useFeedback();
  const { reloadMaterials } = useOptions();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState({ in: 'inward', out: 'outward' }[params.get('new')] || null);
  const list = useList('/stock/entries', { type: params.get('type') || '' });

  const close = () => { setOpen(null); if (params.get('new')) setParams({}); };
  const cancel = async (t) => {
    const reason = await confirm({ title: `Cancel ${t.txn_no}?`, askReason: true, danger: true, confirmLabel: 'Cancel entry',
      message: 'A reversal entry will be posted and the original kept for audit. Stock moves back by the same quantity and value.' });
    if (!reason) return;
    try { const r = await api.post(`/stock/transactions/${t.id}/cancel`, { reason }); toast(`Reversed by ${r.reversal_no}`); list.reload(); reloadMaterials(); }
    catch (e) { toast(e.message, 'bad'); }
  };

  const isIn = (t) => t.txn_type !== 'OUTWARD';
  const columns = useMemo(() => [
    { key: 'txn_date', label: 'Date', type: 'date',
      render: (t) => <><span className="whitespace-nowrap">{date(t.txn_date)}</span><span className="block font-mono text-[11px] text-ink-3">{t.txn_no}</span></> },
    { key: 'txn_type', label: 'In / out', sortable: false,
      render: (t) => (t.status === 'CANCELLED' ? <Badge>Cancelled</Badge>
        : isIn(t) ? <Badge tone="good">{t.txn_type === 'PURCHASE' ? 'In, received' : 'In, returned'}</Badge> : <Badge tone="warn">Out</Badge>) },
    { key: 'material_name', label: 'Material',
      render: (t) => <><span className={t.status === 'CANCELLED' ? 'text-ink-3 line-through' : ''}>{t.material_name}</span><span className="block text-[12px] text-ink-3">{t.category}</span></> },
    { key: 'entry_qty', label: 'Quantity', type: 'qty', unitKey: 'entry_unit', className: 'font-medium' },
    { key: 'value', label: 'Value', type: 'money', sortable: false, render: (t) => money(isIn(t) ? t.value_in : t.value_out) },
    { key: 'party', label: 'From / to', sortable: false, render: (t) => t.supplier_name || t.issued_to || '—' },
    { key: 'created_by_name', label: 'Entered by', sortable: false },
    ...(can('stock.cancel') ? [{
      key: '_actions', label: '', render: (t) => (t.status === 'ACTIVE' && t.txn_type !== 'PURCHASE'
        ? <Button size="sm" variant="ghost" icon={Undo2} onClick={() => cancel(t)}>Cancel</Button> : null),
    }] : []),
  ], [can]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader title="Stock in and out" subtitle="Goods received from suppliers, material issued to departments, and returns to the store"
        actions={<>
          {can('stock.move') && <Button icon={Undo2} onClick={() => setOpen('inward')}>Return to store</Button>}
          {can('stock.move') && <Button variant="primary" icon={PackageMinus} onClick={() => setOpen('outward')}>Stock out</Button>}
          {can('purchases.create') && <Button variant="primary" icon={PackagePlus} to="/purchases/new">Goods received</Button>}
        </>} />
      <DataTable list={list} columns={columns} title={TYPE_LABEL[list.query.type] || 'Stock in and out'} emptyText="No stock entries yet"
        filters={<>
          <SelectFilter label="In / out" all="Both" value={list.query.type} onChange={(v) => list.setQuery({ type: v })}
            options={[{ value: 'IN', label: 'Stock in only' }, { value: 'OUT', label: 'Stock out only' }]} />
          <DateRange query={list.query} setQuery={list.setQuery} />
          <MaterialFilter query={list.query} setQuery={list.setQuery} />
        </>} />
      {open && <MovementForm kind={open} onClose={close} onSaved={() => { close(); list.reload(); }} />}
    </>
  );
}
