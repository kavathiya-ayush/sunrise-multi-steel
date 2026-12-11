import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search } from 'lucide-react';
import { cx } from './ui';

const LIST_HEIGHT = 320; // search box + list

/**
 * Searchable dropdown. options: [{ value, label, meta, group }]. Options with a group show under a heading
 * (pass them sorted by group). Type to filter by name, code or group; arrows + Enter to pick.
 * The list floats above the page (a portal), so tables and modals with scrolling never cut it off.
 */
export function SearchSelect({ options, value, onChange, placeholder = 'Choose', disabled, invalid, allowClear, emptyText = 'Nothing to choose yet' }) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const box = useRef(null);
  const pop = useRef(null);
  const selected = options.find((o) => String(o.value) === String(value));

  const shown = useMemo(() => {
    const t = term.trim().toLowerCase();
    return (t ? options.filter((o) => `${o.label} ${o.meta || ''} ${o.group || ''}`.toLowerCase().includes(t)) : options).slice(0, 80);
  }, [options, term]);

  // Place the list under the field, or above it when there is no room below.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      const up = below < LIST_HEIGHT && r.top > below;
      setPos({ left: r.left, width: Math.max(r.width, 256), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e) => !box.current?.contains(e.target) && !pop.current?.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const pick = (o) => { onChange(o ? o.value : ''); setOpen(false); setTerm(''); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) pick(shown[active]); }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
  };

  return (
    <div ref={box} className="relative">
      <button type="button" disabled={disabled} onClick={() => { setOpen((o) => !o); setActive(0); }}
        className={cx('flex h-10 w-full items-center justify-between gap-2 rounded-lg border bg-card px-3 text-left text-sm transition-colors',
          'focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-raised',
          invalid ? 'border-bad' : open ? 'border-accent' : 'border-line-strong')}>
        <span className={cx('truncate', !selected && 'text-ink-3')}>{selected ? selected.label : placeholder}</span>
        {selected?.group && <span className="ml-auto shrink-0 truncate text-[12px] text-ink-3">{selected.group}</span>}
        <ChevronDown size={16} className="shrink-0 text-ink-3" />
      </button>
      {open && pos && createPortal(
        <div ref={pop} style={{ position: 'fixed', ...pos }}
          className="z-[60] overflow-hidden rounded-lg border border-line-strong bg-card shadow-[0_8px_24px_rgb(11_18_32/0.16)]">
          <div className="flex items-center gap-2 border-b border-line px-3">
            <Search size={15} className="shrink-0 text-ink-3" />
            <input autoFocus value={term} onChange={(e) => { setTerm(e.target.value); setActive(0); }} onKeyDown={onKey}
              placeholder="Type to search" className="h-10 w-full bg-transparent text-sm outline-none focus-visible:outline-none" />
          </div>
          <ul className="max-h-64 overflow-y-auto py-1" role="listbox">
            {allowClear && value && <li><button type="button" onClick={() => pick(null)} className="w-full px-3 py-2 text-left text-sm text-ink-3 hover:bg-raised">Clear selection</button></li>}
            {shown.length === 0 && <li className="px-3 py-3 text-sm text-ink-3">{options.length ? 'No match. Try fewer letters' : emptyText}</li>}
            {shown.map((o, i) => (<Fragment key={o.value}>
              {o.group && o.group !== shown[i - 1]?.group && (
                <li role="presentation" className="sticky top-0 bg-card px-3 pt-2.5 pb-1 text-[11px] font-medium tracking-wide text-ink-3 uppercase">{o.group}</li>
              )}
              <li>
                <button type="button" onMouseEnter={() => setActive(i)} onClick={() => pick(o)}
                  className={cx('flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm', i === active && 'bg-raised',
                    String(o.value) === String(value) && 'font-medium')}>
                  <span className="truncate">{o.label}</span>
                  {o.meta && <span className="shrink-0 font-mono text-[12px] text-ink-3">{o.meta}</span>}
                </button>
              </li>
            </Fragment>))}
          </ul>
        </div>,
        document.body,
      )}
    </div>
  );
}
