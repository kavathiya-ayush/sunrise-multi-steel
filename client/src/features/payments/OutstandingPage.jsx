import { useNavigate } from 'react-router';
import { useList } from '../../hooks/useList';
import { DataTable } from '../../components/DataTable';
import { SelectFilter } from '../../components/filters';
import { PageHeader } from '../../components/ui';
import { money } from '../../utils/format';

export function OutstandingPage() {
  const navigate = useNavigate();
  const list = useList('/suppliers/outstanding', { only_due: '1' });
  const columns = [
    { key: 'name', label: 'Supplier', render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'total_purchases', label: 'Bills', type: 'money' },
    { key: 'opening_balance', label: 'Opening due', type: 'money', sortable: false },
    { key: 'total_paid', label: 'Paid', type: 'money' },
    { key: 'outstanding', label: 'Still to pay', type: 'money',
      render: (r) => <span className={Number(r.outstanding) > 0 ? 'font-medium text-bad' : 'text-good'}>{money(r.outstanding)}</span> },
    { key: 'last_payment_date', label: 'Last payment', type: 'date' },
    { key: 'payment_status', label: 'Status', type: 'status', sortable: false },
  ];
  return (
    <>
      <PageHeader title="Supplier dues" subtitle="Outstanding = opening payable + purchases − payments applied. Click a supplier for invoices and payments" />
      <DataTable list={list} columns={columns} title="Supplier dues" emptyText="Nothing is due to any supplier" onRowClick={(r) => navigate(`/suppliers/${r.id}`)}
        filters={<SelectFilter label="Show" all="All suppliers" value={list.query.only_due} onChange={(v) => list.setQuery({ only_due: v })}
          options={[{ value: '1', label: 'Only with dues' }]} />} />
    </>
  );
}
