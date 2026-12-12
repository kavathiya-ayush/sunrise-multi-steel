import { useCallback, useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { HandCoins, Pencil, Plus, Undo2, UserPlus } from 'lucide-react';
import * as D from '@decimal';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useList } from '../../hooks/useList';
import { useSettings } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { DataTable } from '../../components/DataTable';
import { DateRange, SelectFilter } from '../../components/filters';
import { SearchSelect } from '../../components/SearchSelect';
import { Badge, Button, Field, Input, Modal, PageHeader, Select } from '../../components/ui';
import { decimalStr, newRequestId, showServerError } from '../../utils/forms';
import { date, money, today } from '../../utils/format';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : '—');
const daysInMonth = (ym) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
const payText = (l) => (l.pay_type === 'DAILY' ? `${money(l.rate)} a day` : `${money(l.rate)} a month`);
const safe = (fn) => { try { return fn(); } catch { return null; } };

/** Same rule as the server: daily = rate x days; monthly = salary x days / days in the month. */
function earnedFor(l, days, ym) {
  const r = D.parse(l.rate, 2), d = D.parse(days, 1);
  if (l.pay_type === 'DAILY') return D.mul(r, 2, d, 1, 2);
  return D.div(D.mul(r, 2, d, 1, 3), 3, BigInt(daysInMonth(ym)), 0, 2);
}

/** Paying in the first half of a month is usually last month's salary. */
function defaultSalaryMonth() {
  const t = today();
  if (Number(t.slice(8, 10)) > 15) return t.slice(0, 7);
  const d = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 2, 1));
  return d.toISOString().slice(0, 7);
}

function useLabourers() {
  const [rows, setRows] = useState([]);
  const reload = useCallback(() => api.get('/labourers?all=1&active=1').then((r) => setRows(r.rows)), []);
  useEffect(() => { reload(); }, [reload]);
  return [rows, reload];
}
const labourerOptions = (rows) => rows.map((l) => ({ value: l.id, label: l.name, meta: payText(l), group: l.work || 'Other work' }));

// ---------- Forms ----------
function AdvanceForm({ labourers, onClose, onSaved }) {
  const { toast } = useFeedback();
  const settings = useSettings();
  const [requestId] = useState(newRequestId);
  const schema = z.object({
    labourer_id: z.coerce.string().min(1, 'Choose the person'),
    pay_date: z.string().min(1, 'Choose the date'),
    amount: decimalStr(2, 'Amount', { positive: true }),
    payment_mode: z.string().min(1, 'Choose how it was paid'),
    notes: z.string().max(500).optional(),
  });
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { labourer_id: '', pay_date: today(), amount: '', payment_mode: settings?.payment_modes[0] || '', notes: '' } });
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = form;
  const who = labourers.find((l) => String(l.id) === String(watch('labourer_id')));

  const submit = handleSubmit(async (v) => {
    try {
      const res = await api.post('/labour/advances', { ...v, labourer_id: Number(v.labourer_id), request_id: requestId });
      toast(res.duplicate ? 'This advance was already saved' : `${res.entry_no} saved`);
      onSaved();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} title="Give advance"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={isSubmitting} onClick={submit}>Save advance</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Given to" required error={errors.labourer_id?.message} className="sm:col-span-2"
          hint={who && `Advance not yet cut: ${money(who.pending_advance)}`}>
          <SearchSelect options={labourerOptions(labourers)} value={watch('labourer_id')} onChange={(v) => setValue('labourer_id', v, { shouldValidate: true })} placeholder="Search name" invalid={Boolean(errors.labourer_id)} />
        </Field>
        <Field label="Amount (₹)" required error={errors.amount?.message}><Input inputMode="decimal" {...register('amount')} /></Field>
        <Field label="Date" required error={errors.pay_date?.message}><Input type="date" max={today()} {...register('pay_date')} /></Field>
        <Field label="Paid by" required error={errors.payment_mode?.message}>
          <Select {...register('payment_mode')}>{settings?.payment_modes.map((m) => <option key={m}>{m}</option>)}</Select>
        </Field>
        <Field label="Note"><Input {...register('notes')} placeholder="Optional" /></Field>
        <p className="text-[13px] text-ink-3 sm:col-span-2">The advance is cut from a later salary when you pay it.</p>
      </form>
    </Modal>
  );
}

