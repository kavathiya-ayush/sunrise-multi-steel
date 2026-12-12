import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Pencil, Trash2, Wallet, ReceiptText } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { Badge, Button, Card, DocNo, EmptyState, PageHeader, Spinner, Stat, StatusBadge } from '../../components/ui';
import { SupplierForm } from './SuppliersPage';
import { money, date } from '../../utils/format';

const Row = ({ label, children }) => (
  <div className="flex justify-between gap-4 py-2 text-sm"><dt className="text-ink-2">{label}</dt><dd className="text-right">{children || '—'}</dd></div>
);

export function SupplierDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const dues = can('payments.view');
  const navigate = useNavigate();
  const { confirm, toast } = useFeedback();
  const { reloadSuppliers } = useOptions();
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const load = useCallback(() => api.get(`/suppliers/${id}`).then(setS).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  if (error) return <EmptyState title="Could not open this supplier" text={error} />;
  if (!s) return <Spinner />;

  const remove = async () => {
    if (!(await confirm({ title: `Delete ${s.name}?`, danger: true, confirmLabel: 'Delete', message: 'Only suppliers without purchases or payments can be deleted. This cannot be undone.' }))) return;
    try { await api.delete(`/suppliers/${s.id}`); toast('Supplier deleted'); reloadSuppliers(); navigate('/suppliers'); } catch (e) { toast(e.message, 'bad'); }
  };

  return (
    <div className="rise">
      <PageHeader title={s.name} subtitle={<><DocNo>{s.code}</DocNo>{!s.is_active && <> <Badge>Inactive</Badge></>}</>}
        actions={<>
          {can('suppliers.manage') && <Button icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>}
          {can('suppliers.manage') && <Button icon={Trash2} onClick={remove}>Delete</Button>}
          {can('purchases.create') && s.is_active && <Button icon={ReceiptText} to={`/purchases/new?supplier=${s.id}`}>Goods received</Button>}
          {can('payments.create') && Number(s.outstanding) > 0 && <Button variant="primary" icon={Wallet} to={`/payments/new?supplier=${s.id}`}>Pay supplier</Button>}
        </>} />

      {can('payments.view') && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Opening balance" value={money(s.opening_balance)} note={s.opening_date ? `As of ${date(s.opening_date)}` : 'None'} />
          <Stat label="Total purchases" value={money(s.total_purchases)} note={`${s.purchases.filter((p) => p.status !== 'CANCELLED').length} invoices`} />
          <Stat label="Total paid" value={money(s.total_paid)} note={s.last_payment_date ? `Last on ${date(s.last_payment_date)}` : 'No payments yet'} />
          <Stat label="Outstanding" value={money(s.outstanding)} tone={Number(s.outstanding) > 0 ? 'bad' : 'good'} note="Opening + purchases − paid" />
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[1fr_2fr]">
        <Card title="Details">
          <dl className="divide-y divide-line">
            <Row label="Contact person">{s.contact_person}</Row>
            <Row label="Phone">{s.phone}</Row>
            <Row label="Email">{s.email}</Row>
            <Row label="GST number">{s.gst_number && <span className="font-mono">{s.gst_number}</span>}</Row>
            <Row label="Payment terms">{s.payment_terms}</Row>
            <Row label="Address">{s.address}</Row>
            <Row label="Notes">{s.notes}</Row>
          </dl>
        </Card>
        <div className="space-y-4">
          <Card title="Purchase invoices" pad={false}>
            {s.purchases.length === 0 ? <p className="px-5 py-8 text-center text-sm text-ink-3">No purchases from this supplier yet</p> : (
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="border-b border-line text-left text-[13px] text-ink-2">
                  <th className="h-10 px-5 font-medium">Purchase no</th><th className="px-3 font-medium">Date</th><th className="px-3 font-medium">Invoice no</th>
                  <th className="px-3 text-right font-medium">Amount</th>
                  {dues && <><th className="px-3 text-right font-medium">Paid</th><th className="px-3 text-right font-medium">Balance</th></>}
                  <th className="px-5 font-medium">Status</th>
                </tr></thead>
                <tbody>{s.purchases.map((p) => (
                  <tr key={p.id} className="border-b border-line last:border-0 hover:bg-raised/60">
                    <td className="h-11 px-5"><Link to={`/purchases/${p.id}`} className="hover:underline"><DocNo>{p.purchase_no}</DocNo></Link></td>
                    <td className="px-3 whitespace-nowrap">{date(p.purchase_date)}</td><td className="px-3">{p.supplier_invoice_no}</td>
                    <td className="num px-3 text-right">{money(p.grand_total)}</td>
                    {dues && <><td className="num px-3 text-right">{money(p.amount_paid)}</td>
                      <td className="num px-3 text-right font-medium">{p.status === 'CANCELLED' ? '—' : money(p.balance)}</td></>}
                    <td className="px-5"><StatusBadge value={p.status} /></td>
                  </tr>))}
                </tbody>
              </table></div>
            )}
          </Card>
          {can('payments.view') && (
            <Card title="Payments and where they were applied" pad={false}>
              {s.payments.length === 0 ? <p className="px-5 py-8 text-center text-sm text-ink-3">No payments to this supplier yet</p> : (
                <div className="overflow-x-auto"><table className="w-full text-sm">
                  <thead><tr className="border-b border-line text-left text-[13px] text-ink-2">
                    <th className="h-10 px-5 font-medium">Payment no</th><th className="px-3 font-medium">Date</th><th className="px-3 font-medium">Mode</th>
                    <th className="px-3 font-medium">Applied to</th><th className="px-3 text-right font-medium">Amount</th><th className="px-5 font-medium">Status</th>
                  </tr></thead>
                  <tbody>{s.payments.map((p) => (
                    <tr key={p.id} className="border-b border-line last:border-0 hover:bg-raised/60">
                      <td className="h-11 px-5"><Link to={`/payments/${p.id}`} className="hover:underline"><DocNo>{p.payment_no}</DocNo></Link></td>
                      <td className="px-3 whitespace-nowrap">{date(p.payment_date)}</td><td className="px-3">{p.payment_mode}</td>
                      <td className="px-3 font-mono text-[13px]">{p.applied_to}</td>
                      <td className={`num px-3 text-right ${p.status === 'CANCELLED' ? 'text-ink-3 line-through' : ''}`}>{money(p.amount)}</td>
                      <td className="px-5"><StatusBadge value={p.status} /></td>
                    </tr>))}
                  </tbody>
                </table></div>
              )}
            </Card>
          )}
        </div>
      </div>
      {editing && <SupplierForm supplier={s} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); reloadSuppliers(); }} />}
    </div>
  );
}
