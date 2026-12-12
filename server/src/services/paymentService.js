import { withTransaction, query, nextDocNo, audit } from '../config/db.js';
import * as D from '../utils/decimal.js';
import { HttpError, notFound } from '../utils/http.js';
import { queryPage, filters } from '../utils/list.js';
import { statusFor } from './purchaseService.js';
import { assertNotFuture } from './stockService.js';
import { getSettings } from './settingsService.js';

/** Open invoices and opening balance a supplier can be paid against. */
export async function payables(supplierId) {
  const invoices = await query(`
    SELECT id, purchase_no, purchase_date, supplier_invoice_no, grand_total, amount_paid,
           grand_total - amount_paid AS balance, status
    FROM purchases WHERE supplier_id = ? AND status IN ('UNPAID','PARTIAL') ORDER BY purchase_date, id`, [supplierId]);
  const [opening] = await query(`
    SELECT id, amount, paid_amount, amount - paid_amount AS balance, as_of_date
    FROM supplier_opening_balances WHERE supplier_id = ? AND amount > paid_amount`, [supplierId]);
  return { invoices, opening: opening || null };
}

export async function createPayment(d, user) {
  assertNotFuture(d.payment_date);
  if (d.request_id) {
    const [dup] = await query('SELECT id, payment_no FROM payments WHERE request_id = ?', [d.request_id]);
    if (dup) return { ...dup, duplicate: true };
  }
  const purchaseIds = d.allocations.filter((a) => a.purchase_id).map((a) => Number(a.purchase_id));
  if (new Set(purchaseIds).size !== purchaseIds.length) throw new HttpError(400, 'Each invoice can appear only once in a payment');
  if (d.allocations.filter((a) => a.opening_balance).length > 1) throw new HttpError(400, 'The opening balance can appear only once');
  if (!(await getSettings()).payment_modes.includes(d.payment_mode)) throw new HttpError(400, 'Choose a payment mode from the list');

  return withTransaction(async (conn) => {
    const [[supplier]] = await conn.query('SELECT id, name FROM suppliers WHERE id = ? FOR UPDATE', [d.supplier_id]);
    if (!supplier) throw notFound('Supplier');

    // Lock every invoice being paid, in id order, then check what is still due on each.
    const locked = {};
    if (purchaseIds.length) {
      const [rows] = await conn.query('SELECT * FROM purchases WHERE id IN (?) ORDER BY id FOR UPDATE', [purchaseIds]);
      for (const r of rows) locked[r.id] = r;
    }
    const [[opening]] = await conn.query('SELECT * FROM supplier_opening_balances WHERE supplier_id = ? FOR UPDATE', [d.supplier_id]);

    let total = 0n;
    const allocations = d.allocations.map((a) => {
      const amount = D.money(a.amount);
      total += amount;
      if (a.opening_balance) {
        if (!opening) throw new HttpError(400, 'This supplier has no opening balance');
        const due = D.money(opening.amount) - D.money(opening.paid_amount);
        if (amount > due) throw new HttpError(400, `Only ₹${D.fmtMoney(due)} of the opening balance is due`);
        return { amount, opening };
      }
      const p = locked[a.purchase_id];
      if (!p || p.supplier_id !== supplier.id) throw new HttpError(400, 'An invoice does not belong to this supplier');
      if (p.status === 'CANCELLED') throw new HttpError(400, `${p.purchase_no} is cancelled`);
      const due = D.money(p.grand_total) - D.money(p.amount_paid);
      if (amount > due) throw new HttpError(400, `Only ₹${D.fmtMoney(due)} is due on ${p.purchase_no}. Advance payments are not allowed`);
      return { amount, purchase: p };
    });

    const paymentNo = await nextDocNo(conn, 'PAY', d.payment_date);
    const [res] = await conn.query('INSERT INTO payments SET ?', [{
      payment_no: paymentNo, payment_date: d.payment_date, supplier_id: supplier.id, amount: D.fmtMoney(total),
      payment_mode: d.payment_mode, account: d.account, reference_no: d.reference_no, cheque_no: d.cheque_no,
      notes: d.notes, request_id: d.request_id || null, created_by: user.id,
    }]);

    for (const a of allocations) {
      await conn.query('INSERT INTO payment_allocations SET ?', [{
        payment_id: res.insertId, purchase_id: a.purchase?.id ?? null, opening_balance_id: a.opening?.id ?? null,
        amount: D.fmtMoney(a.amount),
      }]);
      if (a.purchase) {
        const paid = D.money(a.purchase.amount_paid) + a.amount;
        await conn.query('UPDATE purchases SET amount_paid = ?, status = ? WHERE id = ?',
          [D.fmtMoney(paid), statusFor(D.money(a.purchase.grand_total), paid), a.purchase.id]);
      } else {
        await conn.query('UPDATE supplier_opening_balances SET paid_amount = paid_amount + ? WHERE id = ?',
          [D.fmtMoney(a.amount), a.opening.id]);
      }
    }
    await audit(conn, user.id, 'RECORDED', 'payment', res.insertId, { payment_no: paymentNo, amount: D.fmtMoney(total) });
    return { id: res.insertId, payment_no: paymentNo, amount: D.fmtMoney(total) };
  });
}

