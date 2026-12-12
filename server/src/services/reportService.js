import { queryPage, filters } from '../utils/list.js';
import { HttpError } from '../utils/http.js';
import { can } from '../config/permissions.js';
import { OUTSTANDING_SQL } from './supplierService.js';
import { STOCK_STATUS_SQL } from './stockService.js';

// Column types tell the client how to format and align: text, date, qty, money, count, status.
const col = (key, label, type = 'text') => ({ key, label, type });

const dateRange = (field, q) => [[`${field} >= ?`, q.from], [`${field} <= ?`, q.to]];
const activeStock = "t.status = 'ACTIVE'";

const REPORTS = {
  // ---------- Stock ----------
  'current-stock': {
    group: 'stock', title: 'Current stock', filters: ['category', 'material', 'stock_status'],
    columns: [col('code', 'Code'), col('name', 'Material'), col('category', 'Category'), col('current_stock', 'Current stock', 'qty'),
      col('base_unit', 'Unit'), col('min_stock', 'Minimum', 'qty'), col('status', 'Status', 'status')],
    build: (q) => {
      const f = filters([['m.category_id = ?', q.category_id], ['m.id = ?', q.material_id], [`${STOCK_STATUS_SQL} = ?`, q.stock_status]]);
      return [`SELECT m.code, m.name, c.name AS category, m.current_stock, m.base_unit, m.min_stock, ${STOCK_STATUS_SQL} AS status
        FROM materials m JOIN material_categories c ON c.id = m.category_id WHERE m.is_active = 1 ${f.sql}`, f.params];
    },
    defaultSort: 'name', defaultDir: 'asc',
  },
  'stock-inward': {
    group: 'stock', title: 'Stock inward', filters: ['dates', 'category', 'material', 'supplier'],
    columns: [col('txn_date', 'Date', 'date'), col('txn_no', 'Txn no'), col('txn_type', 'Type'), col('material', 'Material'), col('category', 'Category'),
      col('qty', 'Quantity', 'qty'), col('unit', 'Unit'), col('rate', 'Rate', 'money'), col('value', 'Value', 'money'),
      col('supplier', 'Supplier / department'), col('reference_no', 'Invoice / ref'), col('created_by', 'Created by')],
    sums: ['value'],
    build: (q) => {
      const f = filters([...dateRange('t.txn_date', q), ['t.material_id = ?', q.material_id], ['t.supplier_id = ?', q.supplier_id], ['m.category_id = ?', q.category_id]]);
      return [`SELECT t.txn_date, t.txn_no, CASE t.txn_type WHEN 'PURCHASE' THEN 'Goods received' ELSE 'Return to store' END AS txn_type,
          m.name AS material, c.name AS category, t.entry_qty AS qty, t.entry_unit AS unit,
          t.entry_rate AS rate, t.value_in AS value, COALESCE(s.name, t.issued_to) AS supplier, t.reference_no, u.name AS created_by, t.id
        FROM stock_transactions t JOIN materials m ON m.id = t.material_id JOIN material_categories c ON c.id = m.category_id LEFT JOIN suppliers s ON s.id = t.supplier_id
        JOIN users u ON u.id = t.created_by
        WHERE t.txn_type IN ('INWARD','PURCHASE') AND ${activeStock} ${f.sql}`, f.params];
    },
    defaultSort: 'txn_date',
  },
  'stock-outward': {
    group: 'stock', title: 'Stock outward', filters: ['dates', 'category', 'material'],
    columns: [col('txn_date', 'Date', 'date'), col('txn_no', 'Txn no'), col('material', 'Material'), col('category', 'Category'), col('qty', 'Quantity', 'qty'),
      col('unit', 'Unit'), col('value', 'Value at cost', 'money'), col('issued_to', 'Issued to'), col('purpose', 'Purpose'),
      col('reference_no', 'Reference'), col('created_by', 'Created by')],
    sums: ['value'],
    build: (q) => {
      const f = filters([...dateRange('t.txn_date', q), ['t.material_id = ?', q.material_id], ['m.category_id = ?', q.category_id]]);
      return [`SELECT t.txn_date, t.txn_no, m.name AS material, c.name AS category, t.entry_qty AS qty, t.entry_unit AS unit, t.value_out AS value,
          t.issued_to, t.purpose, t.reference_no, u.name AS created_by, t.id
        FROM stock_transactions t JOIN materials m ON m.id = t.material_id JOIN material_categories c ON c.id = m.category_id JOIN users u ON u.id = t.created_by
        WHERE t.txn_type = 'OUTWARD' AND ${activeStock} ${f.sql}`, f.params];
    },
    defaultSort: 'txn_date',
  },
  'stock-ledger': {
    group: 'stock', title: 'Material-wise stock ledger', filters: ['dates', 'material'], requires: ['material_id'],
    columns: [col('txn_date', 'Date', 'date'), col('txn_no', 'Txn no'), col('txn_type', 'Type'), col('reference_no', 'Reference'),
      col('qty_in', 'Inward', 'qty'), col('qty_out', 'Outward', 'qty'), col('balance', 'Balance', 'qty'),
      col('rate', 'Rate', 'money'), col('value', 'Value', 'money'), col('created_by', 'Created by')],
    sums: ['qty_in', 'qty_out'],
    build: (q) => [`SELECT * FROM (
        SELECT t.id, t.txn_date, t.txn_no, t.txn_type, COALESCE(p.purchase_no, t.reference_no) AS reference_no, t.qty_in, t.qty_out,
               SUM(t.qty_in - t.qty_out) OVER (ORDER BY t.txn_date, t.id) AS balance, t.entry_rate AS rate,
               t.value_in + t.value_out AS value, u.name AS created_by
        FROM stock_transactions t JOIN users u ON u.id = t.created_by LEFT JOIN purchases p ON p.id = t.purchase_id
        WHERE t.material_id = ?) l WHERE txn_date BETWEEN ? AND ?`, [q.material_id, q.from || '1900-01-01', q.to || '9999-12-31']],
    defaultSort: 'id', defaultDir: 'asc',
  },
  'low-stock': {
    group: 'stock', title: 'Low stock', filters: ['category'],
    columns: [col('code', 'Code'), col('name', 'Material'), col('category', 'Category'), col('current_stock', 'Current stock', 'qty'),
      col('min_stock', 'Minimum', 'qty'), col('shortfall', 'Shortfall', 'qty'), col('base_unit', 'Unit'), col('status', 'Status', 'status')],
    build: (q) => {
      const f = filters([['m.category_id = ?', q.category_id]]);
      return [`SELECT m.code, m.name, c.name AS category, m.current_stock, m.min_stock, m.min_stock - m.current_stock AS shortfall,
          m.base_unit, ${STOCK_STATUS_SQL} AS status
        FROM materials m JOIN material_categories c ON c.id = m.category_id
        WHERE m.is_active = 1 AND m.current_stock <= m.min_stock ${f.sql}`, f.params];
    },
    defaultSort: 'shortfall',
  },
  'stock-adjustments': {
    group: 'stock', title: 'Stock adjustments', filters: ['dates', 'category', 'material'],
    columns: [col('adj_date', 'Date', 'date'), col('adjustment_no', 'Adjustment no'), col('material', 'Material'), col('category', 'Category'),
      col('system_stock', 'System stock', 'qty'), col('physical_stock', 'Physical stock', 'qty'), col('difference', 'Difference', 'qty'),
      col('base_unit', 'Unit'), col('value_change', 'Value change', 'money'), col('reason', 'Reason'), col('approved_by', 'Approved by')],
    sums: ['value_change'],
    build: (q) => {
      const f = filters([...dateRange('a.adj_date', q), ['a.material_id = ?', q.material_id], ['m.category_id = ?', q.category_id]]);
      return [`SELECT a.adj_date, a.adjustment_no, m.name AS material, c.name AS category, a.system_stock, a.physical_stock, a.difference, m.base_unit,
          a.value_change, a.reason, u.name AS approved_by, a.id
        FROM stock_adjustments a JOIN materials m ON m.id = a.material_id JOIN material_categories c ON c.id = m.category_id JOIN users u ON u.id = a.approved_by WHERE 1 = 1 ${f.sql}`, f.params];
    },
    defaultSort: 'adj_date',
  },
  'stock-valuation': {
    group: 'stock', title: 'Stock valuation (weighted average)', filters: ['category'],
    columns: [col('code', 'Code'), col('name', 'Material'), col('category', 'Category'), col('current_stock', 'Quantity', 'qty'),
      col('base_unit', 'Unit'), col('avg_cost', 'Average cost', 'money'), col('stock_value', 'Stock value', 'money')],
    sums: ['stock_value'],
    build: (q) => {
      const f = filters([['m.category_id = ?', q.category_id]]);
      return [`SELECT m.code, m.name, c.name AS category, m.current_stock, m.base_unit, m.avg_cost, m.stock_value
        FROM materials m JOIN material_categories c ON c.id = m.category_id WHERE m.is_active = 1 ${f.sql}`, f.params];
    },
    defaultSort: 'stock_value',
  },
  'stock-category': {
    group: 'stock', title: 'Category-wise stock summary', filters: ['dates', 'category'],
    columns: [col('category', 'Category'), col('items', 'Items', 'count'), col('value_in', 'Inward value', 'money'),
      col('value_out', 'Outward value', 'money'), col('stock_value', 'Stock value now', 'money'), col('low_items', 'Items low on stock', 'count')],
    sums: ['items', 'value_in', 'value_out', 'stock_value', 'low_items'],
    build: (q) => {
      // Inward and outward use the same rows as the stock inward and outward reports, so the totals agree.
      const d = filters(dateRange('t.txn_date', q));
      const f = filters([['c.id = ?', q.category_id]]);
      return [`SELECT c.name AS category, COUNT(*) AS items, COALESCE(SUM(mv.value_in), 0) AS value_in,
          COALESCE(SUM(mv.value_out), 0) AS value_out, SUM(m.stock_value) AS stock_value, SUM(m.current_stock <= m.min_stock) AS low_items, c.id
        FROM material_categories c JOIN materials m ON m.category_id = c.id AND m.is_active = 1
        LEFT JOIN (SELECT t.material_id,
            SUM(CASE WHEN t.txn_type IN ('INWARD','PURCHASE') THEN t.value_in ELSE 0 END) AS value_in,
            SUM(CASE WHEN t.txn_type = 'OUTWARD' THEN t.value_out ELSE 0 END) AS value_out
          FROM stock_transactions t WHERE ${activeStock} ${d.sql} GROUP BY t.material_id) mv ON mv.material_id = m.id
        WHERE 1 = 1 ${f.sql} GROUP BY c.id`, [...d.params, ...f.params]];
    },
    defaultSort: 'id', defaultDir: 'asc',
  },
  'stock-movement': {
    group: 'stock', title: 'Date-wise stock movement', filters: ['dates', 'category', 'material'],
    columns: [col('txn_date', 'Date', 'date'), col('material', 'Material'), col('category', 'Category'), col('base_unit', 'Unit'),
      col('qty_in', 'Inward', 'qty'), col('qty_out', 'Outward', 'qty'), col('net', 'Net change', 'qty'),
      col('value_in', 'Inward value', 'money'), col('value_out', 'Outward value', 'money')],
    sums: ['value_in', 'value_out'],
    build: (q) => {
      const f = filters([...dateRange('t.txn_date', q), ['t.material_id = ?', q.material_id], ['m.category_id = ?', q.category_id]]);
      return [`SELECT t.txn_date, m.name AS material, c.name AS category, m.base_unit, SUM(t.qty_in) AS qty_in, SUM(t.qty_out) AS qty_out,
          SUM(t.qty_in - t.qty_out) AS net, SUM(t.value_in) AS value_in, SUM(t.value_out) AS value_out
        FROM stock_transactions t JOIN materials m ON m.id = t.material_id JOIN material_categories c ON c.id = m.category_id WHERE 1 = 1 ${f.sql}
        GROUP BY t.txn_date, m.id`, f.params];
    },
    defaultSort: 'txn_date',
  },

  // ---------- Purchases ----------
  'purchase-daily': {
    group: 'purchase', title: 'Daily purchases', filters: ['dates', 'supplier'],
    columns: [col('purchase_date', 'Date', 'date'), col('invoices', 'Invoices', 'count'), col('taxable', 'Taxable value', 'money'),
      col('gst', 'GST', 'money'), col('grand_total', 'Purchase value', 'money')],
    sums: ['invoices', 'taxable', 'gst', 'grand_total'],
    build: (q) => {
      const f = filters([...dateRange('purchase_date', q), ['supplier_id = ?', q.supplier_id]]);
      return [`SELECT purchase_date, COUNT(*) AS invoices, SUM(subtotal - discount_amount) AS taxable, SUM(gst_amount) AS gst,
          SUM(grand_total) AS grand_total FROM purchases WHERE status <> 'CANCELLED' ${f.sql} GROUP BY purchase_date`, f.params];
    },
    defaultSort: 'purchase_date',
  },
  'purchase-monthly': {
    group: 'purchase', title: 'Monthly purchases', filters: ['dates', 'supplier'],
    columns: [col('month', 'Month'), col('invoices', 'Invoices', 'count'), col('grand_total', 'Purchase value', 'money'),
      col('amount_paid', 'Paid', 'money'), col('balance', 'Balance', 'money')],
    sums: ['invoices', 'grand_total', 'amount_paid', 'balance'],
    build: (q) => {
      const f = filters([...dateRange('purchase_date', q), ['supplier_id = ?', q.supplier_id]]);
      return [`SELECT DATE_FORMAT(purchase_date, '%Y-%m') AS month, COUNT(*) AS invoices, SUM(grand_total) AS grand_total,
          SUM(amount_paid) AS amount_paid, SUM(grand_total - amount_paid) AS balance
        FROM purchases WHERE status <> 'CANCELLED' ${f.sql} GROUP BY month`, f.params];
    },
    defaultSort: 'month',
  },
  'purchase-supplier': {
    group: 'purchase', title: 'Supplier-wise purchases', filters: ['dates', 'supplier'],
    columns: [col('supplier', 'Supplier'), col('invoices', 'Invoices', 'count'), col('grand_total', 'Purchase value', 'money'),
      col('amount_paid', 'Paid', 'money'), col('balance', 'Balance', 'money')],
    sums: ['invoices', 'grand_total', 'amount_paid', 'balance'],
    build: (q) => {
      const f = filters([...dateRange('p.purchase_date', q), ['p.supplier_id = ?', q.supplier_id]]);
      return [`SELECT s.name AS supplier, COUNT(*) AS invoices, SUM(p.grand_total) AS grand_total, SUM(p.amount_paid) AS amount_paid,
          SUM(p.grand_total - p.amount_paid) AS balance
        FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.status <> 'CANCELLED' ${f.sql} GROUP BY s.id`, f.params];
    },
    defaultSort: 'grand_total',
  },
  'purchase-material': {
    group: 'purchase', title: 'Material-wise purchases', filters: ['dates', 'category', 'material', 'supplier'],
    columns: [col('material', 'Material'), col('category', 'Category'), col('unit', 'Unit'), col('quantity', 'Quantity', 'qty'), col('avg_rate', 'Average rate', 'money'),
      col('taxable', 'Taxable value', 'money'), col('gst', 'GST', 'money'), col('total', 'Total', 'money')],
    sums: ['taxable', 'gst', 'total'],
    build: (q) => {
      const f = filters([...dateRange('p.purchase_date', q), ['i.material_id = ?', q.material_id], ['p.supplier_id = ?', q.supplier_id], ['m.category_id = ?', q.category_id]]);
      return [`SELECT m.name AS material, c.name AS category, i.unit, SUM(i.quantity) AS quantity, ROUND(SUM(i.amount) / SUM(i.quantity), 2) AS avg_rate,
          SUM(i.taxable_amount) AS taxable, SUM(i.gst_amount) AS gst, SUM(i.line_total) AS total
        FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id JOIN materials m ON m.id = i.material_id JOIN material_categories c ON c.id = m.category_id
        WHERE p.status <> 'CANCELLED' ${f.sql} GROUP BY m.id, i.unit`, f.params];
    },
    defaultSort: 'total',
  },
  'purchase-unpaid': {
    group: 'purchase', dues: true, title: 'Unpaid purchase invoices', filters: ['dates', 'supplier'],
    columns: [col('purchase_date', 'Date', 'date'), col('purchase_no', 'Purchase no'), col('supplier', 'Supplier'),
      col('supplier_invoice_no', 'Invoice no'), col('grand_total', 'Invoice value', 'money'), col('days', 'Days old', 'count')],
    sums: ['grand_total'],
    build: (q) => invoiceStatusSql('UNPAID', q),
    defaultSort: 'purchase_date', defaultDir: 'asc',
  },
  'purchase-partial': {
    group: 'purchase', dues: true, title: 'Partially paid invoices', filters: ['dates', 'supplier'],
    columns: [col('purchase_date', 'Date', 'date'), col('purchase_no', 'Purchase no'), col('supplier', 'Supplier'),
      col('supplier_invoice_no', 'Invoice no'), col('grand_total', 'Invoice value', 'money'), col('amount_paid', 'Paid', 'money'),
      col('balance', 'Balance', 'money'), col('days', 'Days old', 'count')],
    sums: ['grand_total', 'amount_paid', 'balance'],
    build: (q) => invoiceStatusSql('PARTIAL', q),
    defaultSort: 'purchase_date', defaultDir: 'asc',
  },

  // ---------- Payments ----------
  'payment-daily': periodPayments('payment-daily', 'Daily payments', '%Y-%m-%d', 'Date'),
  'payment-monthly': periodPayments('payment-monthly', 'Monthly payments', '%Y-%m', 'Month'),
  'payment-yearly': periodPayments('payment-yearly', 'Yearly payments', '%Y', 'Year'),
  'payment-supplier': {
    group: 'payment', title: 'Supplier-wise payments', filters: ['dates', 'supplier', 'mode'],
    columns: [col('supplier', 'Supplier'), col('payments', 'Payments', 'count'), col('amount', 'Amount paid', 'money'), col('last_date', 'Last payment', 'date')],
    sums: ['payments', 'amount'],
    build: (q) => {
      const f = paymentFilters(q);
      return [`SELECT s.name AS supplier, COUNT(*) AS payments, SUM(p.amount) AS amount, MAX(p.payment_date) AS last_date
        FROM payments p JOIN suppliers s ON s.id = p.supplier_id WHERE p.status = 'ACTIVE' ${f.sql} GROUP BY s.id`, f.params];
    },
    defaultSort: 'amount',
  },
  'payment-mode': {
    group: 'payment', title: 'Payment mode-wise', filters: ['dates', 'supplier', 'mode'],
    columns: [col('payment_mode', 'Payment mode'), col('payments', 'Payments', 'count'), col('amount', 'Amount', 'money')],
    sums: ['payments', 'amount'],
    build: (q) => {
      const f = paymentFilters(q);
      return [`SELECT p.payment_mode, COUNT(*) AS payments, SUM(p.amount) AS amount
        FROM payments p WHERE p.status = 'ACTIVE' ${f.sql} GROUP BY p.payment_mode`, f.params];
    },
    defaultSort: 'amount',
  },
  'payment-invoice': {
    group: 'payment', title: 'Invoice-wise payment history', filters: ['dates', 'supplier', 'mode'],
    columns: [col('payment_date', 'Date', 'date'), col('payment_no', 'Payment no'), col('supplier', 'Supplier'),
      col('applied_to', 'Invoice'), col('purchase_no', 'Purchase no'), col('payment_mode', 'Mode'), col('amount', 'Amount applied', 'money'),
      col('reference_no', 'Reference')],
    sums: ['amount'],
    build: (q) => {
      const f = paymentFilters(q);
      return [`SELECT p.payment_date, p.payment_no, s.name AS supplier,
          COALESCE(pu.supplier_invoice_no, 'Opening balance') AS applied_to, pu.purchase_no, p.payment_mode, a.amount, p.reference_no, a.id
        FROM payment_allocations a JOIN payments p ON p.id = a.payment_id JOIN suppliers s ON s.id = p.supplier_id
        LEFT JOIN purchases pu ON pu.id = a.purchase_id WHERE p.status = 'ACTIVE' ${f.sql}`, f.params];
    },
    defaultSort: 'payment_date',
  },
  'supplier-outstanding': {
    group: 'payment', title: 'Supplier outstanding', filters: ['supplier'],
    columns: [col('name', 'Supplier'), col('opening_balance', 'Opening balance', 'money'), col('total_purchases', 'Purchases', 'money'),
      col('total_paid', 'Paid', 'money'), col('outstanding', 'Outstanding', 'money'), col('last_payment_date', 'Last payment', 'date'),
      col('payment_status', 'Status', 'status')],
    sums: ['opening_balance', 'total_purchases', 'total_paid', 'outstanding'],
    build: (q) => {
      const f = filters([['o.id = ?', q.supplier_id]]);
      return [`SELECT * FROM (${OUTSTANDING_SQL}) o WHERE (o.outstanding <> 0 OR o.total_purchases > 0) ${f.sql}`, f.params];
    },
    defaultSort: 'outstanding',
  },
  'opening-balances': {
    group: 'payment', title: 'Opening balances', filters: ['supplier'],
    columns: [col('supplier', 'Supplier'), col('as_of_date', 'As of', 'date'), col('amount', 'Opening balance', 'money'),
      col('paid_amount', 'Paid against it', 'money'), col('balance', 'Still due', 'money')],
    sums: ['amount', 'paid_amount', 'balance'],
    build: (q) => {
      const f = filters([['ob.supplier_id = ?', q.supplier_id]]);
      return [`SELECT s.name AS supplier, ob.as_of_date, ob.amount, ob.paid_amount, ob.amount - ob.paid_amount AS balance
        FROM supplier_opening_balances ob JOIN suppliers s ON s.id = ob.supplier_id WHERE 1 = 1 ${f.sql}`, f.params];
    },
    defaultSort: 'balance',
  },

  // ---------- Billets (cancelled entries never count) ----------
  'billet-daily': {
    group: 'stock', title: 'Billets made and out, day-wise', filters: ['dates'],
    columns: billetColumns(col('day', 'Date', 'date')),
    sums: ['made_mt', 'made_pcs', 'out_mt', 'out_pcs'],
    build: (q) => billetSql('e.entry_date', 'day', q),
    defaultSort: 'day',
  },
  'billet-monthly': {
    group: 'stock', title: 'Billets made and out, month-wise', filters: ['dates'],
    columns: billetColumns(col('month', 'Month')),
    sums: ['made_mt', 'made_pcs', 'out_mt', 'out_pcs'],
    build: (q) => billetSql("DATE_FORMAT(e.entry_date, '%Y-%m')", 'month', q),
    defaultSort: 'month',
  },

  // ---------- Expenses (cancelled expenses never count) ----------
  'expense-type': {
    group: 'expense', title: 'Expense type-wise', filters: ['dates', 'expense_type', 'mode'],
    columns: [col('expense_type', 'Expense type'), col('entries', 'Entries', 'count'), col('amount', 'Amount', 'money')],
    sums: ['entries', 'amount'],
    build: (q) => {
      const f = expenseFilters(q);
      return [`SELECT e.expense_type, COUNT(*) AS entries, SUM(e.amount) AS amount
        FROM expenses e WHERE e.status = 'ACTIVE' ${f.sql} GROUP BY e.expense_type`, f.params];
    },
    defaultSort: 'amount',
  },
  'expense-monthly': {
    group: 'expense', title: 'Monthly expenses', filters: ['dates', 'expense_type', 'mode'],
    columns: [col('month', 'Month'), col('entries', 'Entries', 'count'), col('amount', 'Amount', 'money')],
    sums: ['entries', 'amount'],
    build: (q) => {
      const f = expenseFilters(q);
      return [`SELECT DATE_FORMAT(e.expense_date, '%Y-%m') AS month, COUNT(*) AS entries, SUM(e.amount) AS amount
        FROM expenses e WHERE e.status = 'ACTIVE' ${f.sql} GROUP BY month`, f.params];
    },
    defaultSort: 'month',
  },
  'expense-list': {
    group: 'expense', title: 'Expense register', filters: ['dates', 'expense_type', 'mode'],
    columns: [col('expense_date', 'Date', 'date'), col('expense_no', 'Expense no'), col('expense_type', 'Expense type'),
      col('paid_to', 'Paid to'), col('payment_mode', 'Paid by'), col('reference_no', 'Bill / voucher'), col('notes', 'Note'),
      col('amount', 'Amount', 'money'), col('entered_by', 'Entered by')],
    sums: ['amount'],
    build: (q) => {
      const f = expenseFilters(q);
      return [`SELECT e.expense_date, e.expense_no, e.expense_type, e.paid_to, e.payment_mode, e.reference_no, e.notes, e.amount,
          u.name AS entered_by, e.id
        FROM expenses e JOIN users u ON u.id = e.created_by WHERE e.status = 'ACTIVE' ${f.sql}`, f.params];
    },
    defaultSort: 'expense_date',
  },
};

