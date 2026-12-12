import { useNavigate } from 'react-router';
import { Plus, Paperclip } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useList } from '../../hooks/useList';
import { DataTable } from '../../components/DataTable';
import { DateRange, SelectFilter, SupplierFilter } from '../../components/filters';
import { Button, PageHeader } from '../../components/ui';
import { date } from '../../utils/format';

export function PurchasesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const list = useList('/purchases');
  const dues = can('payments.view');
  const columns = [
    { key: 'purchase_date', label: 'Date', type: 'date',
      render: (p) => <><span className="whitespace-nowrap">{date(p.purchase_date)}</span><span className="block font-mono text-[11px] text-ink-3">{p.purchase_no}</span></> },
    { key: 'supplier_name', label: 'Supplier' },
    { key: 'supplier_invoice_no', label: 'Bill no', sortable: false,
      render: (p) => <span className="inline-flex items-center gap-1.5">{p.supplier_invoice_no}{p.file_count > 0 && <Paperclip size={14} className="text-ink-3" aria-label={`${p.file_count} bill file(s) attached`} />}</span> },
    { key: 'grand_total', label: 'Bill total', type: 'money' },
    // What was paid and what is owed is for the people who pay suppliers.
    ...(dues ? [
      { key: 'amount_paid', label: 'Paid', type: 'money', sortable: false },
      { key: 'balance', label: 'Still to pay', type: 'money' },
    ] : []),
    { key: 'status', label: dues ? 'Payment status' : 'Status', type: 'status', sortable: false },
  ];
  return (
    <>
      <PageHeader title="Purchase bills" subtitle={dues ? 'Supplier bills. Each one added its stock once and became payable. Click one to see or print it' : 'Supplier bills. Each one added its stock once. Click one to see or print it'}
        actions={can('purchases.create') && <Button variant="primary" icon={Plus} to="/purchases/new">Goods received</Button>} />
      <DataTable list={list} columns={columns} title="Purchase bills" emptyText="No purchases posted yet" onRowClick={(p) => navigate(`/purchases/${p.id}`)}
        filters={<>
          <DateRange query={list.query} setQuery={list.setQuery} />
          <SupplierFilter query={list.query} setQuery={list.setQuery} />
          <SelectFilter label={dues ? 'Payment status' : 'Status'} value={list.query.status} onChange={(v) => list.setQuery({ status: v })}
            options={dues ? [{ value: 'UNPAID', label: 'Unpaid' }, { value: 'PARTIAL', label: 'Partially paid' }, { value: 'PAID', label: 'Paid' }, { value: 'CANCELLED', label: 'Cancelled' }]
              : [{ value: 'CANCELLED', label: 'Cancelled' }]} />
        </>} />
    </>
  );
}
