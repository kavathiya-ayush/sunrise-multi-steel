import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, Banknote, Layers, PackageMinus, PackagePlus, Wallet } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { Button, Card, EmptyState, PageHeader, Spinner, Stat, StatusBadge } from '../../components/ui';
import { money, qty, date, count, month, TXN_LABEL } from '../../utils/format';
import { YardPanel } from '../../components/Yard';

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const axis = { fontSize: 11, fill: '#687184', fontFamily: 'IBM Plex Mono' };

/** Fill missing months so the chart always shows the last 12. */
function last12(rows, keys, today) {
  const byMonth = Object.fromEntries(rows.map((r) => [r.month, r]));
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 12 + i, 1));
    const key = d.toISOString().slice(0, 7);
    return { month: key, ...Object.fromEntries(keys.map((k) => [k, Number(byMonth[key]?.[k] || 0)])) };
  });
}

function ChartTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-line bg-card px-3 py-2 text-[13px] shadow-[0_6px_20px_rgb(11_18_32/0.1)]">
      <p className="mb-1 font-medium">{month(label)}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: p.color }} />{p.name}<span className="num ml-auto pl-4">{money(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

const plural = (n, one, many) => `${count(n)} ${Number(n) === 1 ? one : many}`;

const Legend = ({ items }) => (
  <div className="flex gap-4 text-[13px] text-ink-2">
    {items.map(([label, color]) => <span key={label} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: color }} />{label}</span>)}
  </div>
);

function MiniList({ rows, empty, render }) {
  if (!rows?.length) return <p className="px-5 py-8 text-center text-sm text-ink-3">{empty}</p>;
  return <ul className="divide-y divide-line">{rows.map(render)}</ul>;
}

