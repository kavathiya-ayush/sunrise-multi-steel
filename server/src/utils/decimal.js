// Exact decimal arithmetic on BigInt "units" (value x 10^scale). No floats touch money or stock.
export const QTY = 4;   // stock quantities in base unit
export const MONEY = 2; // rupees
export const COST = 4;  // average cost per base unit

const pow = (n) => 10n ** BigInt(n);

function divRound(num, den) {
  if (den < 0n) { num = -num; den = -den; }
  const q = num / den, r = num % den;
  const twice = (r < 0n ? -r : r) * 2n;
  return twice >= den ? q + (num < 0n ? -1n : 1n) : q; // half away from zero
}

export function parse(value, scale) {
  const s = String(value ?? '0').trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Not a number: ${value}`);
  const neg = s.startsWith('-');
  const [int, frac = ''] = s.replace('-', '').split('.');
  const n = rescale(BigInt(int + frac), frac.length, scale);
  return neg ? -n : n;
}

export const rescale = (n, from, to) => (to >= from ? n * pow(to - from) : divRound(n, pow(from - to)));
export const mul = (a, as, b, bs, out) => rescale(a * b, as + bs, out);
export const div = (a, as, b, bs, out) => divRound(a * pow(out + bs), b * pow(as));

export function format(n, scale) {
  const neg = n < 0n;
  const s = (neg ? -n : n).toString().padStart(scale + 1, '0');
  return (neg ? '-' : '') + (scale ? `${s.slice(0, -scale)}.${s.slice(-scale)}` : s);
}

export const money = (v) => parse(v, MONEY);
export const qty = (v) => parse(v, QTY);
export const fmtMoney = (n) => format(n, MONEY);
export const fmtQty = (n) => format(n, QTY);
/** Percentage of an amount, both in money units: amount x pct / 100 */
export const percentOf = (amount, pct) => divRound(amount * parse(pct, 2), 10000n);
