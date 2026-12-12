import { withTransaction, query, nextDocNo, audit } from '../config/db.js';
import * as D from '../utils/decimal.js';
import { toBaseQty } from '../utils/units.js';
import { HttpError, notFound, today } from '../utils/http.js';
import { queryPage, filters } from '../utils/list.js';

export const trimQty = (s) => String(s).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

export function assertNotFuture(date) {
  if (date > today()) throw new HttpError(400, 'The date cannot be in the future');
}

export async function lockMaterial(conn, id) {
  const [[m]] = await conn.query('SELECT * FROM materials WHERE id = ? FOR UPDATE', [id]);
  if (!m) throw notFound('Material');
  return m;
}

async function negativeAllowed(conn) {
  const [[s]] = await conn.query('SELECT allow_negative_stock FROM company_settings WHERE id = 1');
  return Boolean(s?.allow_negative_stock);
}

/**
 * Write one ledger row and update the material's cached balance, value and average cost.
 * The caller owns the transaction and has locked `m` with lockMaterial (m is updated in place).
 *   IN:  `value` is required (what the goods cost).
 *   OUT: `value` defaults to quantity x weighted-average cost; issuing everything takes the whole value.
 */
export async function postMovement(conn, m, { direction, baseQty, value = null, row }) {
  if (D.qty(m.opening_stock) > 0n && row.txn_type !== 'OPENING' && row.txn_date < m.opening_date) {
    throw new HttpError(400, `${m.name} has opening stock counted on ${m.opening_date}. Entries cannot be dated before that`);
  }
  const curQty = D.qty(m.current_stock);
  const curVal = D.money(m.stock_value);
  let avg = D.parse(m.avg_cost, D.COST);
  let newQty, newVal, moved;

  if (direction === 'IN') {
    moved = value;
    newQty = curQty + baseQty;
    newVal = curVal + moved;
  } else {
    if (baseQty > curQty && !(await negativeAllowed(conn))) {
      throw new HttpError(400, `Not enough stock of ${m.name}. Available: ${trimQty(D.fmtQty(curQty))} ${m.base_unit}`);
    }
    moved = value ?? (baseQty === curQty ? curVal : D.mul(baseQty, D.QTY, avg, D.COST, D.MONEY));
    newQty = curQty - baseQty;
    newVal = curVal - moved;
  }
  if (newQty > 0n && newVal >= 0n) avg = D.div(newVal, D.MONEY, newQty, D.QTY, D.COST);

  const ledger = {
    ...row,
    material_id: m.id,
    qty_in: D.fmtQty(direction === 'IN' ? baseQty : 0n),
    qty_out: D.fmtQty(direction === 'OUT' ? baseQty : 0n),
    value_in: D.fmtMoney(direction === 'IN' ? moved : 0n),
    value_out: D.fmtMoney(direction === 'OUT' ? moved : 0n),
    balance_qty: D.fmtQty(newQty),
    balance_value: D.fmtMoney(newVal),
  };
  const [res] = await conn.query('INSERT INTO stock_transactions SET ?', [ledger]);

  m.current_stock = D.fmtQty(newQty);
  m.stock_value = D.fmtMoney(newVal);
  m.avg_cost = D.format(avg, D.COST);
  await conn.query('UPDATE materials SET current_stock = ?, stock_value = ?, avg_cost = ? WHERE id = ?',
    [m.current_stock, m.stock_value, m.avg_cost, m.id]);
  return { id: res.insertId, value: D.fmtMoney(moved) };
}

async function existingByRequest(table, requestId) {
  if (!requestId) return null;
  const [row] = await query(`SELECT id FROM ${table} WHERE request_id = ?`, [requestId]);
  return row ? { id: row.id, duplicate: true } : null;
}

