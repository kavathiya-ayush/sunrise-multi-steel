import { withTransaction, query, nextDocNo, audit } from '../config/db.js';
import * as D from '../utils/decimal.js';
import { HttpError, notFound, today } from '../utils/http.js';
import { queryPage, filters } from '../utils/list.js';
import { postMovement, lockMaterial, assertNotFuture, STOCK_STATUS_SQL } from './stockService.js';

export const listCategories = () => query(`
  SELECT c.id, c.name, c.is_active, COUNT(m.id) AS material_count,
         COALESCE(SUM(CASE WHEN m.is_active = 1 THEN m.stock_value END), 0) AS stock_value,
         COALESCE(SUM(m.is_active = 1 AND m.current_stock <= m.min_stock), 0) AS low_stock_count
  FROM material_categories c LEFT JOIN materials m ON m.category_id = c.id
  GROUP BY c.id ORDER BY c.id`);

export async function createCategory(d, user) {
  return withTransaction(async (conn) => {
    const [r] = await conn.query('INSERT INTO material_categories (name) VALUES (?)', [d.name]);
    await audit(conn, user.id, 'CREATED', 'category', r.insertId, { name: d.name });
    return { id: r.insertId };
  });
}

export async function updateCategory(id, d, user) {
  return withTransaction(async (conn) => {
    const [r] = await conn.query('UPDATE material_categories SET name = ?, is_active = ? WHERE id = ?',
      [d.name, d.is_active === false ? 0 : 1, id]);
    if (!r.affectedRows) throw notFound('Category');
    await audit(conn, user.id, 'UPDATED', 'category', id, d);
    return { id };
  });
}

export function listMaterials(q) {
  const f = filters([
    ['m.category_id = ?', q.category_id],
    ['m.is_active = ?', q.status === 'active' ? 1 : q.status === 'inactive' ? 0 : undefined],
  ]);
  return queryPage(`
    SELECT m.id, m.code, m.name, m.category_id, c.name AS category, m.description, m.base_unit, m.opening_stock, m.opening_date,
           m.min_stock, m.default_rate, m.current_stock, m.avg_cost, m.stock_value, m.is_active, m.created_at,
           ${STOCK_STATUS_SQL} AS stock_status
    FROM materials m JOIN material_categories c ON c.id = m.category_id WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['code', 'name', 'category', 'current_stock', 'created_at'],
    search: ['code', 'name', 'category', 'description'],
    defaultSort: 'name', defaultDir: 'asc',
  });
}

/** Compact list for searchable dropdowns. */
// last_unit / last_rate / last_gst_percent come from the material's latest posted bill, so the
// Goods received form can fill them in: the worker usually only types the quantity.
export const materialOptions = () => query(`
  SELECT m.id, m.code, m.name, m.base_unit, m.current_stock, m.default_rate, m.avg_cost, m.is_active, c.id AS category_id, c.name AS category,
         lp.unit AS last_unit, lp.rate AS last_rate, lp.gst_percent AS last_gst_percent
  FROM materials m JOIN material_categories c ON c.id = m.category_id
  LEFT JOIN purchase_items lp ON lp.id = (
    SELECT i.id FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id
    WHERE i.material_id = m.id AND p.status <> 'CANCELLED' ORDER BY p.purchase_date DESC, i.id DESC LIMIT 1)
  ORDER BY c.id, m.name`);

export async function createMaterial(d, user) {
  return withTransaction(async (conn) => {
    const [[cat]] = await conn.query('SELECT id, is_active FROM material_categories WHERE id = ?', [d.category_id]);
    if (!cat?.is_active) throw new HttpError(400, 'Choose an active category');
    const openingDate = d.opening_date || today();
    assertNotFuture(openingDate);
    const code = d.code || await nextDocNo(conn, 'MAT', null, { yearly: false, pad: 4 });
    const [r] = await conn.query('INSERT INTO materials SET ?', [{
      code, name: d.name, category_id: d.category_id, description: d.description, base_unit: d.base_unit,
      opening_stock: d.opening_stock, opening_date: openingDate, min_stock: d.min_stock, default_rate: d.default_rate,
      created_by: user.id,
    }]);
    const opening = D.parse(d.opening_stock, D.QTY);
    if (opening > 0n) {
      const m = await lockMaterial(conn, r.insertId);
      await postMovement(conn, m, {
        direction: 'IN', baseQty: opening,
        value: D.mul(opening, D.QTY, D.money(d.default_rate), D.MONEY, D.MONEY),
        row: {
          txn_no: `OPN-${code}`, txn_date: openingDate, txn_type: 'OPENING', entry_qty: d.opening_stock,
          entry_unit: d.base_unit, entry_rate: d.default_rate, remarks: 'Opening stock', created_by: user.id,
        },
      });
    }
    await audit(conn, user.id, 'CREATED', 'material', r.insertId, { code, name: d.name, opening_stock: d.opening_stock });
    return { id: r.insertId, code };
  });
}

export async function updateMaterial(id, d, user) {
  return withTransaction(async (conn) => {
    const m = await lockMaterial(conn, id);
    const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM stock_transactions WHERE material_id = ? AND txn_type <> 'OPENING'", [id]);
    if (d.base_unit !== m.base_unit && n > 0) {
      throw new HttpError(400, 'The unit cannot change after stock entries exist for this material');
    }
    if (D.parse(d.opening_stock, D.QTY) !== D.qty(m.opening_stock)) {
      throw new HttpError(400, 'Opening stock cannot be edited after the material is created. Use Stock Adjustment to correct the balance');
    }
    await conn.query(
      'UPDATE materials SET code = ?, name = ?, category_id = ?, description = ?, base_unit = ?, min_stock = ?, default_rate = ?, is_active = ? WHERE id = ?',
      [d.code || m.code, d.name, d.category_id, d.description, d.base_unit, d.min_stock, d.default_rate, d.is_active === false ? 0 : 1, id]);
    await audit(conn, user.id, 'UPDATED', 'material', id, d);
    return { id };
  });
}

export async function deleteMaterial(id, user) {
  return withTransaction(async (conn) => {
    await lockMaterial(conn, id);
    const [[{ n }]] = await conn.query(
      'SELECT (SELECT COUNT(*) FROM stock_transactions WHERE material_id = ?) + (SELECT COUNT(*) FROM purchase_items WHERE material_id = ?) AS n', [id, id]);
    if (n > 0) throw new HttpError(409, 'This material has stock history and cannot be deleted. Deactivate it instead');
    await conn.query('DELETE FROM materials WHERE id = ?', [id]);
    await audit(conn, user.id, 'DELETED', 'material', id);
    return { id };
  });
}
