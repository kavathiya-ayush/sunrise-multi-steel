import { withTransaction, query, nextDocNo, audit } from '../config/db.js';
import * as D from '../utils/decimal.js';
import { HttpError, notFound, today } from '../utils/http.js';
import { queryPage, filters } from '../utils/list.js';

// One place defines outstanding: opening + active invoices - active payments.
// A payment's amount always equals its allocations, so nothing is subtracted twice.
export const OUTSTANDING_SQL = `
  SELECT s.id, s.code, s.name, s.phone, s.is_active,
         COALESCE(ob.amount, 0) AS opening_balance,
         COALESCE(pu.total, 0) AS total_purchases,
         COALESCE(pa.total, 0) AS total_paid,
         COALESCE(ob.amount, 0) + COALESCE(pu.total, 0) - COALESCE(pa.total, 0) AS outstanding,
         pa.last_date AS last_payment_date,
         CASE WHEN COALESCE(ob.amount, 0) + COALESCE(pu.total, 0) = 0 THEN 'No dues'
              WHEN COALESCE(ob.amount, 0) + COALESCE(pu.total, 0) - COALESCE(pa.total, 0) <= 0 THEN 'Paid'
              WHEN COALESCE(pa.total, 0) = 0 THEN 'Unpaid' ELSE 'Partially paid' END AS payment_status
  FROM suppliers s
  LEFT JOIN supplier_opening_balances ob ON ob.supplier_id = s.id
  LEFT JOIN (SELECT supplier_id, SUM(grand_total) AS total FROM purchases WHERE status <> 'CANCELLED' GROUP BY supplier_id) pu
         ON pu.supplier_id = s.id
  LEFT JOIN (SELECT supplier_id, SUM(amount) AS total, MAX(payment_date) AS last_date FROM payments WHERE status = 'ACTIVE' GROUP BY supplier_id) pa
         ON pa.supplier_id = s.id`;