export async function createInward(d, user) {
  assertNotFuture(d.txn_date);
  const dup = await existingByRequest('stock_transactions', d.request_id);
  if (dup) return dup;
  return withTransaction(async (conn) => {
    const m = await lockMaterial(conn, d.material_id);
    if (!m.is_active) throw new HttpError(400, `${m.name} is inactive. Activate it before adding stock`);
    const txnNo = await nextDocNo(conn, 'INW', d.txn_date);
    const baseQty = toBaseQty(d.quantity, d.unit, m.base_unit);
    // Returned material comes back at the current average cost, the same cost it left at.
    const value = D.mul(baseQty, D.QTY, D.parse(m.avg_cost, D.COST), D.COST, D.MONEY);
    const r = await postMovement(conn, m, {
      direction: 'IN', baseQty, value,
      row: {
        txn_no: txnNo, txn_date: d.txn_date, txn_type: 'INWARD', entry_qty: d.quantity, entry_unit: d.unit,
        entry_rate: null, supplier_id: null, issued_to: d.returned_from, reference_no: d.reference_no, location: d.location,
        remarks: d.remarks, request_id: d.request_id || null, created_by: user.id,
      },
    });
    return { id: r.id, txn_no: txnNo };
  });
}

export async function createOutward(d, user) {
  assertNotFuture(d.txn_date);
  const dup = await existingByRequest('stock_transactions', d.request_id);
  if (dup) return dup;
  return withTransaction(async (conn) => {
    const m = await lockMaterial(conn, d.material_id);
    const txnNo = await nextDocNo(conn, 'OUT', d.txn_date);
    const r = await postMovement(conn, m, {
      direction: 'OUT', baseQty: toBaseQty(d.quantity, d.unit, m.base_unit),
      row: {
        txn_no: txnNo, txn_date: d.txn_date, txn_type: 'OUTWARD', entry_qty: d.quantity, entry_unit: d.unit,
        issued_to: d.issued_to, purpose: d.purpose, reference_no: d.reference_no, location: d.location,
        remarks: d.remarks, request_id: d.request_id || null, created_by: user.id,
      },
    });
    return { id: r.id, txn_no: txnNo, value: r.value };
  });
}

export async function createAdjustment(d, user) {
  assertNotFuture(d.adj_date);
  const dup = await existingByRequest('stock_adjustments', d.request_id);
  if (dup) return dup;
  return withTransaction(async (conn) => {
    const [[approver]] = await conn.query(
      "SELECT id FROM users WHERE id = ? AND is_active = 1 AND role IN ('ADMIN','MANAGER')", [d.approved_by]);
    if (!approver) throw new HttpError(400, 'Approved By must be an active Admin or Manager');
    const m = await lockMaterial(conn, d.material_id);
    const system = D.qty(m.current_stock);
    const physical = D.parse(d.physical_stock, D.QTY);
    const diff = physical - system;
    if (diff === 0n) throw new HttpError(400, 'Physical stock matches system stock. No adjustment is needed');

    const adjNo = await nextDocNo(conn, 'ADJ', d.adj_date);
    const [res] = await conn.query('INSERT INTO stock_adjustments SET ?', [{
      adjustment_no: adjNo, adj_date: d.adj_date, material_id: m.id, system_stock: D.fmtQty(system),
      physical_stock: D.fmtQty(physical), difference: D.fmtQty(diff), value_change: '0', reason: d.reason,
      approved_by: d.approved_by, request_id: d.request_id || null, created_by: user.id,
    }]);
    const avg = D.parse(m.avg_cost, D.COST);
    const abs = diff < 0n ? -diff : diff;
    const r = await postMovement(conn, m, {
      direction: diff > 0n ? 'IN' : 'OUT',
      baseQty: abs,
      // Found stock is valued at the current average cost; lost stock leaves at average cost.
      value: diff > 0n ? D.mul(abs, D.QTY, avg, D.COST, D.MONEY) : null,
      row: {
        txn_no: adjNo, txn_date: d.adj_date, txn_type: 'ADJUSTMENT', entry_qty: D.format(D.rescale(abs, D.QTY, 3), 3),
        entry_unit: m.base_unit, adjustment_id: res.insertId, remarks: d.reason, created_by: user.id,
      },
    });
    const valueChange = diff > 0n ? r.value : `-${r.value}`;
    await conn.query('UPDATE stock_adjustments SET value_change = ? WHERE id = ?', [valueChange, res.insertId]);
    await audit(conn, user.id, 'STOCK_ADJUSTED', 'material', m.id, {
      adjustment_no: adjNo, system_stock: D.fmtQty(system), physical_stock: D.fmtQty(physical), value_change: valueChange, reason: d.reason,
    });
    return { id: res.insertId, adjustment_no: adjNo };
  });
}

