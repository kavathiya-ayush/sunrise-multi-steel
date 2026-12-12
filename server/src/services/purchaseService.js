import { withTransaction, query, nextDocNo, audit } from '../config/db.js';
import * as D from '../utils/decimal.js';
import { toBaseQty } from '../utils/units.js';
import { HttpError, notFound } from '../utils/http.js';
import { queryPage, filters } from '../utils/list.js';
import { lockMaterial, postMovement, reverseRow, assertNotFuture } from './stockService.js';

/** Line and invoice totals, computed on the server only. Stock is valued at the taxable amount. */
export function calcPurchase(items, otherCharges) {
  let subtotal = 0n, discount = 0n, gst = 0n;
  const lines = items.map((it) => {
    const amount = D.mul(D.parse(it.quantity, D.QTY), D.QTY, D.money(it.rate), D.MONEY, D.MONEY);
    const disc = D.percentOf(amount, it.discount_percent || '0');
    const taxable = amount - disc;
    const tax = D.percentOf(taxable, it.gst_percent || '0');
    subtotal += amount; discount += disc; gst += tax;
    return { ...it, amount, disc, taxable, tax, total: taxable + tax };
  });
  const other = D.money(otherCharges || '0');
  return { lines, subtotal, discount, gst, other, grand: subtotal - discount + gst + other };
}

export function statusFor(total, paid) {
  if (paid <= 0n) return total === 0n ? 'PAID' : 'UNPAID';
  return paid >= total ? 'PAID' : 'PARTIAL';
}

export async function createPurchase(d, user) {
  assertNotFuture(d.purchase_date);
  if (d.request_id) {
    const [dup] = await query('SELECT id, purchase_no FROM purchases WHERE request_id = ?', [d.request_id]);
    if (dup) return { ...dup, duplicate: true };
  }
  const calc = calcPurchase(d.items, d.other_charges);

  return withTransaction(async (conn) => {
    const [[supplier]] = await conn.query('SELECT id, is_active FROM suppliers WHERE id = ? FOR UPDATE', [d.supplier_id]);
    if (!supplier) throw notFound('Supplier');
    if (!supplier.is_active) throw new HttpError(400, 'This supplier is inactive. Activate it before posting a purchase');
    const [[dupInvoice]] = await conn.query(
      "SELECT purchase_no FROM purchases WHERE supplier_id = ? AND supplier_invoice_no = ? AND status <> 'CANCELLED'", [d.supplier_id, d.supplier_invoice_no]);
    if (dupInvoice) throw new HttpError(409, `Invoice ${d.supplier_invoice_no} is already posted for this supplier as ${dupInvoice.purchase_no}`);

    const purchaseNo = await nextDocNo(conn, 'PUR', d.purchase_date);
    const [res] = await conn.query('INSERT INTO purchases SET ?', [{
      purchase_no: purchaseNo, purchase_date: d.purchase_date, supplier_id: d.supplier_id,
      supplier_invoice_no: d.supplier_invoice_no, subtotal: D.fmtMoney(calc.subtotal),
      discount_amount: D.fmtMoney(calc.discount), gst_amount: D.fmtMoney(calc.gst), other_charges: D.fmtMoney(calc.other),
      grand_total: D.fmtMoney(calc.grand), status: statusFor(calc.grand, 0n), notes: d.notes,
      request_id: d.request_id || null, created_by: user.id,
    }]);
    const purchaseId = res.insertId;

    // Lock materials in id order so two purchases of the same materials cannot deadlock.
    const ids = [...new Set(calc.lines.map((l) => l.material_id))].sort((a, b) => a - b);
    const mats = {};
    for (const id of ids) mats[id] = await lockMaterial(conn, id);

    let n = 0;
    for (const l of calc.lines) {
      const m = mats[l.material_id];
      if (!m.is_active) throw new HttpError(400, `${m.name} is inactive. Activate it before purchasing`);
      await conn.query('INSERT INTO purchase_items SET ?', [{
        purchase_id: purchaseId, material_id: m.id, quantity: l.quantity, unit: l.unit, rate: l.rate,
        discount_percent: l.discount_percent || '0', gst_percent: l.gst_percent || '0', amount: D.fmtMoney(l.amount),
        discount_amount: D.fmtMoney(l.disc), taxable_amount: D.fmtMoney(l.taxable), gst_amount: D.fmtMoney(l.tax),
        line_total: D.fmtMoney(l.total),
      }]);
      await postMovement(conn, m, {
        direction: 'IN', baseQty: toBaseQty(l.quantity, l.unit, m.base_unit), value: l.taxable,
        row: {
          txn_no: `${purchaseNo}/${++n}`, txn_date: d.purchase_date, txn_type: 'PURCHASE', entry_qty: l.quantity,
          entry_unit: l.unit, entry_rate: l.rate, supplier_id: d.supplier_id, purchase_id: purchaseId,
          reference_no: d.supplier_invoice_no, remarks: d.notes, created_by: user.id,
        },
      });
    }
    await audit(conn, user.id, 'POSTED', 'purchase', purchaseId, { purchase_no: purchaseNo, grand_total: D.fmtMoney(calc.grand) });
    return { id: purchaseId, purchase_no: purchaseNo, grand_total: D.fmtMoney(calc.grand) };
  });
}