function billetColumns(first) {
  return [first, col('size', 'Size'), col('made_mt', 'Made (MT)', 'qty'), col('made_pcs', 'Made (pcs)', 'count'),
    col('out_mt', 'Out (MT)', 'qty'), col('out_pcs', 'Out (pcs)', 'count')];
}
function billetSql(period, as, q) {
  const f = filters(dateRange('e.entry_date', q));
  return [`SELECT ${period} AS ${as}, s.name AS size,
      SUM(CASE WHEN e.entry_type = 'MADE' THEN e.weight_mt ELSE 0 END) AS made_mt,
      SUM(CASE WHEN e.entry_type = 'MADE' THEN e.pieces ELSE 0 END) AS made_pcs,
      SUM(CASE WHEN e.entry_type = 'OUT' THEN e.weight_mt ELSE 0 END) AS out_mt,
      SUM(CASE WHEN e.entry_type = 'OUT' THEN e.pieces ELSE 0 END) AS out_pcs
    FROM billet_entries e JOIN billet_sizes s ON s.id = e.size_id
    WHERE e.status = 'ACTIVE' AND e.entry_type IN ('MADE', 'OUT') ${f.sql}
    GROUP BY ${as}, s.name`, f.params];
}

function expenseFilters(q) {
  return filters([...dateRange('e.expense_date', q), ['e.expense_type = ?', q.expense_type], ['e.payment_mode = ?', q.payment_mode]]);
}

