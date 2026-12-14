import { NavLink, Outlet, useLocation } from 'react-router';
import { Warehouse, ReceiptText, Wallet, Banknote, HandCoins, BarChart3, Settings, Layers } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { cx } from '../components/ui';

/**
 * The menu has one entry per section; the pages of a section are tabs at the top of the page.
 * Keep this list short: it is what a worker sees first.
 */
export const SECTIONS = [
  { key: 'stock', label: 'Stock', icon: Warehouse, tabs: [
    { to: '/stock/current', label: 'Current stock', perm: 'stock.view' },
    { to: '/stock/entries', label: 'Stock in and out', perm: 'stock.view' },
    { to: '/stock/adjustments', label: 'Adjustments', perm: 'stock.view' },
    { to: '/stock/ledger', label: 'Stock ledger', perm: 'stock.view' },
    { to: '/materials', label: 'Materials', perm: 'stock.view' },
  ] },
  { key: 'billets', label: 'Billets', icon: Layers, tabs: [
    { to: '/billets', label: 'Billet stock', perm: 'billets.view' },
    { to: '/billets/entries', label: 'Made and out', perm: 'billets.view' },
  ] },
  { key: 'purchases', label: 'Purchases', icon: ReceiptText, tabs: [
    { to: '/purchases', label: 'Purchase bills', perm: 'purchases.view' },
    { to: '/suppliers', label: 'Suppliers', perm: 'suppliers.view' },
  ] },
  { key: 'payments', label: 'Payments', icon: Wallet, tabs: [
    { to: '/payments/outstanding', label: 'Supplier dues', perm: 'payments.view' },
    { to: '/payments/new', label: 'Pay supplier', perm: 'payments.create' },
    { to: '/payments', label: 'Payment history', perm: 'payments.view' },
  ] },
  { key: 'expenses', label: 'Expenses', icon: Banknote, tabs: [
    { to: '/expenses', label: 'Expenses', perm: 'expenses.view' },
  ] },
  { key: 'labour', label: 'Labour salary', icon: HandCoins, tabs: [
    { to: '/labour', label: 'Salary and advances', perm: 'labour.view' },
    { to: '/labour/people', label: 'Labourers', perm: 'labour.view' },
  ] },
  { key: 'reports', label: 'Reports', icon: BarChart3, tabs: [
    { to: '/reports/stock', label: 'Stock reports', perm: 'reports.stock' },
    { to: '/reports/purchase', label: 'Purchase reports', perm: 'reports.purchase' },
    { to: '/reports/payment', label: 'Payment reports', perm: 'reports.payment' },
    { to: '/reports/expense', label: 'Expense reports', perm: 'reports.expense' },
  ] },
  { key: 'settings', label: 'Settings', icon: Settings, tabs: [
    { to: '/settings', label: 'Company settings' },
    { to: '/users', label: 'Users', perm: 'users.manage' },
    { to: '/settings/phones', label: 'Phones', perm: 'phones.setup' },
    { to: '/settings/backups', label: 'Backups', perm: 'settings.manage' },
    { to: '/settings/tally', label: 'Tally', perm: 'tally.manage' },
  ] },
];

const under = (path, to) => path === to || path.startsWith(`${to}/`);

/** The tab a path belongs to: the longest matching tab path wins, so /payments/new is not "Payment history". */
export function activeTab(path) {
  let best = null;
  for (const s of SECTIONS) for (const t of s.tabs) if (under(path, t.to) && (!best || t.to.length > best.tab.to.length)) best = { section: s, tab: t };
  return best;
}

export function useVisibleTabs(section) {
  const { can } = useAuth();
  return section.tabs.filter((t) => !t.perm || can(t.perm));
}

/** Layout route for a section: its tabs, then the page. */
export function Section({ id }) {
  const section = SECTIONS.find((s) => s.key === id);
  const tabs = useVisibleTabs(section);
  const current = activeTab(useLocation().pathname)?.tab;
  return (
    <>
      {tabs.length > 1 && (
        <nav className="-mt-1 mb-6 flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-line)] [scrollbar-width:none] no-print" aria-label={section.label}>
          {tabs.map((t) => {
            const on = current?.to === t.to;
            return (
              <NavLink key={t.to} to={t.to} end aria-current={on ? 'page' : undefined}
                className={cx('shrink-0 border-b-2 px-3.5 py-2.5 pointer-coarse:py-3.5 text-sm whitespace-nowrap transition-colors',
                  on ? 'border-accent font-[600] text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>
                {t.label}
              </NavLink>
            );
          })}
        </nav>
      )}
      <Outlet />
    </>
  );
}
