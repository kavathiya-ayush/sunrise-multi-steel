import { QTY, mul, div, parse } from './decimal.js';
import { HttpError } from './http.js';

export const UNITS = ['KG', 'MT', 'Litre', 'Nos'];
const KG_PER = { KG: 1n, MT: 1000n }; // only mass units convert into each other

/** Entered quantity (string) in `from` unit -> BigInt QTY units in `to` unit. */
export function toBaseQty(entered, from, to) {
  const q = parse(entered, QTY);
  if (from === to) return q;
  if (!(from in KG_PER) || !(to in KG_PER)) {
    throw new HttpError(400, `${from} cannot be converted to ${to}. Enter the quantity in ${to}.`);
  }
  // shortcut: rounds to 4 decimals of the base unit (0.1 g for KG), fine for plant quantities
  return div(mul(q, QTY, KG_PER[from], 0, QTY), QTY, KG_PER[to], 0, QTY);
}
