import { forwardRef, useEffect } from 'react';
import { Link } from 'react-router';
import { Loader2, X } from 'lucide-react';

const cx = (...c) => c.filter(Boolean).join(' ');
export { cx };

const BTN = {
  primary: 'bg-accent text-[#1f2426] hover:bg-accent-hover',
  secondary: 'bg-card text-ink border border-line-strong hover:bg-raised',
  ghost: 'text-ink-2 hover:bg-raised hover:text-ink',
  danger: 'bg-bad text-white hover:bg-[#a51818]',
};

export function Button({ variant = 'secondary', size = 'md', loading, icon: Icon, children, className, to, ...props }) {
  const classes = cx(
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap',
    'active:scale-[0.98] transition-[background-color,color,transform] duration-150 disabled:opacity-50 disabled:pointer-events-none',
    size === 'sm' ? 'h-8 px-3 text-[13px]' : size === 'lg' ? 'h-12 px-5 text-base' : 'h-10 px-4 text-sm',
    BTN[variant], className,
  );
  const inner = <>{loading ? <Loader2 size={16} className="animate-spin" /> : Icon && <Icon size={16} strokeWidth={1.75} />}{children}</>;
  if (to) return <Link to={to} className={classes} {...props}>{inner}</Link>;
  return <button type="button" className={classes} disabled={loading || props.disabled} {...props}>{inner}</button>;
}

const control = 'w-full h-10 rounded-lg border border-line-strong bg-card px-3 text-sm text-ink placeholder:text-ink-3 transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-raised disabled:text-ink-2';

export const Input = forwardRef(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cx(control, props.type === 'number' || props.inputMode === 'decimal' ? 'num' : '', className)} {...props} />;
});

export const Select = forwardRef(function Select({ className, children, ...props }, ref) {
  return <select ref={ref} className={cx(control, 'pr-8', className)} {...props}>{children}</select>;
});

export const Textarea = forwardRef(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} rows={2} className={cx(control, 'h-auto py-2', className)} {...props} />;
});

export function Field({ label, error, hint, required, children, className }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-[13px] font-medium text-ink-2">
        {label}{required && <span className="text-bad"> *</span>}
      </span>
      {children}
      {error ? <span className="mt-1 block text-[13px] text-bad">{error}</span>
        : hint && <span className="mt-1 block text-[13px] text-ink-3">{hint}</span>}
    </label>
  );
}

export function Card({ title, actions, children, className, pad = true }) {
  return (
    <section className={cx('rounded-xl border border-line bg-card', className)}>
      {title && (
        <header className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-5 py-2">
          <h2 className="text-[15px] font-medium">{title}</h2>
          {actions}
        </header>
      )}
      <div className={pad ? 'p-5' : ''}>{children}</div>
    </section>
  );
}

const TONE = {
  good: 'bg-good-soft text-good', bad: 'bg-bad-soft text-bad', warn: 'bg-warn-soft text-warn',
  neutral: 'bg-raised text-ink-2', accent: 'bg-accent-soft text-accent-ink',
};
const STATUS_TONE = {
  PAID: 'good', Paid: 'good', 'In stock': 'good', ACTIVE: 'good', Active: 'good', 'No dues': 'neutral',
  PARTIAL: 'warn', 'Partially paid': 'warn', 'Low stock': 'warn',
  UNPAID: 'bad', Unpaid: 'bad', 'Out of stock': 'bad', CANCELLED: 'neutral', Inactive: 'neutral',
};
const STATUS_TEXT = { PAID: 'Paid', PARTIAL: 'Partially paid', UNPAID: 'Unpaid', CANCELLED: 'Cancelled', ACTIVE: 'Active' };

export function Badge({ tone = 'neutral', children }) {
  return <span className={cx('inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium whitespace-nowrap', TONE[tone])}>{children}</span>;
}
export const StatusBadge = ({ value }) => <Badge tone={STATUS_TONE[value] || 'neutral'}>{STATUS_TEXT[value] || value}</Badge>;

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[22px] font-medium leading-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-2">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 no-print">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, action }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {Icon && <Icon size={28} strokeWidth={1.5} className="mb-3 text-ink-3" />}
      <p className="font-medium">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-ink-2">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const Spinner = ({ label = 'Loading' }) => (
  <div className="flex items-center justify-center gap-2 py-12 text-sm text-ink-2"><Loader2 size={18} className="animate-spin" />{label}</div>
);

export function Modal({ open, onClose, title, children, footer, wide }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#0b1220]/45 p-4 sm:p-8" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {/* Header and buttons stay put; only the fields scroll, so Save is always in reach on a phone. */}
      <div role="dialog" aria-modal="true" aria-label={title} className={cx('rise flex max-h-[calc(100dvh-2rem)] w-full flex-col rounded-xl bg-card shadow-[0_12px_32px_rgb(11_18_32/0.18)] sm:max-h-[calc(100dvh-4rem)]', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <h2 className="font-medium">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1.5 text-ink-3 hover:bg-raised hover:text-ink" aria-label="Close"><X size={18} /></button>
        </header>
        <div className="min-h-0 overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

/** Stat: a label, a figure and an optional note. No decoration. */
export function Stat({ label, value, note, tone }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-card px-4 py-4 sm:px-5">
      <p className="text-[13px] text-ink-2">{label}</p>
      <p className={cx('num mt-1.5 text-[18px] font-medium leading-tight break-words sm:text-[22px]', tone === 'bad' && 'text-bad', tone === 'good' && 'text-good')}>{value}</p>
      {note && <p className="mt-1 text-[13px] text-ink-3">{note}</p>}
    </div>
  );
}

/** Document numbers set in mono, like a printed ticket stub. */
export const DocNo = ({ children }) => <span className="font-mono text-[13px] whitespace-nowrap text-ink">{children}</span>;
