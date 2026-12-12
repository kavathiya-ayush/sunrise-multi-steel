import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowDownToLine, ArrowUpFromLine, Plus, Ruler, Undo2 } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useList } from '../../hooks/useList';
import { useFeedback } from '../../components/feedback';
import { DataTable } from '../../components/DataTable';
import { DateRange, SelectFilter } from '../../components/filters';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner, Stat } from '../../components/ui';
import { decimalStr, newRequestId, showServerError } from '../../utils/forms';
import { BilletStack, YardKey, stackLabel, yardScale } from '../../components/Yard';
import { count, date, qty, today } from '../../utils/format';

const mt = (v) => `${qty(v)} MT`;
const pcs = (v) => `${count(v)} billets`;
const TYPE = {
  MADE: { label: 'Made', tone: 'good' },
  OUT: { label: 'Out', tone: 'accent' },
  OPENING: { label: 'Opening stock', tone: 'neutral' },
};

/** Billet sizes with stock and today's figures: [sizes, reload]. */
function useBilletSizes() {
  const [sizes, setSizes] = useState(null);
  const reload = useCallback(() => api.get('/billets/sizes').then(setSizes).catch(() => setSizes([])), []);
  useEffect(() => { reload(); }, [reload]);
  return [sizes, reload];
}

/** Opens the made/out form from ?new=made or ?new=out (dashboard buttons, phone shortcuts). */
function useEntryForm(reloadAll) {
  const [params, setParams] = useSearchParams();
  const fromUrl = { made: 'MADE', out: 'OUT' }[params.get('new')] || null;
  const [type, setType] = useState(fromUrl);
  const close = () => { setType(null); if (params.get('new')) setParams({}); };
  return { type, open: setType, close, saved: () => { close(); reloadAll(); } };
}

const sumBy = (rows, key) => rows.reduce((a, r) => a + Number(r[key] || 0), 0);

