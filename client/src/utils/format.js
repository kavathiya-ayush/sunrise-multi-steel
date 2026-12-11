// Display formatting only. Values arrive as exact decimal strings from MySQL.
const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
const countFmt = new Intl.NumberFormat('en-IN');

export const money = (v) => (v == null || v === '' ? '—' : `₹${inr.format(Number(v))}`);
export const plain = (v) => (v == null || v === '' ? '—' : inr.format(Number(v)));
export const qty = (v, unit) => (v == null || v === '' ? '—' : `${qtyFmt.format(Number(v))}${unit ? ` ${unit}` : ''}`);
export const count = (v) => countFmt.format(Number(v || 0));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function date(v) {
  if (!v) return '—';
  const [y, m, d] = String(v).slice(0, 10).split('-');
  return d ? `${d} ${MONTHS[m - 1]} ${y}` : v;
}
export const dateTime = (v) => (v ? `${date(v)}, ${String(v).slice(11, 16)}` : '—');
export const month = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}` : '');

/** Today in the plant's time zone, for form defaults. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
export const monthStart = () => `${today().slice(0, 8)}01`;

export const TXN_LABEL = {
  OPENING: 'Opening', INWARD: 'Return to store', PURCHASE: 'Goods received', OUTWARD: 'Outward', ADJUSTMENT: 'Adjustment', REVERSAL: 'Reversal',
};
export const ROLE_LABEL = { ADMIN: 'Admin', MANAGER: 'Manager', WORKER: 'Worker' };
