import { useNavigate } from 'react-router';
import { useList } from '../../hooks/useList';
import { useSettings } from '../../hooks/useSettings';
import { DataTable } from '../../components/DataTable';
import { DateRange, SelectFilter, SupplierFilter } from '../../components/filters';
import { PageHeader } from '../../components/ui';
import { date, money } from '../../utils/format';

export function PaymentHistoryPage() {
  const navigate = useNavigate();
  const settings = useSettings();
  const list = useList('/payments');
  const columns = [
    { key: 'payment_date', label: 'Date', type: 'date',
      render: (p) => <><span className="whitespace-nowrap">{date(p.payment_date)}</span><span className="block font-mono text-[11px] text-ink-3">{p.payment_no}</span></> },
    { key: 'supplier_name', label: 'Supplier', className: 'min-w-48' },
    { key: 'invoice_numbers', label: 'For bills', sortable: false, className: 'max-w-56 truncate' },
    { key: 'amount', label: 'Amount', type: 'money',
      render: (p) => <span className={p.status === 'CANCELLED' ? 'text-ink-3 line-through' : 'font-medium'}>{money(p.amount)}</span> },
    { key: 'payment_mode', label: 'Paid by', sortable: false,
      render: (p) => <>{p.payment_mode}{p.reference_no && <span className="block max-w-48 truncate text-[12px] text-ink-3">{p.reference_no}</span>}</> },
    { key: 'status', label: 'Status', type: 'status', sortable: false },
  ];
  return (
    <>
      <PageHeader title="Payment history" subtitle="Every supplier payment. Cancelled payments stay listed for audit and do not count in totals" />
      <DataTable list={list} columns={columns} title="Payment history" emptyText="No payments recorded yet" onRowClick={(p) => navigate(`/payments/${p.id}`)}
        filters={<>
          <DateRange query={list.query} setQuery={list.setQuery} />
          <SupplierFilter query={list.query} setQuery={list.setQuery} />
          <SelectFilter label="Payment mode" value={list.query.payment_mode} onChange={(v) => list.setQuery({ payment_mode: v })} options={settings?.payment_modes || []} />
          <SelectFilter label="Status" value={list.query.status} onChange={(v) => list.setQuery({ status: v })} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'CANCELLED', label: 'Cancelled' }]} />
        </>} />
    </>
  );
}
