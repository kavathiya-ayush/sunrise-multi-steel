import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Printer, Undo2 } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useFeedback } from '../../components/feedback';
import { DocumentSheet, rupeesInWords } from '../../components/DocumentSheet';
import { Button, DocNo, EmptyState, Spinner, StatusBadge } from '../../components/ui';
import { money, date, dateTime } from '../../utils/format';

export function PaymentReceiptPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const { toast, confirm } = useFeedback();
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get(`/payments/${id}`).then(setP).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  if (error) return <EmptyState title="Could not open this payment" text={error} />;
  if (!p) return <Spinner />;

  const cancel = async () => {
    const reason = await confirm({
      title: `Cancel ${p.payment_no}?`, danger: true, askReason: true, confirmLabel: 'Cancel payment',
      message: `${money(p.amount)} goes back onto the invoices it paid. The payment stays on record as cancelled.`,
    });
    if (!reason) return;
    try { await api.post(`/payments/${p.id}/cancel`, { reason }); toast(`${p.payment_no} cancelled`); load(); } catch (e) { toast(e.message, 'bad'); }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <Button variant="ghost" icon={ArrowLeft} to="/payments">Payment history</Button>
        <div className="flex gap-2">
          {can('payments.cancel') && p.status === 'ACTIVE' && <Button icon={Undo2} onClick={cancel}>Cancel payment</Button>}
          <Button variant="primary" icon={Printer} onClick={() => window.print()}>Print receipt</Button>
        </div>
      </div>
      <DocumentSheet title="Payment receipt" number={p.payment_no} stamp={p.status === 'CANCELLED' ? <StatusBadge value="CANCELLED" /> : null}>
        <div className="grid gap-6 py-6 sm:grid-cols-2">
          <div>
            <p className="text-[13px] text-ink-2">Paid to</p>
            <p className="font-medium">{p.supplier_name} <span className="font-mono text-[13px] text-ink-3">{p.supplier_code}</span></p>
            {p.supplier_address && <p className="text-sm whitespace-pre-line text-ink-2">{p.supplier_address}</p>}
            {p.supplier_gst && <p className="font-mono text-[13px] text-ink-2">GSTIN {p.supplier_gst}</p>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm sm:justify-self-end">
            <dt className="text-ink-2">Payment date</dt><dd>{date(p.payment_date)}</dd>
            <dt className="text-ink-2">Mode</dt><dd>{p.payment_mode}</dd>
            {p.account && <><dt className="text-ink-2">From account</dt><dd>{p.account}</dd></>}
            {p.cheque_no && <><dt className="text-ink-2">Cheque no</dt><dd className="font-mono">{p.cheque_no}</dd></>}
            {p.reference_no && <><dt className="text-ink-2">Reference</dt><dd className="font-mono">{p.reference_no}</dd></>}
          </dl>
        </div>

        <div className="rounded-lg bg-raised px-5 py-4">
          <p className="text-[13px] text-ink-2">Amount paid</p>
          <p className="num text-[28px] font-medium">{money(p.amount)}</p>
          <p className="text-sm text-ink-2">{rupeesInWords(p.amount)}</p>
        </div>

        <p className="mt-6 mb-2 text-[13px] text-ink-2">Applied to</p>
        <table className="w-full text-sm">
          <thead><tr className="border-y border-line text-left text-[13px] text-ink-2">
            <th className="h-10 pr-3 font-medium">Invoice</th><th className="px-3 font-medium">Purchase no</th><th className="px-3 font-medium">Invoice date</th>
            <th className="px-3 text-right font-medium">Invoice amount</th><th className="pl-3 text-right font-medium">Applied</th>
          </tr></thead>
          <tbody>{p.allocations.map((a) => (
            <tr key={a.id} className="border-b border-line">
              <td className="h-11 pr-3">{a.applied_to}</td>
              <td className="px-3">{a.purchase_id ? <Link to={`/purchases/${a.purchase_id}`} className="hover:underline"><DocNo>{a.purchase_no}</DocNo></Link> : '—'}</td>
              <td className="px-3">{date(a.purchase_date)}</td>
              <td className="num px-3 text-right">{a.grand_total ? money(a.grand_total) : '—'}</td>
              <td className="num pl-3 text-right font-medium">{money(a.amount)}</td>
            </tr>))}
          </tbody>
        </table>

        {p.notes && <p className="mt-4 text-sm"><span className="text-ink-2">Notes: </span>{p.notes}</p>}
        {p.status === 'CANCELLED' && <p className="mt-4 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">Cancelled by {p.cancelled_by_name} on {dateTime(p.cancelled_at)}: {p.cancel_reason}</p>}

        <div className="mt-16 grid grid-cols-2 gap-10 text-[13px] text-ink-2">
          <div className="border-t border-line-strong pt-2">Recorded by {p.recorded_by}, {dateTime(p.created_at)}</div>
          <div className="border-t border-line-strong pt-2 text-right">Receiver's signature</div>
        </div>
      </DocumentSheet>
    </>
  );
}
