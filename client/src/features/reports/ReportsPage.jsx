import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { BookOpenText, ShieldOff } from 'lucide-react';
import { api } from '../../services/api';
import { useList } from '../../hooks/useList';
import { useSettings } from '../../hooks/useSettings';
import { DataTable } from '../../components/DataTable';
import { DateRange, MaterialFilter, SelectFilter, SupplierFilter } from '../../components/filters';
import { Card, EmptyState, PageHeader, Spinner, cx } from '../../components/ui';
import { date, monthStart, today } from '../../utils/format';
import { expenseTypeNames, useExpenseTypes } from '../expenses/ExpensesPage';

const GROUP_TITLE = { stock: 'Stock reports', purchase: 'Purchase reports', payment: 'Payment reports', expense: 'Expense reports' };

function ReportTable({ report, categories }) {
  const settings = useSettings();
  const [expenseTypes] = useExpenseTypes();
  const needsMaterial = report.key === 'stock-ledger';
  const [query, setQ] = useState(report.filters.includes('dates') ? { from: monthStart(), to: today() } : {});
  const list = useList(`/reports/${report.key}`, query, { skip: needsMaterial && !query.material_id });
  const setQuery = (patch) => { setQ((q) => ({ ...q, ...patch })); list.setQuery(patch); };
  const f = report.filters;
  const period = f.includes('dates') ? `${list.query.from ? date(list.query.from) : 'Start'} to ${list.query.to ? date(list.query.to) : 'today'}` : `As of ${date(today())}`;

  const filters = (<>
    {f.includes('dates') && <DateRange query={list.query} setQuery={setQuery} />}
    {f.includes('category') && <SelectFilter label="Category" all="All categories" value={list.query.category_id} onChange={(v) => setQuery({ category_id: v })} options={categories.map((c) => ({ value: c.id, label: c.name }))} />}
    {f.includes('material') && <MaterialFilter query={list.query} setQuery={setQuery} />}
    {f.includes('supplier') && <SupplierFilter query={list.query} setQuery={setQuery} />}
    {f.includes('expense_type') && <SelectFilter label="Spent on" value={list.query.expense_type} onChange={(v) => setQuery({ expense_type: v })} options={expenseTypeNames(expenseTypes, { all: true })} />}
    {f.includes('mode') && <SelectFilter label="Payment mode" value={list.query.payment_mode} onChange={(v) => setQuery({ payment_mode: v })} options={settings?.payment_modes || []} />}
    {f.includes('stock_status') && <SelectFilter label="Stock status" value={list.query.stock_status} onChange={(v) => setQuery({ stock_status: v })} options={['In stock', 'Low stock', 'Out of stock']} />}
  </>);

  if (needsMaterial && !list.query.material_id) {
    return (
      <div className="rounded-xl border border-line bg-card">
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">{filters}</div>
        <EmptyState icon={BookOpenText} title="Choose a material" text="The ledger shows every movement of one material with its running balance" />
      </div>
    );
  }
  return <DataTable list={list} columns={report.columns} title={report.title} subtitle={period} filters={filters} emptyText="No records for these filters" />;
}

export function ReportsPage() {
  const { group } = useParams();
  const [params, setParams] = useSearchParams();
  const [catalog, setCatalog] = useState(null);
  const [categories, setCategories] = useState([]);
  useEffect(() => {
    api.get('/reports').then(setCatalog);
    api.get('/categories').then(setCategories);
  }, []);

  if (!catalog) return <Spinner />;
  const reports = catalog.filter((r) => r.group === group);
  if (!reports.length) return <EmptyState icon={ShieldOff} title="You do not have access to these reports" />;
  const active = reports.find((r) => r.key === params.get('r')) || reports[0];

  return (
    <>
      <PageHeader title={GROUP_TITLE[group]} subtitle="Totals cover every row that matches the filters, not just the page you see" />
      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <Card pad={false} className="h-fit no-print">
          <nav className="flex gap-1 overflow-x-auto p-2 lg:flex-col">
            {reports.map((r) => (
              <button key={r.key} onClick={() => setParams({ r: r.key })}
                className={cx('h-9 shrink-0 rounded-lg px-3 text-left text-sm whitespace-nowrap transition-colors',
                  r.key === active.key ? 'bg-raised font-medium text-ink' : 'text-ink-2 hover:bg-raised/60 hover:text-ink')}>
                {r.title}
              </button>
            ))}
          </nav>
        </Card>
        <div className="min-w-0">
          <h2 className="mb-3 text-[17px] font-medium">{active.title}</h2>
          <ReportTable key={active.key} report={active} categories={categories} />
        </div>
      </div>
    </>
  );
}
