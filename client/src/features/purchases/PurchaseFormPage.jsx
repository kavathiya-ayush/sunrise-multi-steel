import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import * as D from '@decimal';
import { api } from '../../services/api';
import { useOptions, materialOptions, supplierOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { SearchSelect } from '../../components/SearchSelect';
import { Button, Card, Field, Input, PageHeader, Select, cx } from '../../components/ui';
import { decimalStr, newRequestId, showServerError } from '../../utils/forms';
import { money, qty, today } from '../../utils/format';
import { unitsFor } from '../stock/MovementPages';
import { PendingBillFiles, uploadBillFile } from '../../components/BillFiles';

const pct = (label) => decimalStr(2, label).refine((v) => Number(v) <= 100, `${label} cannot be more than 100`);
const schema = z.object({
  purchase_date: z.string().min(1, 'Choose the date'),
  supplier_id: z.coerce.string().min(1, 'Choose the supplier'),
  supplier_invoice_no: z.string().trim().min(1, 'Enter the bill number').max(50),
  other_charges: decimalStr(2, 'Other charges'),
  notes: z.string().max(500).optional(),
  items: z.array(z.object({
    material_id: z.coerce.string().min(1, 'Choose a material'),
    quantity: decimalStr(3, 'Quantity', { positive: true }),
    unit: z.string().min(1, 'Choose a unit'),
    rate: decimalStr(2, 'Rate'),
    discount_percent: pct('Discount'),
    gst_percent: pct('GST'),
  })).min(1, 'Add at least one material'),
});

/** Same rules as the server: amount = qty x rate, discount and GST as percent, stock valued before GST. */
function calc(items, other) {
  let subtotal = 0n, discount = 0n, gst = 0n;
  const lines = items.map((it) => {
    try {
      const amount = D.mul(D.parse(it.quantity || '0', D.QTY), D.QTY, D.money(it.rate || '0'), D.MONEY, D.MONEY);
      const disc = D.percentOf(amount, it.discount_percent || '0');
      const tax = D.percentOf(amount - disc, it.gst_percent || '0');
      subtotal += amount; discount += disc; gst += tax;
      return amount - disc + tax;
    } catch { return null; }
  });
  let o = 0n;
  try { o = D.money(other || '0'); } catch { /* shown as a field error */ }
  return { lines, subtotal, discount, gst, other: o, grand: subtotal - discount + gst + o };
}

const DEFAULT_GST = '18';
/** Field name shown above each box on a phone (the table header does it on wider screens). */
const ML = ({ children }) => <span className="mb-1 block text-[12px] text-ink-2 md:hidden">{children}</span>;

const blankItem = { material_id: '', quantity: '', unit: '', rate: '', discount_percent: '0', gst_percent: DEFAULT_GST };
const plain = (v) => String(Number(v));

/**
 * Goods received: the one entry a worker makes when a supplier's truck arrives.
 * Saving adds the stock and records the bill as owed. Unit, rate and GST fill in from the
 * material's last bill, so usually only the quantity is typed. Discount and other charges are under "More".
 */
export function PurchaseFormPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { toast, confirm } = useFeedback();
  const { materials, suppliers, reloadMaterials } = useOptions();
  const [requestId] = useState(newRequestId);
  const [more, setMore] = useState(false);
  const [billFiles, setBillFiles] = useState([]);
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { purchase_date: today(), supplier_id: params.get('supplier') || '', supplier_invoice_no: '', other_charges: '0', notes: '', items: [blankItem] },
  });
  const { register, control, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const items = watch('items');
  const t = calc(items, watch('other_charges'));
  const supplierId = watch('supplier_id');
  const hasExtras = t.discount !== 0n || t.other !== 0n;
  const showMore = more || hasExtras;

  const pickMaterial = (i, id) => {
    const m = materials.find((x) => String(x.id) === String(id));
    setValue(`items.${i}.material_id`, id, { shouldValidate: true });
    if (!m) return;
    const lastUnitOk = m.last_unit && unitsFor(m.base_unit).includes(m.last_unit);
    setValue(`items.${i}.unit`, lastUnitOk ? m.last_unit : m.base_unit);
    setValue(`items.${i}.rate`, lastUnitOk && m.last_rate ? plain(m.last_rate) : Number(m.default_rate) ? plain(m.default_rate) : '');
    setValue(`items.${i}.gst_percent`, m.last_gst_percent != null ? plain(m.last_gst_percent) : DEFAULT_GST);
  };

  const submit = handleSubmit(async (v) => {
    const supplier = suppliers.find((s) => String(s.id) === String(v.supplier_id));
    const ok = await confirm({
      title: 'Save goods received?', confirmLabel: 'Save',
      message: `Bill ${v.supplier_invoice_no} from ${supplier?.name}, ${money(D.fmtMoney(t.grand))}. The stock of ${v.items.length} item${v.items.length > 1 ? 's' : ''} goes up and this amount is owed to the supplier. Only an admin can undo it.`,
    });
    if (!ok) return;
    try {
      const res = await api.post('/purchases', {
        ...v, supplier_id: Number(v.supplier_id), request_id: requestId,
        items: v.items.map((it) => ({ ...it, material_id: Number(it.material_id) })),
      });
      reloadMaterials();
      if (res.duplicate) { toast('This bill was already saved'); navigate(`/purchases/${res.id}`); return; }
      // The purchase is saved; now attach the bill files. A failed upload never undoes the purchase.
      let failed = 0;
      for (const f of billFiles) await uploadBillFile(res.id, f).catch(() => { failed += 1; });
      toast(failed ? `${res.purchase_no} saved, but ${failed} file${failed > 1 ? 's' : ''} did not upload. Add ${failed > 1 ? 'them' : 'it'} again on this page`
        : `${res.purchase_no} saved. Stock added and bill recorded`, failed ? 'bad' : undefined);
      navigate(`/purchases/${res.id}`);
    } catch (e) { showServerError(e, form, toast); }
  });

  const err = (i, k) => errors.items?.[i]?.[k]?.message;
  const cell = 'block md:table-cell md:px-2 md:py-3';

  return (
    <form onSubmit={submit} noValidate>
      <PageHeader title="Goods received" subtitle="Enter it once, when the goods arrive. Saving adds the stock and records the supplier's bill"
        actions={<><Button onClick={() => navigate(-1)}>Cancel</Button><Button type="submit" variant="primary" loading={isSubmitting}>Save</Button></>} />

      <Card className="mb-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Supplier" required error={errors.supplier_id?.message}>
            <SearchSelect options={supplierOptions(suppliers)} value={supplierId} onChange={(v) => setValue('supplier_id', v, { shouldValidate: true })} placeholder="Search supplier" invalid={Boolean(errors.supplier_id)} />
          </Field>
          <Field label="Bill number" required error={errors.supplier_invoice_no?.message}><Input {...register('supplier_invoice_no')} placeholder="As printed on the bill" /></Field>
          <Field label="Date" required error={errors.purchase_date?.message}><Input type="date" max={today()} {...register('purchase_date')} /></Field>
        </div>
      </Card>

      <Card title="What arrived" pad={false}>
        {/* On a phone each material is a small stacked card; from tablet width up it is a table. */}
        <div className="md:overflow-x-auto">
          <table className={cx('block w-full text-sm md:table', showMore ? 'md:min-w-[880px]' : 'md:min-w-[720px]')}>
            <thead className="hidden md:table-header-group"><tr className="border-b border-line text-left text-[13px] text-ink-2">
              <th className="h-10 pl-5 font-medium">Material</th><th className="w-32 px-2 font-medium">Quantity</th>
              <th className="w-28 px-2 font-medium">Unit</th><th className="w-36 px-2 font-medium">Rate (₹)</th>
              {showMore && <th className="w-24 px-2 font-medium">Discount %</th>}
              <th className="w-24 px-2 font-medium">GST %</th><th className="w-36 px-2 text-right font-medium">Amount</th><th className="w-12 pr-5" />
            </tr></thead>
            <tbody className="block md:table-row-group">
              {fields.map((f, i) => {
                const m = materials.find((x) => String(x.id) === String(items[i]?.material_id));
                return (
                  <tr key={f.id} className="grid grid-cols-2 gap-x-3 gap-y-2 border-b border-line px-4 py-4 align-top last:border-0 md:table-row md:p-0">
                    <td className="col-span-2 block md:table-cell md:py-3 md:pr-2 md:pl-5">
                      <ML>Material {fields.length > 1 && i + 1}</ML>
                      <SearchSelect options={materialOptions(materials)} value={items[i]?.material_id} onChange={(v) => pickMaterial(i, v)} placeholder="Search material" invalid={Boolean(err(i, 'material_id'))} />
                      {err(i, 'material_id') ? <p className="mt-1 text-[12px] text-bad">{err(i, 'material_id')}</p>
                        : m && <p className="mt-1 text-[12px] text-ink-3">In store now: {qty(m.current_stock, m.base_unit)}</p>}
                    </td>
                    <td className={cell}><ML>Quantity</ML><Input inputMode="decimal" {...register(`items.${i}.quantity`)} className={err(i, 'quantity') && 'border-bad'} />
                      {err(i, 'quantity') && <p className="mt-1 text-[12px] text-bad">{err(i, 'quantity')}</p>}</td>
                    <td className={cell}><ML>Unit</ML><Select disabled={!m} {...register(`items.${i}.unit`)}>{(m ? unitsFor(m.base_unit) : ['']).map((u) => <option key={u} value={u}>{u || '—'}</option>)}</Select></td>
                    <td className={cell}><ML>Rate (₹)</ML><Input inputMode="decimal" {...register(`items.${i}.rate`)} className={err(i, 'rate') && 'border-bad'} />
                      {err(i, 'rate') ? <p className="mt-1 text-[12px] text-bad">{err(i, 'rate')}</p>
                        : m?.last_rate && <p className="mt-1 text-[12px] text-ink-3">Last bill: {money(m.last_rate)}/{m.last_unit}</p>}</td>
                    {showMore && <td className={cell}><ML>Discount %</ML><Input inputMode="decimal" {...register(`items.${i}.discount_percent`)} className={err(i, 'discount_percent') && 'border-bad'} /></td>}
                    <td className={cell}><ML>GST %</ML><Input inputMode="decimal" {...register(`items.${i}.gst_percent`)} className={err(i, 'gst_percent') && 'border-bad'} /></td>
                    <td className="num flex items-center font-medium md:table-cell md:px-2 md:pt-5 md:text-right"><span className="mr-2 font-normal text-ink-2 md:hidden">Amount</span>{t.lines[i] != null ? money(D.fmtMoney(t.lines[i])) : '—'}</td>
                    <td className="flex justify-end md:table-cell md:pt-3 md:pr-5"><Button size="sm" variant="ghost" icon={Trash2} disabled={fields.length === 1} onClick={() => remove(i)} aria-label={`Remove line ${i + 1}`} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="border-t border-line px-5 py-3">
          <Button size="sm" icon={Plus} onClick={() => append(blankItem)}>Add another material</Button>
        </div>
      </Card>

      <Card className="mt-4" title="Bill photo or PDF">
        <PendingBillFiles files={billFiles} setFiles={setBillFiles} />
        <p className="mt-3 text-[13px] text-ink-3">Optional. Upload the supplier&apos;s bill from the computer, or take a photo of it. Photos are cleaned up so the text is easy to read.</p>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_380px]">
        <Card>
          <Field label="Note" hint="Truck number, weighbridge slip, anything useful later"><Input {...register('notes')} /></Field>
          {!hasExtras && (
            <button type="button" onClick={() => setMore((o) => !o)} aria-expanded={showMore}
              className="mt-4 inline-flex items-center gap-1 text-[13px] text-ink-2 hover:text-ink">
              <ChevronDown size={15} className={cx('transition-transform', showMore && 'rotate-180')} />
              {showMore ? 'Hide discount and other charges' : 'Discount or other charges on this bill?'}
            </button>
          )}
          {showMore && (
            <Field label="Other charges on the bill (₹)" hint="Freight, loading, unloading" className="mt-3 max-w-60" error={errors.other_charges?.message}>
              <Input inputMode="decimal" {...register('other_charges')} className={cx('text-right', errors.other_charges && 'border-bad')} />
            </Field>
          )}
        </Card>
        <Card>
          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between"><dt className="text-ink-2">Amount</dt><dd className="num">{money(D.fmtMoney(t.subtotal - t.discount))}</dd></div>
            {t.discount !== 0n && <div className="flex justify-between text-[13px] text-ink-3"><dt>after discount of</dt><dd className="num">{money(D.fmtMoney(t.discount))}</dd></div>}
            <div className="flex justify-between"><dt className="text-ink-2">GST</dt><dd className="num">{money(D.fmtMoney(t.gst))}</dd></div>
            {t.other !== 0n && <div className="flex justify-between"><dt className="text-ink-2">Other charges</dt><dd className="num">{money(D.fmtMoney(t.other))}</dd></div>}
            <div className="flex justify-between border-t border-line pt-3 text-base font-medium"><dt>Bill total</dt><dd className="num">{money(D.fmtMoney(t.grand))}</dd></div>
          </dl>
          <p className="mt-3 text-[13px] text-ink-3">This amount will be owed to the supplier. Pay it later from Payments.</p>
          {/* On a phone the top Save button is far away by now */}
          <Button type="submit" variant="primary" size="lg" loading={isSubmitting} className="mt-4 w-full md:hidden">Save goods received</Button>
        </Card>
      </div>
    </form>
  );
}