/** Reverse one ledger row with an opposite row of the same quantity and value. */
export async function reverseRow(conn, t, user, reason) {
  const m = await lockMaterial(conn, t.material_id);
  const revNo = await nextDocNo(conn, 'REV', today());
  const wasIn = D.qty(t.qty_in) > 0n;
  await postMovement(conn, m, {
    direction: wasIn ? 'OUT' : 'IN',
    baseQty: wasIn ? D.qty(t.qty_in) : D.qty(t.qty_out),
    value: D.money(wasIn ? t.value_in : t.value_out),
    row: {
      txn_no: revNo, txn_date: today(), txn_type: 'REVERSAL', entry_qty: t.entry_qty, entry_unit: t.entry_unit,
      entry_rate: t.entry_rate, reversal_of: t.id, purchase_id: t.purchase_id, supplier_id: t.supplier_id,
      reference_no: t.txn_no, remarks: `Reversal of ${t.txn_no}: ${reason}`, created_by: user.id,
    },
  });
  await conn.query("UPDATE stock_transactions SET status = 'CANCELLED' WHERE id = ?", [t.id]);
  return revNo;
}

export async function cancelMovement(id, reason, user) {
  return withTransaction(async (conn) => {
    const [[t]] = await conn.query('SELECT * FROM stock_transactions WHERE id = ? FOR UPDATE', [id]);
    if (!t) throw notFound('Stock entry');
    if (!['INWARD', 'OUTWARD'].includes(t.txn_type)) {
      throw new HttpError(400, 'Only direct inward and outward entries can be cancelled here. Cancel purchases from Purchase Records; correct adjustments with a new adjustment');
    }
    if (t.status === 'CANCELLED') throw new HttpError(400, 'This entry is already cancelled');
    const revNo = await reverseRow(conn, t, user, reason);
    await audit(conn, user.id, 'STOCK_CANCELLED', 'stock_transaction', t.id, { txn_no: t.txn_no, reversal_no: revNo, reason });
    return { reversal_no: revNo };
  });
}

const movementSql = `
  SELECT t.id, t.txn_no, t.txn_date, t.txn_type, t.status, m.code AS material_code, m.name AS material_name, c.name AS category,
         t.entry_qty, t.entry_unit, t.entry_rate, m.base_unit, t.qty_in, t.qty_out, t.value_in, t.value_out,
         CASE WHEN t.status = 'ACTIVE' THEN t.value_in ELSE 0 END AS counted_in,
         CASE WHEN t.status = 'ACTIVE' THEN t.value_out ELSE 0 END AS counted_out,
         s.name AS supplier_name, t.reference_no, t.issued_to, t.purpose, t.location, t.remarks,
         p.purchase_no, u.name AS created_by_name, t.created_at
  FROM stock_transactions t
  JOIN materials m ON m.id = t.material_id
  JOIN material_categories c ON c.id = m.category_id
  LEFT JOIN suppliers s ON s.id = t.supplier_id
  LEFT JOIN purchases p ON p.id = t.purchase_id
  JOIN users u ON u.id = t.created_by
  WHERE 1 = 1`;

export async function listMovements(types, q) {
  const f = filters([
    ['t.txn_date >= ?', q.from], ['t.txn_date <= ?', q.to], ['t.material_id = ?', q.material_id], ['m.category_id = ?', q.category_id],
  ]);
  const res = await queryPage(`${movementSql} AND t.txn_type IN (?) ${f.sql}`, [types, ...f.params], q, {
    sortable: ['txn_date', 'txn_no', 'material_name', 'category', 'entry_qty', 'value_in', 'value_out', 'created_at'],
    search: ['txn_no', 'material_name', 'material_code', 'category', 'supplier_name', 'reference_no', 'issued_to', 'purchase_no'],
    sums: ['counted_in', 'counted_out'],
    defaultSort: 'created_at',
  });
  return { ...res, totals: { value_in: res.totals.counted_in, value_out: res.totals.counted_out } }; // cancelled entries do not count
}

