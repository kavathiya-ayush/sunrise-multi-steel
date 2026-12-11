import { useSettings } from '../hooks/useSettings';

/** A printable A4-style document with the company letterhead. Only this area prints. */
export function DocumentSheet({ title, number, stamp, children }) {
  const s = useSettings();
  return (
    <article className="print-area mx-auto max-w-4xl rounded-xl border border-line bg-card p-6 sm:p-10">
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-line-strong pb-6">
        <div className="flex gap-3">
          <img src="/logo.png" alt="" className="h-16 w-auto" />
          <div>
            <p className="text-lg font-medium">{s?.company_name}</p>
            {s?.address && <p className="max-w-sm text-[13px] whitespace-pre-line text-ink-2">{s.address}</p>}
            <p className="text-[13px] text-ink-2">{[s?.phone, s?.email].filter(Boolean).join(' · ')}</p>
            {s?.gst_number && <p className="font-mono text-[13px] text-ink-2">GSTIN {s.gst_number}</p>}
          </div>
        </div>
        <div className="text-right">
          <p className="text-[13px] text-ink-2">{title}</p>
          <p className="font-mono text-lg">{number}</p>
          {stamp && <div className="mt-2">{stamp}</div>}
        </div>
      </header>
      {children}
    </article>
  );
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function upTo999(n) {
  const h = Math.floor(n / 100), r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ''}`;
  return [h ? `${ONES[h]} Hundred` : '', rest].filter(Boolean).join(' ');
}

function words(n) {
  for (const [size, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']]) {
    if (n >= size) return `${words(Math.floor(n / size))} ${name}${n % size ? ` ${words(n % size)}` : ''}`;
  }
  return upTo999(n);
}

/** Rupees in words, Indian grouping: "Rupees One Lakh Twenty Thousand and Fifty Paise Only". */
export function rupeesInWords(amount) {
  const [rs, ps = '0'] = String(amount).split('.');
  const paise = Number(ps.padEnd(2, '0').slice(0, 2));
  return `Rupees ${Number(rs) ? words(Number(rs)) : 'Zero'}${paise ? ` and ${upTo999(paise)} Paise` : ''} Only`;
}
