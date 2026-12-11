import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { LayoutDashboard, LogOut, Menu, X, KeyRound } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useSettings } from '../hooks/useSettings';
import { ROLE_LABEL } from '../utils/format';
import { cx } from '../components/ui';
import { ChangePasswordModal } from '../pages/ChangePasswordModal';
import { SECTIONS, activeTab } from './sections';

function NavItem({ to, label, icon: Icon, active }) {
  return (
    <NavLink to={to} aria-current={active ? 'page' : undefined}
      className={cx('flex h-10 items-center gap-3 rounded-lg px-3 text-[15px] transition-colors',
        active ? 'bg-navy-2 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.06)]' : 'text-navy-muted hover:bg-navy-2/60 hover:text-navy-text')}>
      <Icon size={18} strokeWidth={1.6} className={active ? 'text-[#f8b400]' : ''} />
      <span className="truncate">{label}</span>
    </NavLink>
  );
}

export function AppLayout() {
  const { user, can, logout } = useAuth();
  const settings = useSettings();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  useEffect(() => setOpen(false), [location.pathname]);

  const current = activeTab(location.pathname)?.section.key;
  const doLogout = () => { logout(); navigate('/login'); };

  const sidebar = (
    <div className="flex h-full flex-col bg-navy text-navy-text">
      <div className="flex items-center gap-3 px-5 pt-5 pb-3">
        <img src="/logo-mark.png" alt="" className="size-10 shrink-0" />
        <div className="min-w-0 leading-tight">
          <p className="text-[15px] font-semibold tracking-wide text-white">SUNRISE</p>
          <p className="text-[12px] text-navy-muted">Multi Steel Pvt. Ltd.</p>
        </div>
      </div>
      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 pt-4 pb-4">
        {can('dashboard.view') && <NavItem to="/" label="Dashboard" icon={LayoutDashboard} active={location.pathname === '/'} />}
        {SECTIONS.map((s) => {
          const first = s.tabs.find((t) => !t.perm || can(t.perm));
          return first && <NavItem key={s.key} to={first.to} label={s.label} icon={s.icon} active={current === s.key} />;
        })}
      </nav>
      <div className="border-t border-white/8 p-3">
        <div className="px-3 pb-2">
          <p className="truncate text-sm">{user.name}</p>
          <p className="text-[12px] text-navy-muted">{ROLE_LABEL[user.role]}</p>
        </div>
        <button onClick={() => setPwOpen(true)} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-sm text-navy-muted hover:bg-navy-2/60 hover:text-navy-text">
          <KeyRound size={17} strokeWidth={1.6} />Change password
        </button>
        <button onClick={doLogout} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-sm text-navy-muted hover:bg-navy-2/60 hover:text-navy-text">
          <LogOut size={17} strokeWidth={1.6} />Logout
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block no-print">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden no-print">
          <div className="absolute inset-0 bg-[#0b1220]/50" onClick={() => setOpen(false)} />
          <aside className="rise absolute inset-y-0 left-0 w-72">{sidebar}</aside>
          <button onClick={() => setOpen(false)} className="absolute top-4 left-[300px] rounded-md bg-card p-2" aria-label="Close menu"><X size={18} /></button>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-card px-4 lg:hidden no-print">
        <button onClick={() => setOpen(true)} className="rounded-md p-2 hover:bg-raised" aria-label="Open menu"><Menu size={20} /></button>
        <img src="/logo-mark.png" alt="" className="size-7" /><span className="font-medium">{settings?.company_name || 'Sunrise Multi Steel'}</span>
      </header>
      <main className="mx-auto max-w-[1480px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>
      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  );
}