export async function cancelPurchase(id, reason, user) {
  return withTransaction(async (conn) => {
    const [[p]] = await conn.query('SELECT * FROM purchases WHERE id = ? FOR UPDATE', [id]);
    if (!p) throw notFound('Purchase');
    if (p.status === 'CANCELLED') throw new HttpError(400, 'This purchase is already cancelled');
    if (D.money(p.amount_paid) > 0n) {
      throw new HttpError(400, 'Payments are applied to this invoice. Cancel those payments first');
    }
    const [rows] = await conn.query(
      "SELECT * FROM stock_transactions WHERE purchase_id = ? AND txn_type = 'PURCHASE' AND status = 'ACTIVE' ORDER BY material_id, id FOR UPDATE", [id]);
    for (const t of rows) await reverseRow(conn, t, user, reason);
    await conn.query("UPDATE purchases SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ? WHERE id = ?",
      [user.id, reason, id]);
    await audit(conn, user.id, 'CANCELLED', 'purchase', id, { purchase_no: p.purchase_no, reason });
    return { id };
  });
}

export async function listPurchases(q) {
  const f = filters([
    ['p.purchase_date >= ?', q.from], ['p.purchase_date <= ?', q.to], ['p.supplier_id = ?', q.supplier_id], ['p.status = ?', q.status],
  ]);
  const res = await queryPage(`
    SELECT p.id, p.purchase_no, p.purchase_date, p.supplier_id, s.name AS supplier_name, p.supplier_invoice_no,
           p.grand_total, p.amount_paid, p.grand_total - p.amount_paid AS balance, p.status,
           CASE WHEN p.status <> 'CANCELLED' THEN p.grand_total ELSE 0 END AS counted_total,
           CASE WHEN p.status <> 'CANCELLED' THEN p.amount_paid ELSE 0 END AS counted_paid,
           CASE WHEN p.status <> 'CANCELLED' THEN p.grand_total - p.amount_paid ELSE 0 END AS counted_balance,
           (SELECT COUNT(*) FROM purchase_items i WHERE i.purchase_id = p.id) AS item_count,
           (SELECT COUNT(*) FROM purchase_files pf WHERE pf.purchase_id = p.id) AS file_count,
           u.name AS created_by_name, p.created_at
    FROM purchases p JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.created_by
    WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['purchase_date', 'purchase_no', 'supplier_name', 'grand_total', 'balance', 'created_at'],
    search: ['purchase_no', 'supplier_name', 'supplier_invoice_no'],
    sums: ['counted_total', 'counted_paid', 'counted_balance'],
    defaultSort: 'created_at',
  });
  // Cancelled bills stay listed but never count in the totals.
  const t = res.totals;
  return { ...res, totals: { grand_total: t.counted_total, amount_paid: t.counted_paid, balance: t.counted_balance } };
}

export async function getPurchase(id) {
  const [p] = await query(`
    SELECT p.*, p.grand_total - p.amount_paid AS balance, s.code AS supplier_code, s.name AS supplier_name,
           s.address AS supplier_address, s.gst_number AS supplier_gst, s.phone AS supplier_phone,
           u.name AS created_by_name, cu.name AS cancelled_by_name
    FROM purchases p JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.created_by
    LEFT JOIN users cu ON cu.id = p.cancelled_by WHERE p.id = ?`, [id]);
  if (!p) throw notFound('Purchase');
  const items = await query(`
    SELECT i.*, m.code AS material_code, m.name AS material_name
    FROM purchase_items i JOIN materials m ON m.id = i.material_id WHERE i.purchase_id = ? ORDER BY i.id`, [id]);
  const payments = await query(`
    SELECT pa.amount, p.id AS payment_id, p.payment_no, p.payment_date, p.payment_mode, p.reference_no, p.status
    FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
    WHERE pa.purchase_id = ? ORDER BY p.payment_date, p.id`, [id]);
  return { ...p, items, payments };
}
