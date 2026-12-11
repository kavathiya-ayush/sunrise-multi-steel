import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { Button } from './ui';

/** One "Download" button with Excel, PDF and Print inside, instead of three buttons on every table. */
export function ExportMenu({ onExcel, onPdf, disabled, busy }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => !box.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const run = (fn) => { setOpen(false); fn(); };
  const items = [
    ['Excel file', FileSpreadsheet, onExcel],
    ['PDF file', FileText, onPdf],
    ['Print', Printer, () => window.print()],
  ];
  return (
    <div ref={box} className="relative">
      <Button size="sm" icon={Download} loading={busy} disabled={disabled} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        Download <ChevronDown size={14} className="-mr-1 text-ink-3" />
      </Button>
      {open && (
        <div role="menu" className="rise absolute right-0 z-30 mt-1 w-44 overflow-hidden rounded-lg border border-line-strong bg-card py-1 shadow-[0_8px_24px_rgb(11_18_32/0.12)]">
          {items.map(([label, Icon, fn]) => (
            <button key={label} role="menuitem" type="button" onClick={() => run(fn)}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-raised">
              <Icon size={16} strokeWidth={1.6} className="text-ink-3" />{label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
