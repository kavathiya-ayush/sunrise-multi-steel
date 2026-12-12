import { query } from '../config/db.js';
import { can } from '../config/permissions.js';
import { today } from '../utils/http.js';
import { OUTSTANDING_SQL } from './supplierService.js';
import { STOCK_STATUS_SQL } from './stockService.js';

export async function dashboard(user) {
  const t = today();
  const month = t.slice(0, 7);
  const start = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 12, 1));
  const since = start.toISOString().slice(0, 10); // the 1st of the month 11 months ago: 12 months including this one

  const [stock] = await query(`
    SELECT COUNT(*) AS active_materials, COALESCE(SUM(stock_value), 0) AS stock_value,
           SUM(current_stock <= min_stock) AS low_stock_count
    FROM materials WHERE is_active = 1`);
  const stockByUnit = await query(`
    SELECT base_unit AS unit, SUM(current_stock) AS qty FROM materials WHERE is_active = 1 AND current_stock > 0
    GROUP BY base_unit ORDER BY base_unit`);
  const [moves] = await query(`
    SELECT COALESCE(SUM(value_in), 0) AS inward_value, SUM(qty_in > 0) AS inward_count,
           COALESCE(SUM(value_out), 0) AS outward_value, SUM(qty_out > 0) AS outward_count
    FROM stock_transactions WHERE txn_date = ? AND txn_type IN ('INWARD','PURCHASE','OUTWARD') AND status = 'ACTIVE'`, [t]);
  const recentStock = await query(`
    SELECT t.id, t.txn_no, t.txn_date, t.txn_type, m.name AS material_name, c.name AS category, t.entry_qty, t.entry_unit, t.status
    FROM stock_transactions t JOIN materials m ON m.id = t.material_id JOIN material_categories c ON c.id = m.category_id ORDER BY t.id DESC LIMIT 6`);
  const lowStock = await query(`
    SELECT m.id, m.code, m.name, c.name AS category, m.current_stock, m.min_stock, m.base_unit, ${STOCK_STATUS_SQL} AS status
    FROM materials m JOIN material_categories c ON c.id = m.category_id WHERE m.is_active = 1 AND m.current_stock <= m.min_stock ORDER BY m.current_stock / NULLIF(m.min_stock, 0) LIMIT 8`);
  const stockChart = await query(`
    SELECT DATE_FORMAT(txn_date, '%Y-%m') AS month,
           SUM(CASE WHEN txn_type IN ('INWARD','PURCHASE') THEN value_in ELSE 0 END) AS inward,
           SUM(CASE WHEN txn_type = 'OUTWARD' THEN value_out ELSE 0 END) AS outward
    FROM stock_transactions WHERE txn_date >= ? AND status = 'ACTIVE' GROUP BY month ORDER BY month`, [since]);

  const result = {
    today: t,
    stock: { ...stock, low_stock_count: Number(stock.low_stock_count || 0), by_unit: stockByUnit, today: moves },
    recentStock, lowStock, stockChart,
    recentPurchases: await query(`
      SELECT p.id, p.purchase_no, p.purchase_date, s.name AS supplier_name, p.grand_total, p.status
      FROM purchases p JOIN suppliers s ON s.id = p.supplier_id ORDER BY p.id DESC LIMIT 6`),
  };
  // Unpaid / partly paid / paid is payment information: others only see whether a bill stands or was cancelled.
  if (!can(user.role, 'payments.view')) for (const p of result.recentPurchases) if (p.status !== 'CANCELLED') p.status = 'ACTIVE';

  if (can(user.role, 'payments.view')) {
    const [pay] = await query(`
      SELECT (SELECT COALESCE(SUM(grand_total), 0) FROM purchases WHERE status <> 'CANCELLED') AS total_purchases,
             (SELECT COALESCE(SUM(amount), 0) FROM supplier_opening_balances) AS opening_balances,
             (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'ACTIVE') AS total_paid,
             (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'ACTIVE' AND payment_date = ?) AS paid_today,
             (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'ACTIVE' AND DATE_FORMAT(payment_date, '%Y-%m') = ?) AS paid_this_month`,
    [t, month]);
    pay.outstanding = (await query(`SELECT COALESCE(SUM(outstanding), 0) AS v FROM (${OUTSTANDING_SQL}) o`))[0].v;
    result.payments = pay;
    result.recentPayments = await query(`
      SELECT p.id, p.payment_no, p.payment_date, s.name AS supplier_name, p.amount, p.payment_mode, p.status
      FROM payments p JOIN suppliers s ON s.id = p.supplier_id ORDER BY p.id DESC LIMIT 6`);
    result.topOutstanding = await query(`
      SELECT id, name, outstanding, last_payment_date FROM (${OUTSTANDING_SQL}) o WHERE outstanding > 0 ORDER BY outstanding DESC LIMIT 6`);
    result.paymentChart = await query(`
      SELECT month, SUM(purchases) AS purchases, SUM(payments) AS payments FROM (
        SELECT DATE_FORMAT(purchase_date, '%Y-%m') AS month, grand_total AS purchases, 0 AS payments
          FROM purchases WHERE status <> 'CANCELLED' AND purchase_date >= ?
        UNION ALL
        SELECT DATE_FORMAT(payment_date, '%Y-%m'), 0, amount FROM payments WHERE status = 'ACTIVE' AND payment_date >= ?
      ) x GROUP BY month ORDER BY month`, [since, since]);
  }

  if (can(user.role, 'reports.expense')) {
    const [exp] = await query(`
      SELECT COALESCE(SUM(CASE WHEN expense_date = ? THEN amount END), 0) AS today,
             COALESCE(SUM(CASE WHEN DATE_FORMAT(expense_date, '%Y-%m') = ? THEN amount END), 0) AS this_month
      FROM expenses WHERE status = 'ACTIVE'`, [t, month]);
    exp.by_type = await query(`
      SELECT expense_type, SUM(amount) AS amount FROM expenses
      WHERE status = 'ACTIVE' AND DATE_FORMAT(expense_date, '%Y-%m') = ? GROUP BY expense_type ORDER BY amount DESC`, [month]);
    const [lab] = await query(`
      SELECT COALESCE(SUM(amount), 0) AS paid_this_month FROM labour_payments
      WHERE status = 'ACTIVE' AND DATE_FORMAT(pay_date, '%Y-%m') = ?`, [month]);
    exp.labour_this_month = lab.paid_this_month;
    result.expenses = exp;
  }

  if (can(user.role, 'billets.view')) {
    const [b] = await query(`
      SELECT COALESCE(SUM(CASE WHEN entry_type = 'OUT' THEN -weight_mt ELSE weight_mt END), 0) AS stock_mt,
             COALESCE(SUM(CASE WHEN entry_type = 'OUT' THEN -pieces ELSE pieces END), 0) AS stock_pcs,
             COALESCE(SUM(CASE WHEN entry_type = 'MADE' AND entry_date = ? THEN weight_mt END), 0) AS made_today_mt,
             COALESCE(SUM(CASE WHEN entry_type = 'MADE' AND entry_date = ? THEN pieces END), 0) AS made_today_pcs,
             COALESCE(SUM(CASE WHEN entry_type = 'OUT' AND entry_date = ? THEN weight_mt END), 0) AS out_today_mt,
             COALESCE(SUM(CASE WHEN entry_type = 'OUT' AND entry_date = ? THEN pieces END), 0) AS out_today_pcs,
             COALESCE(SUM(CASE WHEN entry_type = 'MADE' AND DATE_FORMAT(entry_date, '%Y-%m') = ? THEN weight_mt END), 0) AS made_month_mt,
             COUNT(*) AS entries, (SELECT COUNT(*) FROM billet_sizes WHERE is_active = 1) AS sizes
      FROM billet_entries WHERE status = 'ACTIVE'`, [t, t, t, t, month]);
    result.billets = b;
  }
  return result;
}
