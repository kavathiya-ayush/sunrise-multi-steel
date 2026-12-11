import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Undo2 } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useList } from '../../hooks/useList';
import { useSettings } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { DataTable } from '../../components/DataTable';
import { DateRange, SelectFilter } from '../../components/filters';
import { Badge, Button, Field, Input, Modal, PageHeader, Select } from '../../components/ui';
import { decimalStr, newRequestId, showServerError } from '../../utils/forms';
import { date, money, today } from '../../utils/format';

/** Always offered after the types in settings; the note must then say what it was. */
export const OTHER_EXPENSE = 'Other expense';
export const expenseTypes = (settings) => [...(settings?.expense_types || []), OTHER_EXPENSE];

function ExpenseForm({ onClose, onSaved }) {
  const { toast } = useFeedback();
  const settings = useSettings();
  const [requestId] = useState(newRequestId);
  const schema = z.object({
    expense_date: z.string().min(1, 'Choose the date'),
    expense_type: z.string().min(1, 'Choose what the money was spent on'),
    amount: decimalStr(2, 'Amount', { positive: true }),
    paid_to: z.string().max(150).optional(),
    payment_mode: z.string().min(1, 'Choose how it was paid'),
    reference_no: z.string().max(80).optional(),
    notes: z.string().max(500).optional(),
  }).refine((v) => v.expense_type !== OTHER_EXPENSE || v.notes?.trim(), { path: ['notes'], message: 'Write what this expense was for' });
  const form = useForm({ resolver: zodResolver(schema),
    defaultValues: { expense_date: today(), expense_type: '', amount: '', paid_to: '', payment_mode: settings?.payment_modes[0] || '', reference_no: '', notes: '' } });
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = form;
  const other = watch('expense_type') === OTHER_EXPENSE;

  const submit = handleSubmit(async (v) => {
    try {
      const res = await api.post('/expenses', { ...v, request_id: requestId });
      toast(res.duplicate ? 'This expense was already saved' : `${res.expense_no} saved`);
      onSaved();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} title="Add expense"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={isSubmitting} onClick={submit}>Save expense</Button></>}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Spent on" required error={errors.expense_type?.message} className="sm:col-span-2">
          <Select autoFocus {...register('expense_type')}>
            <option value="">Choose</option>
            {expenseTypes(settings).map((t) => <option key={t}>{t}</option>)}
          </Select>
        </Field>
        <Field label="Amount (₹)" required error={errors.amount?.message}><Input inputMode="decimal" {...register('amount')} /></Field>
        <Field label="Date" required error={errors.expense_date?.message}><Input type="date" max={today()} {...register('expense_date')} /></Field>
        <Field label="Paid to" error={errors.paid_to?.message}><Input {...register('paid_to')} placeholder="Person or company" /></Field>
        <Field label="Paid by" required error={errors.payment_mode?.message}>
          <Select {...register('payment_mode')}>{settings?.payment_modes.map((m) => <option key={m}>{m}</option>)}</Select>
        </Field>
        <Field label="Bill or voucher number"><Input {...register('reference_no')} /></Field>
        <Field label={other ? 'What was it for?' : 'Note'} required={other} error={errors.notes?.message}>
          <Input {...register('notes')} placeholder={other ? 'Weighbridge calibration' : 'Optional'} />
        </Field>
        <p className="text-[13px] text-ink-3 sm:col-span-2">
          Not for stock materials. Scrap, ferro alloys, ramming mass and other store items are entered once, with Goods received.
          Freight on a supplier&apos;s bill goes in that bill&apos;s other charges.
        </p>
      </form>
    </Modal>
  );
}

/** Plant running costs: one list, one button. Wrong entries are cancelled, never deleted. */
export function ExpensesPage() {
  const { can } = useAuth();
  const { toast, confirm } = useFeedback();
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(params.get('new') === '1');
  const list = useList('/expenses');

  const close = () => { setOpen(false); if (params.get('new')) setParams({}); };
  const cancel = async (e) => {
    const reason = await confirm({ title: `Cancel ${e.expense_no}?`, askReason: true, danger: true, confirmLabel: 'Cancel expense',
      message: 'The expense stays listed for audit but no longer counts in any total.' });
    if (!reason) return;
    try { await api.post(`/expenses/${e.id}/cancel`, { reason }); toast(`${e.expense_no} cancelled`); list.reload(); }
    catch (err) { toast(err.message, 'bad'); }
  };

  const columns = useMemo(() => [
    { key: 'expense_date', label: 'Date', type: 'date',
      render: (e) => <><span className="whitespace-nowrap">{date(e.expense_date)}</span><span className="block font-mono text-[11px] text-ink-3">{e.expense_no}</span></> },
    { key: 'expense_type', label: 'Spent on' },
    { key: 'amount', label: 'Amount', type: 'money',
      render: (e) => <span className={e.status === 'CANCELLED' ? 'text-ink-3 line-through' : ''}>{money(e.amount)}</span> },
    { key: 'paid_to', label: 'Paid to', sortable: false },
    { key: 'payment_mode', label: 'Paid by', sortable: false },
    { key: 'reference_no', label: 'Bill / voucher', sortable: false },
    { key: 'notes', label: 'Note', sortable: false, className: 'max-w-56 truncate',
      render: (e) => (e.status === 'CANCELLED' ? `Cancelled: ${e.cancel_reason}` : e.notes || '—') },
    { key: 'status', label: 'Status', sortable: false, render: (e) => (e.status === 'CANCELLED' ? <Badge>Cancelled</Badge> : <Badge tone="good">Counted</Badge>) },
    ...(can('expenses.cancel') ? [{
      key: '_actions', label: '', render: (e) => (e.status === 'ACTIVE' ? <Button size="sm" variant="ghost" icon={Undo2} onClick={() => cancel(e)}>Cancel</Button> : null),
    }] : []),
  ], [can]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader title="Expenses" subtitle="Electricity, fuel, repairs and other running costs. Cancelled expenses stay listed and do not count in totals"
        actions={can('expenses.create') && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)}>Add expense</Button>} />
      <DataTable list={list} columns={columns} title="Expenses" emptyText="No expenses entered yet"
        filters={<>
          <DateRange query={list.query} setQuery={list.setQuery} />
          <SelectFilter label="Spent on" value={list.query.expense_type} onChange={(v) => list.setQuery({ expense_type: v })} options={expenseTypes(settings)} />
          <SelectFilter label="Paid by" value={list.query.payment_mode} onChange={(v) => list.setQuery({ payment_mode: v })} options={settings?.payment_modes || []} />
          <SelectFilter label="Status" value={list.query.status} onChange={(v) => list.setQuery({ status: v })} options={[{ value: 'ACTIVE', label: 'Counted' }, { value: 'CANCELLED', label: 'Cancelled' }]} />
        </>} />
      {open && <ExpenseForm onClose={close} onSaved={() => { close(); list.reload(); }} />}
    </>
  );
}
