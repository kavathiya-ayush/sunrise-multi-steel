import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../services/api';
import { useList } from '../../hooks/useList';
import { DataTable } from '../../components/DataTable';
import { MaterialFilter, SelectFilter } from '../../components/filters';
import { PageHeader, cx } from '../../components/ui';
import { count, money } from '../../utils/format';

/** One tile per category: items, stock value, and how many are low. Clicking filters the table to it. */
function CategoryTiles({ categories, active, onPick }) {
  const shown = categories.filter((c) => c.is_active && Number(c.material_count) > 0);
  if (!shown.length) return null;
  return (
    <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6 no-print">
      {shown.map((c) => {
        const on = String(active) === String(c.id);
        const low = Number(c.low_stock_count);
        return (
          <button key={c.id} type="button" onClick={() => onPick(on ? '' : c.id)} aria-pressed={on}
            className={cx('rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:border-ink-3',
              on ? 'border-accent ring-2 ring-accent/15' : 'border-line')}>
            <span className="block truncate text-[12px] font-medium text-ink-2" title={c.name}>{c.name}</span>
            <span className="num mt-1 block text-[15px] font-medium">{money(c.stock_value)}</span>
            <span className="mt-0.5 block text-[12px] text-ink-3">
              {count(c.material_count)} items{low > 0 && <> · <span className="text-warn">{low} low</span></>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function CurrentStockPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [categories, setCategories] = useState([]);
  useEffect(() => { api.get('/categories').then(setCategories); }, []);
  const list = useList('/stock/current', { status: params.get('status') || '', category_id: params.get('category') || '' });

  const columns = [
    { key: 'material_name', label: 'Material' },
    { key: 'category', label: 'Category' },
    { key: 'current_stock', label: 'In store', type: 'qty', unitKey: 'base_unit', className: 'font-medium' },
    { key: 'min_stock', label: 'Minimum', type: 'qty', unitKey: 'base_unit', sortable: false },
    { key: 'stock_value', label: 'Value', type: 'money' },
    { key: 'status', label: 'Status', type: 'status' },
  ];
  const pickCategory = (id) => list.setQuery({ category_id: id });

  return (
    <>
      <PageHeader title="Current stock" subtitle="Balance of every active material, from the stock ledger. Click a category to see only its items, or a row to see its ledger" />
      <CategoryTiles categories={categories} active={list.query.category_id} onPick={pickCategory} />
      <DataTable list={list} columns={columns} title="Current stock" emptyText="No active materials"
        onRowClick={(r) => navigate(`/stock/ledger?material=${r.id}`)}
        filters={<>
          <SelectFilter label="Category" all="All categories" value={list.query.category_id} onChange={pickCategory}
            options={categories.map((c) => ({ value: c.id, label: c.name }))} />
          <MaterialFilter query={list.query} setQuery={list.setQuery} />
          <SelectFilter label="Stock status" value={list.query.status} onChange={(v) => list.setQuery({ status: v })}
            options={['In stock', 'Low stock', 'Out of stock']} />
        </>} />
    </>
  );
}