function invoiceStatusSql(status, q) {
  const f = filters([...dateRange('p.purchase_date', q), ['p.supplier_id = ?', q.supplier_id]]);
  return [`SELECT p.purchase_date, p.purchase_no, s.name AS supplier, p.supplier_invoice_no, p.grand_total, p.amount_paid,
      p.grand_total - p.amount_paid AS balance, DATEDIFF(CURDATE(), p.purchase_date) AS days
    FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.status = '${status}' ${f.sql}`, f.params];
}

function paymentFilters(q) {
  return filters([...dateRange('p.payment_date', q), ['p.supplier_id = ?', q.supplier_id], ['p.payment_mode = ?', q.payment_mode]]);
}

function periodPayments(key, title, fmt, label) {
  return {
    group: 'payment', title, filters: ['dates', 'supplier', 'mode'],
    columns: [col('period', label), col('payments', 'Payments', 'count'), col('amount', 'Amount paid', 'money')],
    sums: ['payments', 'amount'],
    build: (q) => {
      const f = paymentFilters(q);
      return [`SELECT DATE_FORMAT(p.payment_date, '${fmt}') AS period, COUNT(*) AS payments, SUM(p.amount) AS amount
        FROM payments p WHERE p.status = 'ACTIVE' ${f.sql} GROUP BY period`, f.params];
    },
    defaultSort: 'period',
  };
}