/** Cancelling keeps the payment and its allocations for audit; they simply stop counting. */
export async function cancelPayment(id, reason, user) {
  return withTransaction(async (conn) => {
    const [[pay]] = await conn.query('SELECT * FROM payments WHERE id = ? FOR UPDATE', [id]);
    if (!pay) throw notFound('Payment');
    if (pay.status === 'CANCELLED') throw new HttpError(400, 'This payment is already cancelled');
    const [allocs] = await conn.query('SELECT * FROM payment_allocations WHERE payment_id = ? ORDER BY purchase_id', [id]);
    for (const a of allocs) {
      if (a.purchase_id) {
        const [[p]] = await conn.query('SELECT * FROM purchases WHERE id = ? FOR UPDATE', [a.purchase_id]);
        const paid = D.money(p.amount_paid) - D.money(a.amount);
        await conn.query('UPDATE purchases SET amount_paid = ?, status = ? WHERE id = ?',
          [D.fmtMoney(paid), p.status === 'CANCELLED' ? 'CANCELLED' : statusFor(D.money(p.grand_total), paid), p.id]);
      } else {
        await conn.query('UPDATE supplier_opening_balances SET paid_amount = paid_amount - ? WHERE id = ?', [a.amount, a.opening_balance_id]);
      }
    }
    await conn.query("UPDATE payments SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ? WHERE id = ?",
      [user.id, reason, id]);
    await audit(conn, user.id, 'CANCELLED', 'payment', id, { payment_no: pay.payment_no, amount: pay.amount, reason });
    return { id };
  });
}

export async function listPayments(q) {
  const f = filters([
    ['p.payment_date >= ?', q.from], ['p.payment_date <= ?', q.to], ['p.supplier_id = ?', q.supplier_id],
    ['p.payment_mode = ?', q.payment_mode], ['p.status = ?', q.status],
  ]);
  const res = await queryPage(`
    SELECT p.id, p.payment_no, p.payment_date, s.name AS supplier_name, p.payment_mode, p.account,
           p.amount, CASE WHEN p.status = 'ACTIVE' THEN p.amount ELSE 0 END AS counted_amount,
           p.reference_no, p.cheque_no, p.status, u.name AS recorded_by, p.created_at,
           (SELECT GROUP_CONCAT(COALESCE(pu.supplier_invoice_no, 'Opening balance') ORDER BY a.id SEPARATOR ', ')
              FROM payment_allocations a LEFT JOIN purchases pu ON pu.id = a.purchase_id WHERE a.payment_id = p.id) AS invoice_numbers
    FROM payments p JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.created_by
    WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['payment_date', 'payment_no', 'supplier_name', 'amount', 'created_at'],
    search: ['payment_no', 'supplier_name', 'reference_no', 'cheque_no', 'invoice_numbers'],
    sums: ['counted_amount'],
    defaultSort: 'created_at',
  });
  return { ...res, totals: { amount: res.totals.counted_amount } }; // cancelled payments do not count
}

export async function getPayment(id) {
  const [p] = await query(`
    SELECT p.*, s.code AS supplier_code, s.name AS supplier_name, s.address AS supplier_address, s.gst_number AS supplier_gst,
           u.name AS recorded_by, cu.name AS cancelled_by_name
    FROM payments p JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.created_by
    LEFT JOIN users cu ON cu.id = p.cancelled_by WHERE p.id = ?`, [id]);
  if (!p) throw notFound('Payment');
  const allocations = await query(`
    SELECT a.id, a.amount, a.purchase_id, pu.purchase_no, pu.supplier_invoice_no, pu.purchase_date, pu.grand_total,
           CASE WHEN a.opening_balance_id IS NOT NULL THEN 'Opening balance' ELSE pu.supplier_invoice_no END AS applied_to
    FROM payment_allocations a LEFT JOIN purchases pu ON pu.id = a.purchase_id WHERE a.payment_id = ? ORDER BY a.id`, [id]);
  return { ...p, allocations };
}