// ---------- Stock page ----------
export function BilletStockPage() {
  const { can } = useAuth();
  const [sizes, reload] = useBilletSizes();
  const form = useEntryForm(reload);
  const [sizesOpen, setSizesOpen] = useState(false);
  if (!sizes) return <Spinner />;
  const active = sizes.filter((s) => s.is_active);
  const scale = yardScale(Math.max(1, ...active.map((s) => Number(s.stock_pieces) + Number(s.out_today_pieces))));

  return (
    <div className="rise">
      <PageHeader title="Billet stock" subtitle="Billets made, billets out and what is in the yard, per size"
        actions={<>
          <Button icon={Ruler} onClick={() => setSizesOpen(true)}>Billet sizes</Button>
          {can('billets.create') && active.length > 0 && <>
            <Button icon={ArrowUpFromLine} onClick={() => form.open('OUT')}>Billets out</Button>
            <Button variant="primary" icon={ArrowDownToLine} onClick={() => form.open('MADE')}>Billets made</Button>
          </>}
        </>} />

      {active.length === 0 ? (
        <EmptyState title="No billet sizes yet" text="Add the sizes you cast, for example 100 x 100 mm. Billets already in the yard can be entered with each size."
          action={can('billets.create') && <Button variant="primary" icon={Plus} onClick={() => setSizesOpen(true)}>Add billet sizes</Button>} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat label="Billet stock" value={mt(sumBy(active, 'stock_weight'))} note={pcs(sumBy(active, 'stock_pieces'))} />
            <Stat label="Made today" value={mt(sumBy(active, 'made_today_weight'))} note={pcs(sumBy(active, 'made_today_pieces'))} />
            <Stat label="Out today" value={mt(sumBy(active, 'out_today_weight'))} note={pcs(sumBy(active, 'out_today_pieces'))} />
            <Stat label="This month" value={`${qty(sumBy(active, 'made_month_weight'))} MT made`} note={`${qty(sumBy(active, 'out_month_weight'))} MT out`} />
          </div>

          <div className="mt-6 mb-3 flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-[22px]">Stock by size</h2>
            <YardKey scale={scale} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {active.map((s) => {
              const avg = Number(s.stock_pieces) > 0 ? (Number(s.stock_weight) * 1000) / Number(s.stock_pieces) : null;
              return (
                <Card key={s.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-[20px] leading-tight">{s.name}</h3>
                      {avg != null && <p className="text-[13px] text-ink-3">About {Math.round(avg)} kg a billet</p>}
                    </div>
                    <div className="text-right">
                      <p className="display num text-[30px] leading-none">{qty(s.stock_weight)}<span className="ml-1 text-[16px] text-ink-3">MT</span></p>
                      <p className="num mt-1 text-[13px] text-ink-2">{count(s.stock_pieces)} billets</p>
                    </div>
                  </div>
                  <div className="mt-4 min-h-12 rounded-lg bg-raised p-3">
                    <BilletStack stock={s.stock_pieces} madeToday={s.made_today_pieces} outToday={s.out_today_pieces} scale={scale} label={stackLabel(s)} />
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-2 text-[13px]">
                    <div><dt className="text-ink-3">Made today</dt><dd className="num">{qty(s.made_today_weight)} MT, {count(s.made_today_pieces)} billets</dd></div>
                    <div><dt className="text-ink-3">Went out today</dt><dd className="num">{qty(s.out_today_weight)} MT, {count(s.out_today_pieces)} billets</dd></div>
                  </dl>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {sizesOpen && <BilletSizesModal sizes={sizes} onClose={() => setSizesOpen(false)} onChanged={reload} />}
      {form.type && <BilletEntryForm type={form.type} sizes={active} reloadSizes={reload} onClose={form.close} onSaved={form.saved} />}
    </div>
  );
}

// ---------- All entries ----------
export function BilletEntriesPage() {
  const { can } = useAuth();
  const { toast, confirm } = useFeedback();
  const [sizes, reloadSizes] = useBilletSizes();
  const list = useList('/billets/entries');
  const form = useEntryForm(() => { list.reload(); reloadSizes(); });

  const cancel = async (e) => {
    const reason = await confirm({ title: `Cancel ${e.entry_no}?`, askReason: true, danger: true, confirmLabel: 'Cancel entry',
      message: `${TYPE[e.entry_type].label}: ${e.size_name}, ${mt(e.weight_mt)}, ${pcs(e.pieces)}. It stays listed but no longer counts in stock.` });
    if (!reason) return;
    try { await api.post(`/billets/entries/${e.id}/cancel`, { reason }); toast(`${e.entry_no} cancelled`); list.reload(); reloadSizes(); }
    catch (err) { toast(err.message, 'bad'); }
  };

  // Built on every render so Cancel always reloads with the filters on screen.
  const columns = (() => {
    const only = (type, key, fmt) => (e) => (e.entry_type === type
      ? <span className={e.status === 'CANCELLED' ? 'text-ink-3 line-through' : ''}>{fmt(e[key])}</span> : '');
    return [
      { key: 'entry_date', label: 'Date', type: 'date',
        render: (e) => <><span className="whitespace-nowrap">{date(e.entry_date)}</span><span className="block font-mono text-[11px] text-ink-3">{e.entry_no}</span></> },
      { key: 'entry_type', label: 'Made / out', sortable: false, render: (e) => <Badge tone={TYPE[e.entry_type].tone}>{TYPE[e.entry_type].label}</Badge> },
      { key: 'size_name', label: 'Size' },
      { key: 'made_weight', label: 'Made (MT)', type: 'qty', sortable: false, render: only('MADE', 'weight_mt', qty) },
      { key: 'made_pieces', label: 'Made (pcs)', type: 'count', sortable: false, render: only('MADE', 'pieces', count) },
      { key: 'out_weight', label: 'Out (MT)', type: 'qty', sortable: false, render: only('OUT', 'weight_mt', qty) },
      { key: 'out_pieces', label: 'Out (pcs)', type: 'count', sortable: false, render: only('OUT', 'pieces', count) },
      { key: 'note', label: 'Note', sortable: false, className: 'max-w-56 truncate',
        render: (e) => (e.status === 'CANCELLED' ? `Cancelled: ${e.cancel_reason}`
          : e.entry_type === 'OPENING' ? `Opening stock: ${mt(e.weight_mt)}, ${pcs(e.pieces)}` : e.note || '—') },
      { key: 'entered_by', label: 'Entered by', sortable: false },
      ...(can('billets.cancel') ? [{
        key: '_actions', label: '', render: (e) => (e.status === 'ACTIVE' ? <Button size="sm" variant="ghost" icon={Undo2} onClick={() => cancel(e)}>Cancel</Button> : null),
      }] : []),
    ];
  })();

  const active = (sizes || []).filter((s) => s.is_active);
  return (
    <>
      <PageHeader title="Billets made and out" subtitle="Every entry, newest first. Cancelled entries stay listed and do not count"
        actions={can('billets.create') && active.length > 0 && <>
          <Button icon={ArrowUpFromLine} onClick={() => form.open('OUT')}>Billets out</Button>
          <Button variant="primary" icon={ArrowDownToLine} onClick={() => form.open('MADE')}>Billets made</Button>
        </>} />
      <DataTable list={list} columns={columns} title="Billets made and out" emptyText="No billets entered yet"
        filters={<>
          <DateRange query={list.query} setQuery={list.setQuery} />
          <SelectFilter label="Made / out" value={list.query.entry_type} onChange={(v) => list.setQuery({ entry_type: v })}
            options={[{ value: 'MADE', label: 'Made' }, { value: 'OUT', label: 'Out' }, { value: 'OPENING', label: 'Opening stock' }]} />
          <SelectFilter label="Size" value={list.query.size_id} onChange={(v) => list.setQuery({ size_id: v })}
            options={(sizes || []).map((s) => ({ value: String(s.id), label: s.name }))} />
          <SelectFilter label="Status" value={list.query.status} onChange={(v) => list.setQuery({ status: v })}
            options={[{ value: 'ACTIVE', label: 'Counted' }, { value: 'CANCELLED', label: 'Cancelled' }]} />
        </>} />
      {form.type && <BilletEntryForm type={form.type} sizes={active} reloadSizes={reloadSizes} onClose={form.close} onSaved={form.saved} />}
    </>
  );
}

// ---------- Made / out form ----------
function BilletEntryForm({ type, sizes, reloadSizes, onClose, onSaved }) {
  const { toast } = useFeedback();
  const [requestId] = useState(newRequestId);
  const made = type === 'MADE';
  const schema = z.object({
    entry_date: z.string().min(1, 'Choose the date'),
    size_id: z.string().min(1, 'Choose the billet size'),
    weight_mt: decimalStr(3, 'Weight', { positive: true }),
    pieces: z.string().regex(/^\d+$/, 'Enter the number of pieces').refine((v) => Number(v) > 0, 'Pieces must be more than zero'),
    note: z.string().max(300).optional(),
  });
  const form = useForm({ resolver: zodResolver(schema),
    defaultValues: { entry_date: today(), size_id: sizes.length === 1 ? String(sizes[0].id) : '', weight_mt: '', pieces: '', note: '' } });
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = form;
  const size = sizes.find((s) => String(s.id) === watch('size_id'));
  const w = Number(watch('weight_mt')), p = Number(watch('pieces'));
  const each = w > 0 && p > 0 ? Math.round((w * 1000) / p) : null;
  const tooMuch = !made && size && (w > Number(size.stock_weight) || p > Number(size.stock_pieces));

  const submit = handleSubmit(async (v) => {
    try {
      const res = await api.post('/billets/entries', { ...v, entry_type: type, size_id: Number(v.size_id), pieces: Number(v.pieces), request_id: requestId });
      toast(res.duplicate ? 'This entry was already saved' : `${res.entry_no} saved`);
      onSaved();
    } catch (e) { showServerError(e, form, toast); reloadSizes(); }
  });

  return (
    <Modal open onClose={onClose} title={made ? 'Billets made' : 'Billets out'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={isSubmitting} onClick={submit}>{made ? 'Save billets made' : 'Save billets out'}</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Size" required error={errors.size_id?.message}>
          <Select autoFocus={sizes.length > 1} {...register('size_id')}>
            <option value="">Choose</option>
            {sizes.map((s) => <option key={s.id} value={s.id}>{s.name}{made ? '' : ` (${qty(s.stock_weight)} MT in stock)`}</option>)}
          </Select>
        </Field>
        <Field label="Date" required error={errors.entry_date?.message}><Input type="date" max={today()} {...register('entry_date')} /></Field>
        <Field label="Weight (MT)" required error={errors.weight_mt?.message}><Input inputMode="decimal" {...register('weight_mt')} placeholder="e.g. 12.500" /></Field>
        <Field label="Pieces" required error={errors.pieces?.message}><Input inputMode="numeric" {...register('pieces')} placeholder="e.g. 30" /></Field>
        <div className="space-y-1 text-[13px] sm:col-span-2">
          {size && <p className="text-ink-2">In the yard now: <span className="num font-medium text-ink">{mt(size.stock_weight)}, {pcs(size.stock_pieces)}</span></p>}
          {each != null && <p className="text-ink-3">That is about {each} kg per billet.</p>}
          {tooMuch && <p className="text-bad">More than what is in stock. Check the weight and pieces.</p>}
        </div>
        <Field label="Note" className="sm:col-span-2"><Input {...register('note')} placeholder={made ? 'Optional: shift, heat numbers' : 'Optional'} /></Field>
      </form>
    </Modal>
  );
}

// ---------- Sizes ----------
function BilletSizesModal({ sizes, onClose, onChanged }) {
  const { can } = useAuth();
  const { toast } = useFeedback();
  const blank = { name: '', opening_weight_mt: '', opening_pieces: '', opening_entry_date: today() };
  const [f, setF] = useState(blank);
  const [withStock, setWithStock] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  const add = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = withStock ? { ...f, opening_pieces: f.opening_pieces ? Number(f.opening_pieces) : '' } : { name: f.name };
      const s = await api.post('/billets/sizes', body);
      toast(`${s.name} added`); setF(blank); setWithStock(false); onChanged();
    } catch (err) { toast(err.message, 'bad'); } finally { setBusy(false); }
  };
  const toggle = async (s) => {
    try { await api.put(`/billets/sizes/${s.id}`, { is_active: !s.is_active }); onChanged(); }
    catch (err) { toast(err.message, 'bad'); }
  };

  return (
    <Modal open onClose={onClose} title="Billet sizes">
      {can('billets.create') && (
        <form onSubmit={add} className="mb-5 rounded-lg border border-line p-4">
          <div className="flex gap-2">
            <Input value={f.name} onChange={set('name')} placeholder="New size, for example 100 x 100 mm" aria-label="New billet size" />
            <Button type="submit" variant="primary" loading={busy} disabled={f.name.trim().length < 2}>Add</Button>
          </div>
          <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-2">
            <input type="checkbox" checked={withStock} onChange={(e) => setWithStock(e.target.checked)} className="accent-[#f39200]" />
            Billets of this size are already in the yard
          </label>
          {withStock && (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label="Weight (MT)"><Input inputMode="decimal" value={f.opening_weight_mt} onChange={set('opening_weight_mt')} /></Field>
              <Field label="Pieces"><Input inputMode="numeric" value={f.opening_pieces} onChange={set('opening_pieces')} /></Field>
              <Field label="Counted on"><Input type="date" max={today()} value={f.opening_entry_date} onChange={set('opening_entry_date')} /></Field>
            </div>
          )}
        </form>
      )}
      {sizes.length === 0 ? <p className="text-sm text-ink-3">No sizes yet.</p> : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {sizes.map((s) => (
            <li key={s.id} className={`flex items-center gap-3 px-3 py-2 text-sm ${s.is_active ? '' : 'text-ink-3'}`}>
              <span className="flex-1">{s.name}{!s.is_active && ' (not in use)'}</span>
              <span className="num text-[13px] text-ink-3">{qty(s.stock_weight)} MT, {count(s.stock_pieces)} billets</span>
              {can('billet_sizes.manage') && <Button size="sm" variant="ghost" onClick={() => toggle(s)}>{s.is_active ? 'Hide' : 'Use again'}</Button>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[13px] text-ink-3">A size with billets in stock can&apos;t be hidden. Past entries keep their size.</p>
    </Modal>
  );
}
