import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Landmark } from 'lucide-react';
import * as D from '@decimal';
import { api } from '../../services/api';
import { useOptions, useSettings, supplierOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { SearchSelect } from '../../components/SearchSelect';
import { Button, Card, DocNo, EmptyState, Field, Input, PageHeader, Select, Spinner, StatusBadge, Textarea, cx } from '../../components/ui';
import { newRequestId, showServerError } from '../../utils/forms';
import { money, date, today } from '../../utils/format';

const schema = z.object({
  payment_date: z.string().min(1, 'Choose the payment date'),
  payment_mode: z.string().min(1, 'Choose a payment mode'),
  account: z.string().optional(),
  reference_no: z.string().max(80).optional(),
  cheque_no: z.string().max(30).optional(),
  notes: z.string().max(500).optional(),
}).refine((v) => v.payment_mode !== 'Cheque' || v.cheque_no?.trim(), { message: 'Enter the cheque number', path: ['cheque_no'] });

const toUnits = (v) => { try { return v ? D.money(v) : 0n; } catch { return null; } };

export function RecordPaymentPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const settings = useSettings();
  const { suppliers } = useOptions();
  const { toast, confirm } = useFeedback();
  const [supplierId, setSupplierId] = useState(params.get('supplier') || '');
  const [payables, setPayables] = useState(null);
  const [amounts, setAmounts] = useState({}); // row key -> amount string
  const [requestId] = useState(newRequestId);
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { payment_date: today(), payment_mode: '', account: '', reference_no: '', cheque_no: '', notes: '' } });
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = form;

  useEffect(() => {
    setPayables(null);
    setAmounts({});
    if (!supplierId) return;
    let current = true; // a slow answer for a supplier no longer chosen is ignored
    api.get(`/suppliers/${supplierId}/payables`).then((p) => {
      if (!current) return;
      setPayables(p);
      const inv = params.get('invoice');
      const target = p.invoices.find((i) => String(i.id) === inv);
      if (target) setAmounts({ [`p${target.id}`]: target.balance });
    }).catch((e) => current && toast(e.message, 'bad'));
    return () => { current = false; };
  }, [supplierId]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = payables ? [
    ...(payables.opening ? [{ key: 'ob', label: 'Opening balance', sub: `As of ${date(payables.opening.as_of_date)}`, total: payables.opening.amount, paid: payables.opening.paid_amount, balance: payables.opening.balance }] : []),
    ...payables.invoices.map((i) => ({ key: `p${i.id}`, id: i.id, label: i.supplier_invoice_no, no: i.purchase_no, sub: date(i.purchase_date), total: i.grand_total, paid: i.amount_paid, balance: i.balance, status: i.status })),
  ] : [];

  const rowError = (r) => {
    const u = toUnits(amounts[r.key]);
    if (u === null) return 'Enter a number with up to 2 decimals';
    if (u > D.money(r.balance)) return `Only ${money(r.balance)} is due`;
    return null;
  };
  const anyError = rows.some(rowError);
  const total = rows.reduce((sum, r) => sum + (toUnits(amounts[r.key]) || 0n), 0n);
  const mode = watch('payment_mode');

  const submit = handleSubmit(async (v) => {
    if (total <= 0n) return toast('Enter an amount against at least one invoice', 'bad');
    if (anyError) return toast('Fix the amounts marked in red', 'bad');
    const supplier = suppliers.find((s) => String(s.id) === String(supplierId));
    const ok = await confirm({ title: 'Record this payment?', confirmLabel: 'Record payment',
      message: `${money(D.fmtMoney(total))} to ${supplier?.name} by ${v.payment_mode}. Invoice balances and the supplier's outstanding will update at once.` });
    if (!ok) return;
    try {
      const allocations = rows.filter((r) => toUnits(amounts[r.key]) > 0n)
        .map((r) => (r.key === 'ob' ? { opening_balance: true, amount: amounts[r.key] } : { purchase_id: r.id, amount: amounts[r.key] }));
      const res = await api.post('/payments', { ...v, supplier_id: Number(supplierId), allocations, request_id: requestId });
      toast(res.duplicate ? 'This payment was already recorded' : `${res.payment_no} recorded`);
      navigate(`/payments/${res.id}`);
    } catch (e) {
      showServerError(e, form, toast); // a failed save stores nothing, so retrying with the same id is safe
    }
  });

  const due = rows.reduce((s, r) => s + D.money(r.balance), 0n);

  return (
    <form onSubmit={submit} noValidate>
      <PageHeader title="Pay supplier" subtitle="Pay a supplier against one or more invoices. Every rupee is applied to a specific invoice"
        actions={<Button type="submit" variant="primary" loading={isSubmitting} disabled={!payables || total <= 0n || anyError}>Record payment</Button>} />

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Card>
            <Field label="Supplier" required className="max-w-md">
              <SearchSelect options={supplierOptions(suppliers, { activeOnly: false })} value={supplierId} onChange={setSupplierId} placeholder="Search supplier" />
            </Field>
          </Card>

          {!supplierId && <Card><EmptyState icon={Landmark} title="Choose a supplier" text="Their unpaid and partly paid invoices appear here" /></Card>}
          {supplierId && !payables && <Spinner />}
          {payables && rows.length === 0 && <Card><EmptyState title="Nothing is due to this supplier" text="All invoices are fully paid" /></Card>}
          {rows.length > 0 && (
            <Card title="Invoices due" pad={false} actions={<span className="num text-[13px] text-ink-2">Total due {money(D.fmtMoney(due))}</span>}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead><tr className="border-b border-line text-left text-[13px] text-ink-2">
                    <th className="h-10 px-5 font-medium">Invoice</th><th className="px-3 text-right font-medium">Invoice amount</th>
                    <th className="px-3 text-right font-medium">Paid before</th><th className="px-3 text-right font-medium">Remaining</th>
                    <th className="w-48 px-3 font-medium">Pay now (₹)</th><th className="w-20 pr-5" />
                  </tr></thead>
                  <tbody>{rows.map((r) => {
                    const err = rowError(r);
                    const after = toUnits(amounts[r.key]) != null ? D.money(r.balance) - (toUnits(amounts[r.key]) || 0n) : null;
                    return (
                      <tr key={r.key} className="border-b border-line align-top last:border-0">
                        <td className="px-5 py-3">
                          <p className="font-medium">{r.label} {r.status && <StatusBadge value={r.status} />}</p>
                          <p className="text-[12px] text-ink-3">{r.no && <><DocNo>{r.no}</DocNo> · </>}{r.sub}</p>
                        </td>
                        <td className="num px-3 pt-4 text-right">{money(r.total)}</td>
                        <td className="num px-3 pt-4 text-right">{money(r.paid)}</td>
                        <td className="num px-3 pt-4 text-right font-medium">{money(r.balance)}</td>
                        <td className="px-3 py-2.5">
                          <Input inputMode="decimal" value={amounts[r.key] || ''} placeholder="0.00" aria-label={`Pay now for ${r.label}`}
                            onChange={(e) => setAmounts((a) => ({ ...a, [r.key]: e.target.value.trim() }))} className={cx('text-right', err && 'border-bad')} />
                          {err ? <p className="mt-1 text-[12px] text-bad">{err}</p>
                            : after != null && amounts[r.key] && <p className="mt-1 text-[12px] text-ink-3">Left after: {money(D.fmtMoney(after))}</p>}
                        </td>
                        <td className="pt-3 pr-5"><Button size="sm" variant="ghost" onClick={() => setAmounts((a) => ({ ...a, [r.key]: r.balance }))}>Full</Button></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            </Card>
          )}
        </div>

        <Card title="Payment details">
          <div className="space-y-4">
            <div className="rounded-lg bg-raised px-4 py-3">
              <p className="text-[13px] text-ink-2">This payment</p>
              <p className="num text-[24px] font-medium">{money(D.fmtMoney(total))}</p>
            </div>
            <Field label="Payment date" required error={errors.payment_date?.message}><Input type="date" max={today()} {...register('payment_date')} /></Field>
            <Field label="Payment mode" required error={errors.payment_mode?.message}>
              <Select {...register('payment_mode')}><option value="">Choose</option>{settings?.payment_modes.map((m) => <option key={m}>{m}</option>)}</Select>
            </Field>
            {settings?.payment_accounts.length > 0 && (
              <Field label="Paid from account"><Select {...register('account')}><option value="">Not set</option>{settings.payment_accounts.map((a) => <option key={a}>{a}</option>)}</Select></Field>
            )}
            {mode === 'Cheque' && <Field label="Cheque number" required error={errors.cheque_no?.message}><Input className="font-mono" {...register('cheque_no')} /></Field>}
            <Field label="Transaction reference" hint="UTR, UPI reference or voucher number"><Input className="font-mono" {...register('reference_no')} /></Field>
            <Field label="Notes"><Textarea {...register('notes')} /></Field>
          </div>
        </Card>
      </div>
    </form>
  );
}