export function DashboardPage() {
  const { can } = useAuth();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [backupWarning, setBackupWarning] = useState(null);
  const [sizes, setSizes] = useState(null);
  useEffect(() => { api.get('/dashboard').then(setD).catch((e) => setError(e.message)); }, []);
  useEffect(() => { if (can('billets.view')) api.get('/billets/sizes').then(setSizes).catch(() => setSizes([])); }, [can]);
  useEffect(() => { if (can('settings.manage')) api.get('/backups').then((b) => setBackupWarning(b.warning)).catch(() => {}); }, [can]);

  if (error) return <EmptyState title="Could not load the dashboard" text={error} />;
  if (!d) return <Spinner />;

  const s = d.stock, p = d.payments, e = d.expenses;
  const stockChart = last12(d.stockChart, ['inward', 'outward'], d.today);
  const more = (to, label) => <Link to={to} className="text-[13px] text-accent-ink hover:underline">{label}</Link>;

  return (
    <div className="rise">
      <PageHeader title="Dashboard" subtitle={date(d.today)}
        actions={<>
          {can('purchases.create') && <Button to="/purchases/new" variant="primary" icon={PackagePlus}>Goods received</Button>}
          {can('billets.create') && sizes?.some((z) => z.is_active) && <Button to="/billets?new=made" icon={Layers}>Billets made</Button>}
          {can('stock.move') && <Button to="/stock/entries?new=out" icon={PackageMinus}>Stock out</Button>}
          {can('expenses.create') && <Button to="/expenses?new=1" icon={Banknote}>Add expense</Button>}
          {can('payments.create') && <Button to="/payments/new" icon={Wallet}>Pay supplier</Button>}
        </>} />

      {backupWarning && (
        <Link to="/settings/backups" className="mb-4 flex items-center gap-2 rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn hover:underline">
          <AlertTriangle size={16} className="shrink-0" /> Backup: {backupWarning}
        </Link>
      )}

      {sizes?.some((z) => z.is_active) && (
        <div className="mb-4"><YardPanel sizes={sizes} action={<Link to="/billets" className="text-[13px] text-heat-straw hover:underline">Billet stock by size</Link>} /></div>
      )}
      {sizes && !sizes.some((z) => z.is_active) && can('billets.create') && (
        <Link to="/billets" className="mb-4 flex items-center gap-3 rounded-xl bg-navy px-5 py-4 text-sm text-navy-text hover:text-white">
          <Layers size={18} className="shrink-0 text-heat-straw" /> Add your billet sizes to see the yard here: what was cast today, what went out, and what is in stock.
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Stat label="Stock value" value={money(s.stock_value)} note={`${count(s.active_materials)} ${Number(s.active_materials) === 1 ? 'material' : 'materials'} in use`} />
        <Stat label="Stock in today" value={money(s.today.inward_value)} note={plural(s.today.inward_count, 'entry', 'entries')} />
        <Stat label="Stock out today" value={money(s.today.outward_value)} note={plural(s.today.outward_count, 'entry', 'entries')} />
        <Link to="/stock/current?status=Low%20stock" className="rounded-xl transition-shadow hover:shadow-[0_0_0_2px_var(--color-line-strong)]">
          <Stat label="Low stock items" value={count(s.low_stock_count)} tone={s.low_stock_count ? 'bad' : 'good'} note="At or below minimum. Click to see" />
        </Link>
      </div>

      {(p || e) && (
        <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
          {p && <Stat label="Supplier dues" value={money(p.outstanding)} tone={Number(p.outstanding) > 0 ? 'bad' : 'good'} note="Still to pay suppliers" />}
          {p && <Stat label="Paid to suppliers" value={money(p.paid_this_month)} note="This month" />}
          {e && <Stat label="Expenses" value={money(e.this_month)} note="This month" />}
          {e && <Stat label="Labour paid" value={money(e.labour_this_month)} note="This month, salaries and advances" />}
        </div>
      )}

      <div className="mt-6 grid gap-4 xl:grid-cols-3">
        <Card title="Low stock" pad={false} actions={more('/stock/current?status=Low%20stock', 'All')}>
          <MiniList rows={d.lowStock} empty="Every material is above its minimum"
            render={(m) => (
              <li key={m.id} className="flex items-center gap-3 px-5 py-2.5">
                <AlertTriangle size={16} strokeWidth={1.6} className={m.status === 'Out of stock' ? 'text-bad' : 'text-warn'} />
                <span className="min-w-0 flex-1 text-sm"><span className="block truncate">{m.name}</span><span className="block truncate text-[12px] text-ink-3">{m.category}</span></span>
                <span className="num text-right text-[13px] text-ink-2">{qty(m.current_stock, m.base_unit)}<span className="block text-[12px] text-ink-3">min {qty(m.min_stock)}</span></span>
              </li>
            )} />
        </Card>
        <Card title="Latest stock entries" pad={false} actions={more('/stock/entries', 'All')}>
          <MiniList rows={d.recentStock} empty="No stock entries yet"
            render={(t) => (
              <li key={t.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <div className="min-w-0 flex-1"><p className="truncate">{t.material_name}</p><p className="truncate text-[12px] text-ink-3">{TXN_LABEL[t.txn_type]}, {date(t.txn_date)}</p></div>
                <span className="num text-[13px] text-ink-2">{qty(t.entry_qty, t.entry_unit)}</span>
              </li>
            )} />
        </Card>
        <Card title="Latest goods received" pad={false} actions={more('/purchases', 'All')}>
          <MiniList rows={d.recentPurchases} empty="Nothing received yet"
            render={(r) => (
              <li key={r.id}><Link to={`/purchases/${r.id}`} className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-raised/60">
                <div className="min-w-0 flex-1"><p className="truncate">{r.supplier_name}</p><p className="text-[12px] text-ink-3">{date(r.purchase_date)}</p></div>
                <div className="text-right"><p className="num">{money(r.grand_total)}</p><StatusBadge value={r.status} /></div>
              </Link></li>
            )} />
        </Card>
      </div>

      {(p || e) && (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {p && (
            <Card title="Suppliers to pay" pad={false} actions={more('/payments/outstanding', 'All suppliers')}>
              <MiniList rows={d.topOutstanding} empty="Nothing is due to any supplier"
                render={(r) => (
                  <li key={r.id}><Link to={`/suppliers/${r.id}`} className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-raised/60">
                    <div className="min-w-0 flex-1"><p className="truncate">{r.name}</p><p className="text-[12px] text-ink-3">Last paid {date(r.last_payment_date)}</p></div>
                    <span className="num font-medium text-bad">{money(r.outstanding)}</span>
                  </Link></li>
                )} />
            </Card>
          )}
          {e && (
            <Card title="Expenses this month" pad={false} actions={more('/reports/expense', 'Reports')}>
              <MiniList rows={e.by_type} empty="No expenses this month"
                render={(r) => (
                  <li key={r.expense_type} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                    <span className="min-w-0 flex-1 truncate">{r.expense_type}</span>
                    <span className="num">{money(r.amount)}</span>
                  </li>
                )} />
            </Card>
          )}
        </div>
      )}

      <Card className="mt-4" title="Stock in and out, last 12 months" actions={<Legend items={[['In', '#59656b'], ['Out', '#f39200']]} />}>
        <div className="h-64">
          <ResponsiveContainer>
            <BarChart data={stockChart} barGap={2} margin={{ left: 8, right: 8, top: 8 }}>
              <CartesianGrid vertical={false} stroke="rgb(21 26 35 / 0.07)" />
              <XAxis dataKey="month" tickFormatter={month} tick={axis} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={(v) => `₹${compact.format(v)}`} tick={axis} axisLine={false} tickLine={false} width={64} />
              <Tooltip content={<ChartTip />} cursor={{ fill: 'rgb(21 26 35 / 0.04)' }} />
              <Bar dataKey="inward" name="In" fill="#59656b" radius={[3, 3, 0, 0]} maxBarSize={18} />
              <Bar dataKey="outward" name="Out" fill="#f39200" radius={[3, 3, 0, 0]} maxBarSize={18} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}