export function listAdjustments(q) {
  const f = filters([['a.adj_date >= ?', q.from], ['a.adj_date <= ?', q.to], ['a.material_id = ?', q.material_id], ['m.category_id = ?', q.category_id]]);
  return queryPage(`
    SELECT a.id, a.adjustment_no, a.adj_date, m.code AS material_code, m.name AS material_name, c.name AS category, m.base_unit,
           a.system_stock, a.physical_stock, a.difference, a.value_change, a.reason,
           ap.name AS approved_by_name, u.name AS created_by_name, a.created_at
    FROM stock_adjustments a JOIN materials m ON m.id = a.material_id JOIN material_categories c ON c.id = m.category_id
    JOIN users ap ON ap.id = a.approved_by JOIN users u ON u.id = a.created_by
    WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['adj_date', 'adjustment_no', 'material_name', 'category', 'difference', 'value_change', 'created_at'],
    search: ['adjustment_no', 'material_name', 'material_code', 'category', 'reason'],
    sums: ['value_change'],
    defaultSort: 'created_at',
  });
}

export const STOCK_STATUS_SQL = `CASE WHEN m.current_stock <= 0 THEN 'Out of stock'
  WHEN m.current_stock <= m.min_stock THEN 'Low stock' ELSE 'In stock' END`;

export function currentStock(q) {
  const f = filters([
    ['m.category_id = ?', q.category_id], ['m.id = ?', q.material_id], [`${STOCK_STATUS_SQL} = ?`, q.status],
  ]);
  return queryPage(`
    SELECT m.id, m.code AS material_code, m.name AS material_name, c.name AS category, m.current_stock,
           m.base_unit, m.min_stock, m.avg_cost, m.stock_value, ${STOCK_STATUS_SQL} AS status
    FROM materials m JOIN material_categories c ON c.id = m.category_id
    WHERE m.is_active = 1 ${f.sql}`, f.params, q, {
    sortable: ['material_code', 'material_name', 'category', 'current_stock', 'stock_value', 'status'],
    search: ['material_code', 'material_name', 'category'],
    sums: ['stock_value'],
    defaultSort: 'material_name', defaultDir: 'asc',
  });
}

/** Ledger for one material: running balance in date order, with the balance brought forward. */
export async function ledger(materialId, q) {
  const [material] = await query(`SELECT m.id, m.code, m.name, c.name AS category, m.base_unit, m.current_stock, m.stock_value, m.avg_cost
    FROM materials m JOIN material_categories c ON c.id = m.category_id WHERE m.id = ?`, [materialId]);
  if (!material) throw notFound('Material');
  const from = q.from || '1900-01-01', to = q.to || '9999-12-31';
  const [opening] = await query(`
    SELECT COALESCE(SUM(qty_in - qty_out), 0) AS qty, COALESCE(SUM(value_in - value_out), 0) AS value
    FROM stock_transactions WHERE material_id = ? AND txn_date < ?`, [materialId, from]);
  const rows = await query(`
    SELECT * FROM (
      SELECT t.id, t.txn_date, t.txn_no, t.txn_type, t.status, COALESCE(p.purchase_no, t.reference_no) AS reference_no,
             t.qty_in, t.qty_out, t.entry_rate, t.entry_unit, t.value_in, t.value_out,
             SUM(t.qty_in - t.qty_out) OVER (ORDER BY t.txn_date, t.id) AS running_qty,
             SUM(t.value_in - t.value_out) OVER (ORDER BY t.txn_date, t.id) AS running_value,
             u.name AS created_by_name
      FROM stock_transactions t JOIN users u ON u.id = t.created_by
      LEFT JOIN purchases p ON p.id = t.purchase_id
      WHERE t.material_id = ?
    ) l WHERE txn_date BETWEEN ? AND ? ORDER BY txn_date, id`, [materialId, from, to]);
  const [sum] = await query(`
    SELECT COALESCE(SUM(qty_in), 0) AS qty_in, COALESCE(SUM(qty_out), 0) AS qty_out,
           COALESCE(SUM(value_in), 0) AS value_in, COALESCE(SUM(value_out), 0) AS value_out
    FROM stock_transactions WHERE material_id = ? AND txn_date BETWEEN ? AND ?`, [materialId, from, to]);
  return { material, opening, rows, totals: sum };
}