const PERM = { stock: 'reports.stock', purchase: 'reports.purchase', payment: 'reports.payment', expense: 'reports.expense' };

// Paid and balance figures are payment information: without payments.view they are left out.
const DUE_COLS = ['amount_paid', 'balance', 'total_paid', 'outstanding'];
const allowed = (user, r) => can(user.role, PERM[r.group]) && (!r.dues || can(user.role, 'payments.view'));
function visible(user, r) {
  if (can(user.role, 'payments.view')) return { columns: r.columns, sums: r.sums || [] };
  return { columns: r.columns.filter((c) => !DUE_COLS.includes(c.key)), sums: (r.sums || []).filter((k) => !DUE_COLS.includes(k)) };
}

export function catalog(user) {
  return Object.entries(REPORTS)
    .filter(([, r]) => allowed(user, r))
    .map(([key, r]) => ({ key, group: r.group, title: r.title, filters: r.filters, ...visible(user, r) }));
}

export async function runReport(key, q, user) {
  const r = REPORTS[key];
  if (!r) throw new HttpError(404, 'Report not found');
  if (!allowed(user, r)) throw new HttpError(403, 'You do not have permission for this report');
  const { columns, sums } = visible(user, r);
  for (const field of r.requires || []) if (!q[field]) throw new HttpError(400, 'Choose a material to see its ledger');
  const [sql, params] = r.build(q);
  const textCols = columns.filter((c) => ['text', 'status'].includes(c.type)).map((c) => c.key);
  const page = await queryPage(sql, params, q, {
    sortable: [...columns.map((c) => c.key), 'id'], search: textCols, sums,
    defaultSort: r.defaultSort, defaultDir: r.defaultDir,
  });
  if (columns !== r.columns) {
    const keep = new Set([...columns.map((c) => c.key), 'id']);
    page.rows = page.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => keep.has(k))));
  }
  return { key, title: r.title, columns, ...page };
}