export function listSuppliers(q) {
  const f = filters([['s.is_active = ?', q.status === 'active' ? 1 : q.status === 'inactive' ? 0 : undefined]]);
  return queryPage(`
    SELECT o.*, s.contact_person, s.email, s.gst_number, s.payment_terms, s.created_at
    FROM (${OUTSTANDING_SQL}) o JOIN suppliers s ON s.id = o.id WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['code', 'name', 'outstanding', 'total_purchases', 'created_at'],
    search: ['code', 'name', 'contact_person', 'phone', 'gst_number'],
    sums: ['outstanding'],
    defaultSort: 'name', defaultDir: 'asc',
  });
}

export function outstanding(q) {
  const f = filters([['o.id = ?', q.supplier_id]]);
  const only = q.only_due === '1' ? 'AND o.outstanding > 0' : '';
  return queryPage(`SELECT * FROM (${OUTSTANDING_SQL}) o WHERE 1 = 1 ${only} ${f.sql}`, f.params, q, {
    sortable: ['name', 'outstanding', 'total_purchases', 'total_paid', 'last_payment_date'],
    search: ['code', 'name'],
    sums: ['opening_balance', 'total_purchases', 'total_paid', 'outstanding'],
    defaultSort: 'outstanding',
  });
}

export const supplierOptions = () => query('SELECT id, code, name, is_active FROM suppliers ORDER BY name');

export async function getSupplier(id) {
  const [s] = await query(`
    SELECT s.*, o.opening_balance, o.total_purchases, o.total_paid, o.outstanding, o.last_payment_date, o.payment_status,
           ob.id AS opening_balance_id, ob.as_of_date AS opening_date, ob.paid_amount AS opening_paid
    FROM suppliers s JOIN (${OUTSTANDING_SQL}) o ON o.id = s.id
    LEFT JOIN supplier_opening_balances ob ON ob.supplier_id = s.id WHERE s.id = ?`, [id]);
  if (!s) throw notFound('Supplier');
  const purchases = await query(`
    SELECT id, purchase_no, purchase_date, supplier_invoice_no, grand_total, amount_paid,
           grand_total - amount_paid AS balance, status
    FROM purchases WHERE supplier_id = ? ORDER BY purchase_date DESC, id DESC`, [id]);
  const payments = await query(`
    SELECT p.id, p.payment_no, p.payment_date, p.amount, p.payment_mode, p.reference_no, p.status,
           GROUP_CONCAT(COALESCE(pu.purchase_no, 'Opening balance') ORDER BY a.id SEPARATOR ', ') AS applied_to
    FROM payments p JOIN payment_allocations a ON a.payment_id = p.id
    LEFT JOIN purchases pu ON pu.id = a.purchase_id
    WHERE p.supplier_id = ? GROUP BY p.id ORDER BY p.payment_date DESC, p.id DESC`, [id]);
  return { ...s, purchases, payments };
}

async function saveOpening(conn, supplierId, d, user) {
  if (d.opening_balance == null) return;
  const amount = D.money(d.opening_balance);
  const [[ob]] = await conn.query('SELECT * FROM supplier_opening_balances WHERE supplier_id = ? FOR UPDATE', [supplierId]);
  if (ob) {
    if (amount < D.money(ob.paid_amount)) throw new HttpError(400, `Opening balance cannot be less than the ₹${ob.paid_amount} already paid against it`);
    await conn.query('UPDATE supplier_opening_balances SET amount = ?, as_of_date = ? WHERE id = ?',
      [D.fmtMoney(amount), d.opening_date || ob.as_of_date, ob.id]);
    if (ob.amount !== D.fmtMoney(amount)) {
      await audit(conn, user.id, 'OPENING_BALANCE_CHANGED', 'supplier', supplierId, { from: ob.amount, to: D.fmtMoney(amount) });
    }
  } else if (amount > 0n) {
    await conn.query('INSERT INTO supplier_opening_balances SET ?', [{
      supplier_id: supplierId, amount: D.fmtMoney(amount), as_of_date: d.opening_date || today(), created_by: user.id,
    }]);
  }
}

const supplierFields = (d) => ({
  name: d.name, contact_person: d.contact_person, phone: d.phone, email: d.email, address: d.address,
  gst_number: d.gst_number, payment_terms: d.payment_terms, notes: d.notes,
});

export async function createSupplier(d, user) {
  return withTransaction(async (conn) => {
    const code = d.code || await nextDocNo(conn, 'SUP', null, { yearly: false, pad: 4 });
    const [r] = await conn.query('INSERT INTO suppliers SET ?', [{ ...supplierFields(d), code, created_by: user.id }]);
    await saveOpening(conn, r.insertId, d, user);
    await audit(conn, user.id, 'CREATED', 'supplier', r.insertId, { code, name: d.name });
    return { id: r.insertId, code };
  });
}

export async function updateSupplier(id, d, user) {
  return withTransaction(async (conn) => {
    const [[s]] = await conn.query('SELECT id, code FROM suppliers WHERE id = ? FOR UPDATE', [id]);
    if (!s) throw notFound('Supplier');
    await conn.query('UPDATE suppliers SET ? WHERE id = ?',
      [{ ...supplierFields(d), code: d.code || s.code, is_active: d.is_active === false ? 0 : 1 }, id]);
    await saveOpening(conn, id, d, user);
    await audit(conn, user.id, 'UPDATED', 'supplier', id, { name: d.name });
    return { id };
  });
}

export async function deleteSupplier(id, user) {
  return withTransaction(async (conn) => {
    const [[{ n }]] = await conn.query(`SELECT
      (SELECT COUNT(*) FROM purchases WHERE supplier_id = ?) + (SELECT COUNT(*) FROM payments WHERE supplier_id = ?) +
      (SELECT COUNT(*) FROM stock_transactions WHERE supplier_id = ?) + (SELECT COUNT(*) FROM supplier_opening_balances WHERE supplier_id = ? AND paid_amount > 0) AS n`,
    [id, id, id, id]);
    if (n > 0) throw new HttpError(409, 'This supplier has purchases or payments and cannot be deleted. Deactivate it instead');
    await conn.query('DELETE FROM supplier_opening_balances WHERE supplier_id = ?', [id]);
    const [r] = await conn.query('DELETE FROM suppliers WHERE id = ?', [id]);
    if (!r.affectedRows) throw notFound('Supplier');
    await audit(conn, user.id, 'DELETED', 'supplier', id);
    return { id };
  });
}
