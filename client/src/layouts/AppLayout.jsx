import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { LayoutDashboard, LogOut, Menu, X, KeyRound, Ellipsis, ArrowLeftRight, Loader2, Building2 } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useSettings } from '../hooks/useSettings';
import { ROLE_LABEL } from '../utils/format';
import { cx } from '../components/ui';
import { useFeedback } from '../components/feedback';
import { api } from '../services/api';
import { ChangePasswordModal } from '../pages/ChangePasswordModal';
import { SECTIONS, activeTab } from './sections';

/** The owner's one-click move to the other unit's app, already logged in (one-time pass, 60 seconds). */
function SwitchUnit({ other }) {
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const { url } = await api.post('/link/pass'); window.location.assign(url); }
    catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };
  return (
    <button onClick={go} disabled={busy} className="flex h-10 w-full items-center gap-3 rounded-lg border border-white/12 px-3 text-left text-sm text-navy-text hover:border-white/25 hover:text-white disabled:opacity-60">
      {busy ? <Loader2 size={17} className="animate-spin" /> : <ArrowLeftRight size={17} strokeWidth={1.6} className="text-heat-straw" />}
      <span className="min-w-0 flex-1 truncate">Open {other.name}, {other.label.toLowerCase()}</span>
    </button>
  );
}

function NavItem({ to, label, icon: Icon, active }) {
  return (
    <NavLink to={to} aria-current={active ? 'page' : undefined}
      className={cx('relative flex h-10 items-center gap-3 rounded-lg px-3 text-[15px] transition-colors',
        active ? 'bg-navy-2 font-[560] text-white' : 'text-navy-muted hover:bg-navy-2/60 hover:text-navy-text')}>
      {/* the heat strip: the open section glows like a bar leaving the caster */}
      {active && <span aria-hidden className="heat-strip absolute inset-y-1.5 -left-3 w-[3px] rounded-r-sm" />}
      <Icon size={18} strokeWidth={1.6} className={active ? 'text-heat-straw' : ''} />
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
  // Phones: the places a worker goes most sit under the thumb; everything else is under More.
  const firstTab = (key) => { const s = SECTIONS.find((x) => x.key === key); const t = s?.tabs.find((x) => !x.perm || can(x.perm)); return t && { ...s, to: t.to }; };
  const thumb = [
    can('dashboard.view') && { key: 'home', label: 'Home', icon: LayoutDashboard, to: '/' },
    firstTab('billets'), firstTab('stock'), firstTab('purchases'),
  ].filter(Boolean);
  const doLogout = () => { logout(); navigate('/login'); };

  const sidebar = (
    <div className="flex h-full flex-col bg-navy text-navy-text">
      <div className="flex items-center gap-3 px-5 pt-5 pb-3">
        <img src="/logo-mark.png" alt="" className="size-10 shrink-0" />
        <div className="min-w-0 leading-tight">
          <p className="display text-[20px] leading-none text-white">Sunrise</p>
          <p className="mt-1 text-[12px] text-navy-muted">Multi Steel Pvt. Ltd.</p>
        </div>
      </div>
      {user.other && <div className="px-3 pt-2"><SwitchUnit other={user.other} /></div>}
      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 pt-4 pb-4">
        {can('dashboard.view') && <NavItem to="/" label="Dashboard" icon={LayoutDashboard} active={location.pathname === '/'} />}
        {user.other && <NavItem to="/units" label="Both units" icon={Building2} active={location.pathname === '/units'} />}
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
          <button onClick={() => setOpen(false)} className="absolute top-4 left-[300px] flex size-12 items-center justify-center rounded-md bg-card" aria-label="Close menu"><X size={18} /></button>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-card px-4 lg:hidden no-print">
        <button onClick={() => setOpen(true)} className="flex size-12 items-center justify-center rounded-md hover:bg-raised" aria-label="Open menu"><Menu size={20} /></button>
        <img src="/logo-mark.png" alt="" className="size-7" /><span className="font-medium">{settings?.company_name || 'Sunrise Multi Steel'}</span>
      </header>
      <main className="mx-auto max-w-[1480px] px-4 pt-6 pb-24 sm:px-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 grid border-t border-white/10 bg-navy pb-[env(safe-area-inset-bottom)] text-navy-muted lg:hidden no-print"
        style={{ gridTemplateColumns: `repeat(${thumb.length + 1}, minmax(0, 1fr))` }}>
        {thumb.map((t) => {
          const on = t.key === 'home' ? location.pathname === '/' : current === t.key;
          return (
            <NavLink key={t.key} to={t.to} aria-current={on ? 'page' : undefined}
              className={cx('relative flex h-16 flex-col items-center justify-center gap-1 text-[12px]', on && 'text-white')}>
              {on && <span aria-hidden className="heat-strip absolute inset-x-5 top-0 h-[3px] rounded-b-sm" style={{ background: 'linear-gradient(90deg, var(--color-heat-cherry), var(--color-heat-orange), var(--color-heat-straw), var(--color-heat-orange), var(--color-heat-cherry))' }} />}
              <t.icon size={21} strokeWidth={1.6} className={on ? 'text-heat-straw' : ''} />{t.label}
            </NavLink>
          );
        })}
        <button onClick={() => setOpen(true)} className="flex h-16 flex-col items-center justify-center gap-1 text-[12px]">
          <Ellipsis size={21} strokeWidth={1.6} />More
        </button>
      </nav>
      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  );
}
