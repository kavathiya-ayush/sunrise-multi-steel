import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Printer, Undo2, Wallet } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { DocumentSheet } from '../../components/DocumentSheet';
import { SavedBillFiles } from '../../components/BillFiles';
import { Button, DocNo, EmptyState, Spinner, StatusBadge } from '../../components/ui';
import { money, qty, date, dateTime, plain } from '../../utils/format';

export function PurchaseDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const { toast, confirm } = useFeedback();
  const { reloadMaterials } = useOptions();
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get(`/purchases/${id}`).then(setP).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  if (error) return <EmptyState title="Could not open this purchase" text={error} />;
  if (!p) return <Spinner />;

  const cancel = async () => {
    const reason = await confirm({
      title: `Cancel ${p.purchase_no}?`, danger: true, askReason: true, confirmLabel: 'Cancel purchase',
      message: 'Its stock is taken back out with reversal entries and it stops being payable. It needs no payments applied and enough stock still in the store.',
    });
    if (!reason) return;
    try { await api.post(`/purchases/${p.id}/cancel`, { reason }); toast(`${p.purchase_no} cancelled`); reloadMaterials(); load(); }
    catch (e) { toast(e.message, 'bad'); }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <Button variant="ghost" icon={ArrowLeft} to="/purchases">Purchase bills</Button>
        <div className="flex flex-wrap gap-2">
          {can('purchases.cancel') && p.status !== 'CANCELLED' && <Button icon={Undo2} onClick={cancel}>Cancel purchase</Button>}
          <Button icon={Printer} onClick={() => window.print()}>Print</Button>
          {can('payments.create') && ['UNPAID', 'PARTIAL'].includes(p.status) && <Button variant="primary" icon={Wallet} to={`/payments/new?supplier=${p.supplier_id}&invoice=${p.id}`}>Pay supplier</Button>}
        </div>
      </div>

      <DocumentSheet title="Purchase invoice record" number={p.purchase_no} stamp={<StatusBadge value={p.status} />}>
        <div className="grid gap-6 py-6 sm:grid-cols-2">
          <div>
            <p className="text-[13px] text-ink-2">Supplier</p>
            <p className="font-medium">{p.supplier_name} <span className="font-mono text-[13px] text-ink-3">{p.supplier_code}</span></p>
            {p.supplier_address && <p className="text-sm whitespace-pre-line text-ink-2">{p.supplier_address}</p>}
            {p.supplier_gst && <p className="font-mono text-[13px] text-ink-2">GSTIN {p.supplier_gst}</p>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm sm:justify-self-end">
            <dt className="text-ink-2">Supplier invoice no</dt><dd className="font-mono">{p.supplier_invoice_no}</dd>
            <dt className="text-ink-2">Purchase date</dt><dd>{date(p.purchase_date)}</dd>
            <dt className="text-ink-2">Posted by</dt><dd>{p.created_by_name}, {dateTime(p.created_at)}</dd>
          </dl>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-y border-line text-left text-[13px] text-ink-2">
              <th className="h-10 pr-3 font-medium">#</th><th className="px-3 font-medium">Material</th><th className="px-3 text-right font-medium">Quantity</th>
              <th className="px-3 text-right font-medium">Rate</th><th className="px-3 text-right font-medium">Amount</th><th className="px-3 text-right font-medium">Discount</th>
              <th className="px-3 text-right font-medium">GST</th><th className="pl-3 text-right font-medium">Total</th>
            </tr></thead>
            <tbody>{p.items.map((it, i) => (
              <tr key={it.id} className="border-b border-line">
                <td className="num h-11 pr-3 text-ink-3">{i + 1}</td>
                <td className="px-3">{it.material_name} <span className="font-mono text-[12px] text-ink-3">{it.material_code}</span></td>
                <td className="num px-3 text-right">{qty(it.quantity, it.unit)}</td>
                <td className="num px-3 text-right">{plain(it.rate)}</td>
                <td className="num px-3 text-right">{plain(it.amount)}</td>
                <td className="num px-3 text-right">{Number(it.discount_amount) ? `${plain(it.discount_amount)} (${Number(it.discount_percent)}%)` : '—'}</td>
                <td className="num px-3 text-right">{Number(it.gst_amount) ? `${plain(it.gst_amount)} (${Number(it.gst_percent)}%)` : '—'}</td>
                <td className="num pl-3 text-right font-medium">{plain(it.line_total)}</td>
              </tr>))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 grid gap-6 sm:grid-cols-[1fr_320px]">
          <div className="text-sm">
            {p.notes && <><p className="text-[13px] text-ink-2">Notes</p><p className="whitespace-pre-line">{p.notes}</p></>}
            {p.status === 'CANCELLED' && (
              <p className="mt-3 rounded-lg bg-bad-soft px-3 py-2 text-bad">Cancelled by {p.cancelled_by_name} on {dateTime(p.cancelled_at)}: {p.cancel_reason}</p>
            )}
          </div>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-ink-2">Amount</dt><dd className="num">{money(p.subtotal)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-2">Discount</dt><dd className="num">−{money(p.discount_amount)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-2">GST</dt><dd className="num">{money(p.gst_amount)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-2">Other charges</dt><dd className="num">{money(p.other_charges)}</dd></div>
            <div className="flex justify-between border-t border-line-strong pt-2 text-base font-medium"><dt>Grand total</dt><dd className="num">{money(p.grand_total)}</dd></div>
            {can('payments.view') && <>
              <div className="flex justify-between"><dt className="text-ink-2">Paid</dt><dd className="num text-good">{money(p.amount_paid)}</dd></div>
              <div className="flex justify-between font-medium"><dt>Outstanding</dt><dd className="num text-bad">{p.status === 'CANCELLED' ? '—' : money(p.balance)}</dd></div>
            </>}
          </dl>
        </div>

        {can('payments.view') && p.payments.length > 0 && (
          <div className="mt-8">
            <p className="mb-2 text-[13px] text-ink-2">Payments applied to this invoice</p>
            <table className="w-full text-sm">
              <tbody>{p.payments.map((pay) => (
                <tr key={pay.payment_id} className={`border-b border-line ${pay.status === 'CANCELLED' ? 'text-ink-3' : ''}`}>
                  <td className="h-10 pr-3"><Link to={`/payments/${pay.payment_id}`} className="hover:underline"><DocNo>{pay.payment_no}</DocNo></Link></td>
                  <td className="px-3">{date(pay.payment_date)}</td><td className="px-3">{pay.payment_mode}</td><td className="px-3">{pay.reference_no || ''}</td>
                  <td className={`num pl-3 text-right ${pay.status === 'CANCELLED' ? 'line-through' : ''}`}>{money(pay.amount)}</td>
                  <td className="pl-3 text-right">{pay.status === 'CANCELLED' && <StatusBadge value="CANCELLED" />}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
      </DocumentSheet>

      <section className="mx-auto mt-4 max-w-4xl rounded-xl border border-line bg-card p-6 no-print">
        <h2 className="mb-4 font-medium">Bill photo or PDF</h2>
        <SavedBillFiles purchaseId={p.id} canAdd={can('purchases.create')} canRemove={can('purchases.files.delete')} />
      </section>
    </>
  );
}