function SalaryForm({ labourers, onClose, onSaved }) {
  const { toast } = useFeedback();
  const settings = useSettings();
  const [requestId] = useState(newRequestId);
  const schema = z.object({
    labourer_id: z.coerce.string().min(1, 'Choose the person'),
    salary_month: z.string().regex(/^\d{4}-\d{2}$/, 'Choose the month'),
    days_worked: decimalStr(1, 'Days worked', { positive: true }),
    extra: decimalStr(2, 'Extra', { required: false }),
    advance_cut: decimalStr(2, 'Advance cut', { required: false }),
    pay_date: z.string().min(1, 'Choose the date'),
    payment_mode: z.string().min(1, 'Choose how it was paid'),
    notes: z.string().max(500).optional(),
  });
  const form = useForm({ resolver: zodResolver(schema), defaultValues: {
    labourer_id: '', salary_month: defaultSalaryMonth(), days_worked: '', extra: '', advance_cut: '',
    pay_date: today(), payment_mode: settings?.payment_modes[0] || '', notes: '' } });
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = form;
  const [labourerId, ym, days, extra, cut] = watch(['labourer_id', 'salary_month', 'days_worked', 'extra', 'advance_cut']);
  const who = labourers.find((l) => String(l.id) === String(labourerId));
  const dim = /^\d{4}-\d{2}$/.test(ym) ? daysInMonth(ym) : 31;

  const pick = (id) => {
    const l = labourers.find((x) => String(x.id) === String(id));
    setValue('labourer_id', id, { shouldValidate: true });
    if (l?.pay_type === 'MONTHLY') setValue('days_worked', String(dim));
    setValue('advance_cut', l && Number(l.pending_advance) > 0 ? l.pending_advance : '');
  };

  // Live preview with the same exact decimal code the server uses; the server recalculates on save.
  const earned = who && days && safe(() => earnedFor(who, days, ym));
  const extraN = safe(() => D.money(extra || '0')) ?? 0n;
  const cutN = safe(() => D.money(cut || '0')) ?? 0n;
  const pending = who ? D.money(who.pending_advance) : 0n;
  const net = earned != null ? earned + extraN - cutN : null;
  const cutError = cutN > pending ? `Only ${money(who?.pending_advance || 0)} advance is pending`
    : earned != null && cutN > earned + extraN ? 'More than the salary earned' : undefined;
  const tooManyDays = safe(() => D.parse(days, 1) > BigInt(dim) * 10n);

  const submit = handleSubmit(async (v) => {
    try {
      const res = await api.post('/labour/salaries', { ...v, labourer_id: Number(v.labourer_id), extra: v.extra || undefined, advance_cut: v.advance_cut || undefined, request_id: requestId });
      toast(res.duplicate ? 'This salary was already saved' : `${res.entry_no} saved. Paid ${money(res.amount)}`);
      onSaved();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} wide title="Pay salary"
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={isSubmitting} disabled={Boolean(cutError) || tooManyDays} onClick={submit}>Save salary</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-3">
        <Field label="Labourer" required error={errors.labourer_id?.message} className="sm:col-span-2" hint={who && `${who.work || 'Labour'} · ${payText(who)}`}>
          <SearchSelect options={labourerOptions(labourers)} value={labourerId} onChange={pick} placeholder="Search name" invalid={Boolean(errors.labourer_id)} />
        </Field>
        <Field label="Salary for month" required error={errors.salary_month?.message}>
          <Input type="month" max={today().slice(0, 7)} {...register('salary_month')} />
        </Field>
        <Field label="Days worked" required error={errors.days_worked?.message || (tooManyDays ? `This month has only ${dim} days` : undefined)}
          hint={who?.pay_type === 'MONTHLY' ? `Full month is ${dim} days` : 'Half day = 0.5'}>
          <Input inputMode="decimal" {...register('days_worked')} />
        </Field>
        <Field label="Extra (₹)" error={errors.extra?.message} hint="Overtime or bonus"><Input inputMode="decimal" {...register('extra')} placeholder="0" /></Field>
        <Field label="Cut from advance (₹)" error={errors.advance_cut?.message || cutError} hint={who && `Pending advance ${money(who.pending_advance)}`}>
          <Input inputMode="decimal" {...register('advance_cut')} placeholder="0" disabled={!who || pending === 0n} />
        </Field>

        <div className="rounded-lg bg-raised p-4 text-sm sm:col-span-3">
          <div className="flex justify-between"><span className="text-ink-2">Salary earned</span><span className="num">{earned != null ? money(D.fmtMoney(earned)) : '—'}</span></div>
          {extraN > 0n && <div className="mt-1 flex justify-between"><span className="text-ink-2">Extra</span><span className="num">+ {money(D.fmtMoney(extraN))}</span></div>}
          {cutN > 0n && <div className="mt-1 flex justify-between"><span className="text-ink-2">Advance cut</span><span className="num">− {money(D.fmtMoney(cutN))}</span></div>}
          <div className="mt-2 flex justify-between border-t border-line pt-2 font-medium"><span>Pay now</span><span className="num text-[16px]">{net != null && net >= 0n ? money(D.fmtMoney(net)) : '—'}</span></div>
        </div>

        <Field label="Date paid" required error={errors.pay_date?.message}><Input type="date" max={today()} {...register('pay_date')} /></Field>
        <Field label="Paid by" required error={errors.payment_mode?.message}>
          <Select {...register('payment_mode')}>{settings?.payment_modes.map((m) => <option key={m}>{m}</option>)}</Select>
        </Field>
        <Field label="Note"><Input {...register('notes')} placeholder="Optional" /></Field>
      </form>
    </Modal>
  );
}

function LabourerForm({ labourer, onClose, onSaved }) {
  const { toast } = useFeedback();
  const editing = Boolean(labourer?.id);
  const schema = z.object({
    name: z.string().trim().min(2, 'Enter the name'),
    phone: z.string().max(30).optional(),
    work: z.string().max(80).optional(),
    pay_type: z.enum(['DAILY', 'MONTHLY']),
    rate: decimalStr(2, 'Rate', { positive: true }),
    is_active: z.boolean(),
  });
  const form = useForm({ resolver: zodResolver(schema), defaultValues: editing
    ? { name: labourer.name, phone: labourer.phone || '', work: labourer.work || '', pay_type: labourer.pay_type, rate: labourer.rate, is_active: Boolean(labourer.is_active) }
    : { name: '', phone: '', work: '', pay_type: 'DAILY', rate: '', is_active: true } });
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = form;
  const daily = watch('pay_type') === 'DAILY';

  const submit = handleSubmit(async (v) => {
    try {
      if (editing) await api.put(`/labourers/${labourer.id}`, v); else await api.post('/labourers', v);
      toast(editing ? `${v.name} updated` : `${v.name} added`);
      onSaved();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} title={editing ? `Edit ${labourer.name}` : 'Add labourer'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={isSubmitting} onClick={submit}>Save</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required error={errors.name?.message} className="sm:col-span-2"><Input autoFocus {...register('name')} /></Field>
        <Field label="Work"><Input {...register('work')} placeholder="Furnace helper" /></Field>
        <Field label="Phone"><Input {...register('phone')} /></Field>
        <Field label="Paid" required>
          <Select {...register('pay_type')}><option value="DAILY">Daily wage</option><option value="MONTHLY">Monthly salary</option></Select>
        </Field>
        <Field label={daily ? 'Wage per day (₹)' : 'Salary per month (₹)'} required error={errors.rate?.message}><Input inputMode="decimal" {...register('rate')} /></Field>
        {editing && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="size-4 accent-[#f39200]" {...register('is_active')} />
            Still working here <span className="text-ink-3">(untick when the person leaves)</span>
          </label>
        )}
        {editing && <p className="text-[13px] text-ink-3 sm:col-span-2">A new rate applies to salaries paid from now on. Past salaries keep the rate they were paid at.</p>}
      </form>
    </Modal>
  );
}

// ---------- Pages ----------
const TYPE_BADGE = { ADVANCE: <Badge tone="warn">Advance</Badge>, SALARY: <Badge tone="good">Salary</Badge> };

/** Salary and advances: one list, two buttons. */
export function LabourPaymentsPage() {
  const { can } = useAuth();
  const { toast, confirm } = useFeedback();
  const [labourers, reloadLabourers] = useLabourers();
  const [open, setOpen] = useState(null);
  const list = useList('/labour/payments');

  const close = () => setOpen(null);
  const saved = () => { close(); list.reload(); reloadLabourers(); };
  const cancel = async (p) => {
    const reason = await confirm({ title: `Cancel ${p.entry_no}?`, askReason: true, danger: true, confirmLabel: 'Cancel entry',
      message: p.entry_type === 'SALARY'
        ? 'The salary stays listed but no longer counts. Any advance it cut becomes pending again, and the month can be paid again.'
        : 'The advance stays listed but no longer counts.' });
    if (!reason) return;
    try { await api.post(`/labour/payments/${p.id}/cancel`, { reason }); toast(`${p.entry_no} cancelled`); list.reload(); reloadLabourers(); }
    catch (e) { toast(e.message, 'bad'); }
  };

  // Built on every render so Cancel always reloads with the filters on screen.
  const columns = [
    { key: 'pay_date', label: 'Date paid', type: 'date',
      render: (p) => <><span className="whitespace-nowrap">{date(p.pay_date)}</span><span className="block font-mono text-[11px] text-ink-3">{p.entry_no}</span></> },
    { key: 'entry_type', label: 'Type', sortable: false, render: (p) => TYPE_BADGE[p.entry_type] },
    { key: 'labourer_name', label: 'Labourer' },
    { key: 'salary_month', label: 'For month', render: (p) => (p.entry_type === 'SALARY' ? monthName(p.salary_month) : '—') },
    { key: 'days_worked', label: 'Days', sortable: false, render: (p) => p.days_worked ?? '—' },
    { key: 'earned', label: 'Earned', type: 'money', sortable: false, render: (p) => (p.entry_type === 'SALARY' ? money(Number(p.earned) + Number(p.extra)) : '—') },
    { key: 'advance_cut', label: 'Advance cut', type: 'money', sortable: false, render: (p) => (Number(p.advance_cut) ? money(p.advance_cut) : '—') },
    { key: 'amount', label: 'Paid', type: 'money',
      render: (p) => <span className={p.status === 'CANCELLED' ? 'text-ink-3 line-through' : 'font-medium'}>{money(p.amount)}</span> },
    { key: 'payment_mode', label: 'Paid by', sortable: false },
    { key: 'notes', label: 'Note', sortable: false, className: 'max-w-48 truncate',
      render: (p) => (p.status === 'CANCELLED' ? `Cancelled: ${p.cancel_reason}` : p.notes || '—') },
    ...(can('labour.cancel') ? [{
      key: '_actions', label: '', render: (p) => (p.status === 'ACTIVE' ? <Button size="sm" variant="ghost" icon={Undo2} onClick={() => cancel(p)}>Cancel</Button> : null),
    }] : []),
  ];

  return (
    <>
      <PageHeader title="Salary and advances" subtitle="Advances given and salaries paid. Cancelled entries stay listed and do not count in totals"
        actions={can('labour.manage') && <>
          <Button icon={HandCoins} onClick={() => setOpen('advance')} disabled={!labourers.length}>Give advance</Button>
          <Button variant="primary" icon={Plus} onClick={() => setOpen('salary')} disabled={!labourers.length}>Pay salary</Button>
        </>} />
      {!labourers.length && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-card px-5 py-4 text-sm">
          <span className="flex-1">First add the people you pay. Then you can give advances and pay salaries here.</span>
          {can('labour.manage') && <Button variant="primary" icon={UserPlus} to="/labour/people">Add labourers</Button>}
        </div>
      )}
      <DataTable list={list} columns={columns} title="Salary and advances" emptyText="No salary or advance entered yet"
        filters={<>
          <DateRange query={list.query} setQuery={list.setQuery} />
          <SelectFilter label="Labourer" value={list.query.labourer_id} onChange={(v) => list.setQuery({ labourer_id: v })} options={labourers.map((l) => ({ value: l.id, label: l.name }))} />
          <SelectFilter label="Type" value={list.query.entry_type} onChange={(v) => list.setQuery({ entry_type: v })} options={[{ value: 'SALARY', label: 'Salary' }, { value: 'ADVANCE', label: 'Advance' }]} />
          <SelectFilter label="Status" value={list.query.status} onChange={(v) => list.setQuery({ status: v })} options={[{ value: 'ACTIVE', label: 'Counted' }, { value: 'CANCELLED', label: 'Cancelled' }]} />
        </>} />
      {open === 'advance' && <AdvanceForm labourers={labourers} onClose={close} onSaved={saved} />}
      {open === 'salary' && <SalaryForm labourers={labourers} onClose={close} onSaved={saved} />}
    </>
  );
}

export function LabourersPage() {
  const { can } = useAuth();
  const [editing, setEditing] = useState(null);
  const list = useList('/labourers', { active: '1' });
  const columns = useMemo(() => [
    { key: 'name', label: 'Name' },
    { key: 'work', label: 'Work', render: (l) => l.work || '—' },
    { key: 'rate', label: 'Pay', render: (l) => payText(l) },
    { key: 'pending_advance', label: 'Advance pending', type: 'money',
      render: (l) => (Number(l.pending_advance) ? <span className="font-medium text-bad">{money(l.pending_advance)}</span> : '—') },
    { key: 'last_salary_month', label: 'Last salary', sortable: false, render: (l) => monthName(l.last_salary_month) },
    { key: 'phone', label: 'Phone', sortable: false, render: (l) => l.phone || '—' },
    { key: 'is_active', label: 'Status', sortable: false, render: (l) => (l.is_active ? <Badge tone="good">Working</Badge> : <Badge>Left</Badge>) },
    ...(can('labour.manage') ? [{ key: '_edit', label: '', render: (l) => <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(l)}>Edit</Button> }] : []),
  ], [can]);

  return (
    <>
      <PageHeader title="Labourers" subtitle="Everyone paid a daily wage or a monthly salary, with any advance not yet cut"
        actions={can('labour.manage') && <Button variant="primary" icon={UserPlus} onClick={() => setEditing({})}>Add labourer</Button>} />
      <DataTable list={list} columns={columns} title="Labourers" emptyText="No labourers added yet"
        filters={<>
          <SelectFilter label="Paid" value={list.query.pay_type} onChange={(v) => list.setQuery({ pay_type: v })} options={[{ value: 'DAILY', label: 'Daily wage' }, { value: 'MONTHLY', label: 'Monthly salary' }]} />
          <SelectFilter label="Status" all="Everyone" value={list.query.active} onChange={(v) => list.setQuery({ active: v })} options={[{ value: '1', label: 'Working' }, { value: '0', label: 'Left' }]} />
        </>} />
      {editing && <LabourerForm labourer={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload(); }} />}
    </>
  );
}
