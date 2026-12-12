// End-to-end check of the acceptance criteria against a throwaway database (steel_plant_test).
// Needs MySQL running and DB_ROOT_USER / DB_ROOT_PASSWORD in .env.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// The test runs as the MySQL admin on its own database, so it never touches real data.
dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });
process.env.DB_NAME = 'steel_plant_test';
process.env.DB_USER = process.env.DB_ROOT_USER || 'root';
process.env.DB_PASSWORD = process.env.DB_ROOT_PASSWORD || '';
// Uploaded bill files go to a throwaway folder, never the real uploads folder.
const uploadDir = (await import('node:path')).join((await import('node:os')).tmpdir(), `spm-test-uploads-${process.pid}`);
process.env.UPLOAD_DIR = uploadDir;
process.env.BACKUP_DIR = `${uploadDir}-backups`;

let server, base, pool;
const tokens = {};
const ids = {};

async function api(method, path, body, who = 'admin') {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(who && { Authorization: `Bearer ${tokens[who]}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const ok = async (...args) => {
  const r = await api(...args);
  assert.ok(r.status < 300, `${args[0]} ${args[1]} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const material = async (id) => (await ok('GET', '/materials?all=1')).rows.find((m) => m.id === id);

before(async () => {
  const mysql = (await import('mysql2/promise')).default;
  const bcrypt = (await import('bcryptjs')).default;
  const schema = (await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8')).replaceAll('steel_plant', 'steel_plant_test');
  const c = await mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, multipleStatements: true });
  await c.query(schema);
  const hash = await bcrypt.hash('password123', 4);
  for (const [u, role] of [['admin', 'ADMIN'], ['store', 'WORKER'], ['accounts', 'MANAGER'], ['manager', 'MANAGER']]) {
    await c.query('INSERT INTO steel_plant_test.users (name, username, password_hash, role) VALUES (?, ?, ?, ?)', [u, u, hash, role]);
  }
  await c.end();

  const { app } = await import('../src/app.js');
  ({ pool } = await import('../src/config/db.js'));
  server = app.listen(0);
  base = `http://localhost:${server.address().port}/api`;
  for (const u of ['admin', 'store', 'accounts', 'manager']) {
    tokens[u] = (await ok('POST', '/auth/login', { username: u, password: 'password123' }, null)).token;
  }
});

after(async () => {
  server?.close();
  await pool?.end();
  await (await import('node:fs/promises')).rm(uploadDir, { recursive: true, force: true });
  await (await import('node:fs/promises')).rm(process.env.BACKUP_DIR, { recursive: true, force: true });
});

test('login rejects a wrong password and missing tokens', async () => {
  assert.equal((await api('POST', '/auth/login', { username: 'admin', password: 'nope' }, null)).status, 401);
  assert.equal((await api('GET', '/materials', null, null)).status, 401);
});

test('roles are enforced on the API', async () => {
  assert.equal((await api('POST', '/payments', {}, 'store')).status, 403);
  assert.equal((await api('GET', '/users', null, 'manager')).status, 403);
  assert.equal((await api('GET', '/reports/payment-daily', null, 'store')).status, 403);
  assert.equal((await api('GET', '/payments', null, 'store')).status, 403);
  assert.equal((await api('POST', '/stock/transactions/1/cancel', { reason: 'Testing roles' }, 'store')).status, 403);
  assert.equal((await api('POST', '/users', { name: 'Old role', username: 'oldrole', role: 'ACCOUNTANT', password: 'password123' })).status, 400);
});

test('material with opening stock writes one opening ledger row', async () => {
  ids.supplier = (await ok('POST', '/suppliers', { name: 'Shree Metals', opening_balance: '10000', opening_date: '2026-04-01' })).id;
  ids.scrap = (await ok('POST', '/materials', {
    name: 'Scrap', category_id: 1, base_unit: 'MT', opening_stock: '10', opening_date: '2026-11-30', min_stock: '12', default_rate: '30000',
  })).id;
  const m = await material(ids.scrap);
  assert.equal(m.current_stock, '10.0000');
  assert.equal(m.stock_value, '300000.00');
  assert.equal(m.stock_status, 'Low stock');
  assert.equal((await api('POST', '/materials', { name: 'Scrap', category_id: 1, base_unit: 'MT' })).status, 409);
});

test('purchase posts stock once, converts KG to MT and computes totals on the server', async () => {
  const requestId = randomUUID();
  const body = {
    purchase_date: '2026-12-01', supplier_id: ids.supplier, supplier_invoice_no: 'SM/101', other_charges: '500', request_id: requestId,
    items: [
      { material_id: ids.scrap, quantity: '5', unit: 'MT', rate: '36000', gst_percent: '18' },
      { material_id: ids.scrap, quantity: '2000', unit: 'KG', rate: '36', gst_percent: '18' },
    ],
    grand_total: '1', // ignored: the server calculates totals
  };
  const p = await ok('POST', '/purchases', body);
  ids.purchase = p.id;
  assert.equal(p.grand_total, '297860.00');

  const again = await ok('POST', '/purchases', body); // double click
  assert.equal(again.duplicate, true);
  const sameInvoice = await api('POST', '/purchases', { ...body, request_id: randomUUID() });
  assert.equal(sameInvoice.status, 409);

  const m = await material(ids.scrap);
  assert.equal(m.current_stock, '17.0000');
  assert.equal(m.stock_value, '552000.00');
  assert.equal(m.avg_cost, '32470.5882');
});

test('outward uses weighted average cost and blocks negative stock', async () => {
  const out = await ok('POST', '/stock/outward', {
    txn_date: '2026-12-02', material_id: ids.scrap, quantity: '7', unit: 'MT', issued_to: 'Melting Shop', request_id: randomUUID(),
  }, 'store');
  assert.equal(out.value, '227294.12');
  const tooMuch = await api('POST', '/stock/outward', { txn_date: '2026-12-02', material_id: ids.scrap, quantity: '11', unit: 'MT', issued_to: 'CCM' }, 'store');
  assert.equal(tooMuch.status, 400);
  assert.match(tooMuch.body.message, /Not enough stock of Scrap\. Available: 10 MT/);
  const wrongUnit = await api('POST', '/stock/outward', { txn_date: '2026-12-02', material_id: ids.scrap, quantity: '1', unit: 'Litre', issued_to: 'CCM' }, 'store');
  assert.equal(wrongUnit.status, 400);
});

test('parallel outwards cannot both take the last stock', async () => {
  const req = () => api('POST', '/stock/outward', { txn_date: '2026-12-02', material_id: ids.scrap, quantity: '6', unit: 'MT', issued_to: 'CCM' }, 'store');
  const results = await Promise.all([req(), req()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 400]);
  assert.equal((await material(ids.scrap)).current_stock, '4.0000');
});

test('adjustment keeps the original balance and needs an approver', async () => {
  const bad = await api('POST', '/stock/adjustments', { adj_date: '2026-12-03', material_id: ids.scrap, physical_stock: '3.5', reason: 'Physical count', approved_by: 2 }, 'store');
  assert.equal(bad.status, 400); // user 2 is a storekeeper
  await ok('POST', '/stock/adjustments', { adj_date: '2026-12-03', material_id: ids.scrap, physical_stock: '3.5', reason: 'Physical count at month end', approved_by: 4 }, 'store');
  const adj = (await ok('GET', '/stock/adjustments')).rows[0];
  assert.equal(adj.system_stock, '4.0000');
  assert.equal(adj.difference, '-0.5000');
});

test('ledger and current stock agree', async () => {
  const l = await ok('GET', `/stock/ledger/${ids.scrap}`);
  const last = l.rows.at(-1);
  assert.equal(Number(last.running_qty), Number(l.material.current_stock));
  assert.equal(Number(last.running_value).toFixed(2), l.material.stock_value);
  const filtered = await ok('GET', `/stock/ledger/${ids.scrap}?from=2026-12-02`);
  assert.equal(Number(filtered.opening.qty), 17);
});

test('payments: partial, over-payment, duplicate, opening balance, cancellation', async () => {
  const pay = (allocations, extra = {}) => api('POST', '/payments', {
    payment_date: '2026-12-05', supplier_id: ids.supplier, payment_mode: 'Bank Transfer', allocations, ...extra,
  }, 'accounts');

  const rid = randomUUID();
  const first = await pay([{ purchase_id: ids.purchase, amount: '100000' }], { request_id: rid });
  assert.equal(first.status, 201);
  assert.equal((await pay([{ purchase_id: ids.purchase, amount: '100000' }], { request_id: rid })).body.duplicate, true);
  let p = await ok('GET', `/purchases/${ids.purchase}`);
  assert.equal(p.status, 'PARTIAL');
  assert.equal(p.balance, '197860.00');

  const over = await pay([{ purchase_id: ids.purchase, amount: '197860.01' }]);
  assert.equal(over.status, 400);
  assert.equal((await pay([{ purchase_id: ids.purchase, amount: '1' }], { payment_mode: 'Cheque' })).status, 400); // cheque no missing

  const second = await pay([{ purchase_id: ids.purchase, amount: '197860' }, { opening_balance: true, amount: '10000' }]);
  assert.equal(second.status, 201);
  assert.equal(second.body.amount, '207860.00');
  p = await ok('GET', `/purchases/${ids.purchase}`);
  assert.equal(p.status, 'PAID');

  let out = (await ok('GET', '/suppliers/outstanding')).rows.find((r) => r.id === ids.supplier);
  assert.equal(out.outstanding, '0.00');
  assert.equal(out.total_purchases, '297860.00'); // opening balance is not a purchase
  assert.equal(out.total_paid, '307860.00');

  assert.equal((await api('POST', `/payments/${first.body.id}/cancel`, { reason: 'Wrong bank' }, 'accounts')).status, 403);
  await ok('POST', `/payments/${first.body.id}/cancel`, { reason: 'Entered against wrong bank' });
  p = await ok('GET', `/purchases/${ids.purchase}`);
  assert.equal(p.status, 'PARTIAL');
  out = (await ok('GET', '/suppliers/outstanding')).rows.find((r) => r.id === ids.supplier);
  assert.equal(out.outstanding, '100000.00');
  const history = await ok('GET', '/payments?all=1');
  assert.equal(history.rows.length, 2); // cancelled payment is kept for audit
});

test('dashboard figures match report totals', async () => {
  const d = await ok('GET', '/dashboard');
  const purchases = await ok('GET', '/reports/purchase-supplier?all=1');
  const outstanding = await ok('GET', '/reports/supplier-outstanding?all=1');
  const valuation = await ok('GET', '/reports/stock-valuation?all=1');
  assert.equal(d.payments.total_purchases, purchases.totals.grand_total);
  assert.equal(d.payments.outstanding, outstanding.totals.outstanding);
  assert.equal(d.stock.stock_value, valuation.totals.stock_value);
  assert.equal(d.payments.total_paid, (await ok('GET', '/reports/payment-supplier?all=1')).totals.amount);
});

test('category summary agrees with the stock reports, and lists filter by category', async () => {
  const byCategory = await ok('GET', '/reports/stock-category?all=1');
  assert.equal(byCategory.totals.stock_value, (await ok('GET', '/reports/stock-valuation?all=1')).totals.stock_value);
  assert.equal(byCategory.totals.value_in, (await ok('GET', '/reports/stock-inward?all=1')).totals.value);
  assert.equal(byCategory.totals.value_out, (await ok('GET', '/reports/stock-outward?all=1')).totals.value);

  const outward = await ok('GET', '/stock/outward?category_id=1');
  assert.ok(outward.rows.length > 0 && outward.rows.every((r) => r.category === outward.rows[0].category));
  assert.equal((await ok('GET', '/stock/outward?category_id=999999')).rows.length, 0);
});

test('stock in and out page lists exactly the inward and outward entries', async () => {
  const [all, ins, outs, inward, outward] = await Promise.all(['/stock/entries', '/stock/entries?type=IN', '/stock/entries?type=OUT',
    '/stock/inward', '/stock/outward'].map((u) => ok('GET', `${u}${u.includes('?') ? '&' : '?'}all=1`)));
  assert.equal(ins.total, inward.total);
  assert.equal(outs.total, outward.total);
  assert.equal(all.total, inward.total + outward.total);
  assert.ok(outs.rows.every((r) => r.txn_type === 'OUTWARD'));
});

test('purchase cancellation: blocked by payments, then by issued stock, else reverses stock', async () => {
  assert.match((await api('POST', `/purchases/${ids.purchase}/cancel`, { reason: 'Duplicate bill' })).body.message, /Cancel those payments first/);
  for (const pay of (await ok('GET', '/payments?all=1&status=ACTIVE')).rows) {
    await ok('POST', `/payments/${pay.id}/cancel`, { reason: 'Reversing for test' });
  }
  assert.equal((await ok('GET', `/purchases/${ids.purchase}`)).status, 'UNPAID');

  // 7 MT came in on this purchase but only 3.5 MT is left, so the reversal must fail and change nothing.
  const blocked = await api('POST', `/purchases/${ids.purchase}/cancel`, { reason: 'Duplicate bill' });
  assert.match(blocked.body.message, /Not enough stock/);
  assert.equal((await material(ids.scrap)).current_stock, '3.5000');

  const small = await ok('POST', '/purchases', {
    purchase_date: '2026-12-06', supplier_id: ids.supplier, supplier_invoice_no: 'SM/102',
    items: [{ material_id: ids.scrap, quantity: '1', unit: 'MT', rate: '40000' }],
  });
  await ok('POST', `/purchases/${small.id}/cancel`, { reason: 'Entered twice by mistake' });
  const m = await material(ids.scrap);
  assert.equal(m.current_stock, '3.5000');
  assert.equal((await ok('GET', `/purchases/${small.id}`)).status, 'CANCELLED');
  const l = await ok('GET', `/stock/ledger/${ids.scrap}`);
  assert.equal(Number(l.rows.at(-1).running_value).toFixed(2), m.stock_value);
});

test('every report runs and pages', async () => {
  const catalog = await ok('GET', '/reports');
  assert.equal(catalog.length, 28);
  for (const r of catalog) {
    const res = await ok('GET', `/reports/${r.key}?material_id=${ids.scrap}&from=2026-01-01&to=2026-12-31&pageSize=5&search=a`);
    assert.ok(Array.isArray(res.rows), r.key);
  }
  const workerReports = await ok('GET', '/reports', null, 'store');
  assert.equal(workerReports.some((r) => ['payment', 'expense'].includes(r.group)), false);
});

test('return to store comes back at average cost and can never carry a supplier or rate', async () => {
  const D = await import('../src/utils/decimal.js');
  const before = await material(ids.scrap);
  const r = await ok('POST', '/stock/inward', {
    txn_date: '2026-12-02', material_id: ids.scrap, quantity: '500', unit: 'KG', returned_from: 'Melting Shop',
    supplier_id: 1, rate: '99999', request_id: randomUUID(),
  }, 'store');
  const after = await material(ids.scrap);
  const row = (await ok('GET', '/stock/entries?type=IN&all=1')).rows.find((t) => t.id === r.id);
  assert.equal(row.txn_type, 'INWARD');
  assert.equal(row.supplier_name, null);
  assert.equal(row.entry_rate, null);
  assert.equal(row.issued_to, 'Melting Shop');
  assert.equal(row.value_in, D.fmtMoney(D.mul(D.parse('0.5', D.QTY), D.QTY, D.parse(before.avg_cost, D.COST), D.COST, D.MONEY)));
  assert.equal(D.parse(after.current_stock, D.QTY) - D.parse(before.current_stock, D.QTY), D.parse('0.5', D.QTY));
  assert.equal((await api('POST', '/stock/inward', { txn_date: '2026-12-02', material_id: ids.scrap, quantity: '1', unit: 'MT' }, 'store')).status, 400);
});

test('goods received form gets the last bill unit, rate and GST for a material', async () => {
  const opts = await ok('GET', '/materials/options', null, 'store');
  const scrap = opts.find((m) => m.id === ids.scrap);
  const last = (await ok('GET', `/reports/purchase-material?material_id=${ids.scrap}&all=1`)).rows;
  assert.ok(last.length > 0);
  assert.ok(['KG', 'MT'].includes(scrap.last_unit));
  assert.ok(Number(scrap.last_rate) > 0);
  assert.ok(scrap.last_gst_percent != null);
});

test('expenses: worker adds, duplicates and bad types refused, only a manager cancels, totals skip cancelled', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const base = { expense_date: day, payment_mode: 'Cash', paid_to: 'GEB', reference_no: 'BILL-77' };
  const requestId = randomUUID();
  const power = await ok('POST', '/expenses', { ...base, expense_type: 'Electricity', amount: '125000.50', request_id: requestId }, 'store');
  assert.match(power.expense_no, /^EXP-\d{4}-\d{5}$/);
  const again = await ok('POST', '/expenses', { ...base, expense_type: 'Electricity', amount: '125000.50', request_id: requestId }, 'store');
  assert.equal(again.duplicate, true);
  assert.equal(again.id, power.id);

  assert.equal((await api('POST', '/expenses', { ...base, expense_type: 'Party', amount: '10' }, 'store')).status, 400);
  assert.match((await api('POST', '/expenses', { ...base, expense_type: 'Other expense', amount: '10' }, 'store')).body.message, /what this expense was for/);
  assert.equal((await api('POST', '/expenses', { ...base, expense_type: 'Water', amount: '0' }, 'store')).status, 400);
  assert.equal((await api('POST', '/expenses', { ...base, expense_type: 'Water', amount: '10', expense_date: '2099-01-01' }, 'store')).status, 400);
  assert.equal((await api('POST', '/expenses', { ...base, expense_type: 'Water', amount: '10', payment_mode: 'Gold' }, 'store')).status, 400);

  const other = await ok('POST', '/expenses', { ...base, expense_type: 'Other expense', amount: '2499.50', notes: 'Weighbridge calibration' }, 'store');
  const wrong = await ok('POST', '/expenses', { ...base, expense_type: 'Water', amount: '999' }, 'store');
  assert.equal((await api('POST', `/expenses/${wrong.id}/cancel`, { reason: 'Entered twice' }, 'store')).status, 403);
  await ok('POST', `/expenses/${wrong.id}/cancel`, { reason: 'Entered twice' }, 'manager');
  assert.equal((await api('POST', `/expenses/${wrong.id}/cancel`, { reason: 'Entered twice' }, 'manager')).status, 400);

  const list = await ok('GET', `/expenses?from=${day}&to=${day}&all=1`, null, 'store');
  assert.equal(list.total, 3);
  assert.equal(list.totals.amount, '127500.00');
  const byType = await ok('GET', `/reports/expense-type?from=${day}&to=${day}&all=1`, null, 'manager');
  assert.equal(byType.totals.amount, '127500.00');
  assert.equal((await ok('GET', '/dashboard', null, 'manager')).expenses.this_month, '127500.00');
  assert.equal((await ok('GET', '/dashboard', null, 'store')).expenses, undefined);
  assert.equal((await api('GET', '/reports/expense-type', null, 'store')).status, 403);
  assert.ok(other.id);
});

test('labour salary: daily and monthly pay, advances cut once, one salary per month, workers kept out', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const month = day.slice(0, 7);
  const prev = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  const dim = new Date(Date.UTC(Number(prev.slice(0, 4)), Number(prev.slice(5, 7)), 0)).getUTCDate();

  assert.equal((await api('GET', '/labourers', null, 'store')).status, 403);
  assert.equal((await api('POST', '/labour/advances', {}, 'store')).status, 403);

  const raju = await ok('POST', '/labourers', { name: 'Raju Furnace Helper', work: 'Furnace helper', pay_type: 'DAILY', rate: '650' }, 'manager');
  const mohan = await ok('POST', '/labourers', { name: 'Mohan Crane Operator', work: 'Crane', pay_type: 'MONTHLY', rate: '18000' }, 'manager');
  assert.equal((await api('POST', '/labourers', { name: 'Raju Furnace Helper', pay_type: 'DAILY', rate: '1' }, 'manager')).status, 409);

  const pay = { pay_date: day, payment_mode: 'Cash' };
  const rid = randomUUID();
  const adv = await ok('POST', '/labour/advances', { ...pay, labourer_id: raju.id, amount: '3000', request_id: rid }, 'manager');
  assert.match(adv.entry_no, /^ADV-\d{4}-\d{5}$/);
  assert.equal((await ok('POST', '/labour/advances', { ...pay, labourer_id: raju.id, amount: '3000', request_id: rid }, 'manager')).duplicate, true);

  // Daily: 650 x 25.5 days = 16575; extra 500; cut 2000 -> paid 15075
  assert.match((await api('POST', '/labour/salaries', { ...pay, labourer_id: raju.id, salary_month: prev, days_worked: '25.5', advance_cut: '3500' }, 'manager')).body.message, /pending advance/);
  const sal = await ok('POST', '/labour/salaries', { ...pay, labourer_id: raju.id, salary_month: prev, days_worked: '25.5', extra: '500', advance_cut: '2000' }, 'manager');
  assert.equal(sal.earned, '16575.00');
  assert.equal(sal.amount, '15075.00');
  assert.equal((await api('POST', '/labour/salaries', { ...pay, labourer_id: raju.id, salary_month: prev, days_worked: '1' }, 'manager')).status, 409);
  assert.equal((await api('POST', '/labour/salaries', { ...pay, labourer_id: raju.id, salary_month: '2099-01', days_worked: '1' }, 'manager')).status, 400);
  assert.equal((await api('POST', '/labour/salaries', { ...pay, labourer_id: mohan.id, salary_month: prev, days_worked: String(dim + 1) }, 'manager')).status, 400);

  // Monthly: a full month is exactly the salary; part of a month is pro rata
  const full = await ok('POST', '/labour/salaries', { ...pay, labourer_id: mohan.id, salary_month: prev, days_worked: String(dim) }, 'manager');
  assert.equal(full.earned, '18000.00');
  const part = await ok('POST', '/labour/salaries', { ...pay, labourer_id: mohan.id, salary_month: month, days_worked: '15' }, 'manager');
  const dimNow = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  assert.equal(part.earned, (Math.round(18000 * 15 / dimNow * 100) / 100).toFixed(2));

  // The advance was partly cut, so it cannot be cancelled until the salary is cancelled
  assert.match((await api('POST', `/labour/payments/${adv.id}/cancel`, { reason: 'Wrong person' }, 'manager')).body.message, /already been cut/);
  let raw = (await ok('GET', '/labourers?all=1', null, 'manager')).rows.find((l) => l.id === raju.id);
  assert.equal(raw.pending_advance, '1000.00');
  await ok('POST', `/labour/payments/${sal.id}/cancel`, { reason: 'Days were wrong' }, 'manager');
  raw = (await ok('GET', '/labourers?all=1', null, 'manager')).rows.find((l) => l.id === raju.id);
  assert.equal(raw.pending_advance, '3000.00');
  await ok('POST', `/labour/payments/${adv.id}/cancel`, { reason: 'Wrong person' }, 'manager');

  const list = await ok('GET', '/labour/payments?all=1', null, 'manager');
  assert.equal(list.total, 4);
  assert.equal(list.totals.amount, (18000 + Number(part.amount)).toFixed(2));
});

test('expense types: anyone entering expenses adds one, only a manager deactivates, then it is refused', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const added = await ok('POST', '/expense-types', { name: 'Security' }, 'store');
  assert.equal((await api('POST', '/expense-types', { name: 'security' }, 'store')).status, 409);
  assert.equal((await api('POST', '/expense-types', { name: 'Other expense' }, 'store')).status, 400);
  const e = { expense_date: day, expense_type: 'Security', amount: '8000', payment_mode: 'Cash' };
  await ok('POST', '/expenses', e, 'store');
  assert.equal((await api('PUT', `/expense-types/${added.id}`, { name: 'Security', is_active: false }, 'store')).status, 403);
  await ok('PUT', `/expense-types/${added.id}`, { name: 'Security', is_active: false }, 'manager');
  assert.equal((await api('POST', '/expenses', e, 'store')).status, 400);
  const types = await ok('GET', '/expense-types', null, 'store');
  assert.equal(types.find((t) => t.name === 'Security').expense_count, 1);
  // Adding the same name again brings the old type back instead of a duplicate
  assert.equal((await ok('POST', '/expense-types', { name: 'SECURITY' }, 'store')).id, added.id);
});

test('bill files: photo or PDF checked by content, served back, only a manager removes', async () => {
  const [p] = (await ok('GET', '/purchases?all=1')).rows;
  const send = (body, type, who = 'store', name = 'bill photo.jpg') => fetch(`${base}/purchases/${p.id}/files`, {
    method: 'POST', body, headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(name), Authorization: `Bearer ${tokens[who]}` },
  });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
  const r = await send(jpeg, 'image/jpeg');
  assert.equal(r.status, 201);
  const saved = await r.json();
  assert.equal(saved.file_name, 'bill photo.jpg');

  // A text file renamed to .pdf, and an unknown content type, are refused
  assert.equal((await send(Buffer.from('hello, not a pdf'), 'application/pdf', 'store', 'x.pdf')).status, 400);
  assert.equal((await send(Buffer.from('<svg/>'), 'image/svg+xml')).status, 400);
  assert.equal((await send(Buffer.alloc(11 * 1024 * 1024), 'image/jpeg')).status, 413);
  const pdf = await send(Buffer.from('%PDF-1.4 test'), 'application/pdf', 'store', '../../etc/passwd.pdf');
  assert.equal((await pdf.json()).file_name.includes('/'), false);

  const list = await ok('GET', `/purchases/${p.id}/files`, null, 'store');
  assert.equal(list.length, 2);
  const got = await fetch(`${base}/purchases/${p.id}/files/${saved.id}`, { headers: { Authorization: `Bearer ${tokens.store}` } });
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(jpeg));
  assert.equal((await fetch(`${base}/purchases/${p.id}/files/${saved.id}`)).status, 401);
  assert.equal((await api('GET', `/purchases/${p.id + 999}/files/${saved.id}`, null, 'store')).status, 404);

  assert.equal((await api('DELETE', `/purchases/${p.id}/files/${saved.id}`, null, 'store')).status, 403);
  await ok('DELETE', `/purchases/${p.id}/files/${saved.id}`, null, 'manager');
  assert.equal((await ok('GET', `/purchases/${p.id}/files`, null, 'store')).length, 1);
});

test('backup: the copy restores with every row, bill files are copied, old copies are pruned', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const b = await import('../src/services/backupService.js');
  const folder = path.join(process.env.BACKUP_DIR, 'database');
  const dump = await b.dumpDatabase(folder);
  assert.ok(dump.bytes > 1000);
  const check = await b.verifyDump(dump.file);
  assert.ok(check.tables >= 18);
  assert.deepEqual(check.changed, []);

  // Bill files: the second copy only takes new ones
  const [p] = (await ok('GET', '/purchases?all=1')).rows;
  await fetch(`${base}/purchases/${p.id}/files`, { method: 'POST', body: Buffer.from('%PDF-1.4 backup'), headers: { 'Content-Type': 'application/pdf', Authorization: `Bearer ${tokens.store}` } });
  const to = path.join(process.env.BACKUP_DIR, 'uploads');
  const first = await b.mirrorFiles(uploadDir, to);
  assert.ok(first.copied >= 1);
  assert.equal((await b.mirrorFiles(uploadDir, to)).copied, 0);

  // Pruning: copies older than the limit go, but the newest 7 always stay
  const old = Date.now() / 1000 - 40 * 86400;
  for (let i = 0; i < 9; i++) {
    const f = path.join(folder, `steel_plant_old_${i}.sql.gz`);
    await fs.writeFile(f, 'x');
    await fs.utimes(f, old + i, old + i);
  }
  assert.equal(await b.pruneOld(folder, 30), 3); // 10 files, newest 7 kept, 3 old ones removed
  assert.ok((await fs.readdir(folder)).includes(path.basename(dump.file)));
});

test('billets: made adds stock, out can never exceed it, cancels keep stock right, exact MT', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const size = await ok('POST', '/billets/sizes', { name: '100 x 100 mm', opening_weight_mt: '10.5', opening_pieces: 25, opening_entry_date: day }, 'store');
  assert.equal((await api('POST', '/billets/sizes', { name: '100 X 100 MM' }, 'store')).status, 409);
  assert.equal((await api('POST', '/billets/sizes', { name: '125 x 125 mm', opening_weight_mt: '5' }, 'store')).status, 400); // weight without pieces

  const entry = (type, weight_mt, pieces, extra = {}) => ({ entry_type: type, entry_date: day, size_id: size.id, weight_mt, pieces, ...extra });
  const requestId = randomUUID();
  const made = await ok('POST', '/billets/entries', entry('MADE', '12.250', 30, { request_id: requestId }), 'store');
  assert.equal((await ok('POST', '/billets/entries', entry('MADE', '12.250', 30, { request_id: requestId }), 'store')).duplicate, true);

  // 10.5 + 12.25 = 22.75 exactly: sending out all of it works, one gram more does not
  const out = await ok('POST', '/billets/entries', entry('OUT', '22.75', 55), 'store');
  assert.equal((await api('POST', '/billets/entries', entry('OUT', '0.001', 1), 'store')).status, 400);
  let [s] = (await ok('GET', '/billets/sizes', null, 'store')).filter((x) => x.id === size.id);
  assert.equal(Number(s.stock_weight), 0);
  assert.equal(Number(s.stock_pieces), 0);
  assert.equal(Number(s.made_today_weight), 12.25);
  assert.equal(Number(s.out_today_pieces), 55);

  // Cancelling: workers can't; billets that already went out can't be un-made
  assert.equal((await api('POST', `/billets/entries/${made.id}/cancel`, { reason: 'Wrong size entered' }, 'store')).status, 403);
  assert.equal((await api('POST', `/billets/entries/${made.id}/cancel`, { reason: 'Wrong size entered' }, 'manager')).status, 400);
  await ok('POST', `/billets/entries/${out.id}/cancel`, { reason: 'Truck did not leave' }, 'manager');
  await ok('POST', `/billets/entries/${made.id}/cancel`, { reason: 'Entered twice by mistake' }, 'manager');
  [s] = (await ok('GET', '/billets/sizes', null, 'store')).filter((x) => x.id === size.id);
  assert.equal(s.stock_weight, '10.500');
  assert.equal(Number(s.stock_pieces), 25);

  // A size with stock can't be hidden; the list shows cancelled entries but totals skip them
  assert.equal((await api('PUT', `/billets/sizes/${size.id}`, { is_active: false }, 'manager')).status, 400);
  const list = await ok('GET', '/billets/entries?all=1', null, 'store');
  assert.equal(list.rows.length, 3);
  assert.equal(Number(list.totals.made_weight), 0);
  assert.equal((await ok('GET', '/dashboard', null, 'store')).billets.stock_mt, '10.500');
  await ok('GET', '/reports/billet-daily?all=1', null, 'store');
});

test('review fixes: re-enter a cancelled invoice, real dates only, workers never see payments, leavers get paid, login lockout', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const bill = (rate, requestId) => ({ purchase_date: day, supplier_id: ids.supplier, supplier_invoice_no: 'RE/77', request_id: requestId,
    items: [{ material_id: ids.scrap, quantity: '1', unit: 'MT', rate }] });
  const wrong = await ok('POST', '/purchases', bill('99999', randomUUID()), 'store');
  assert.equal((await api('POST', '/purchases', bill('31000', randomUUID()), 'store')).status, 409); // still counts: blocked
  await ok('POST', `/purchases/${wrong.id}/cancel`, { reason: 'Wrong rate typed' });
  const right = await ok('POST', '/purchases', bill('31000', randomUUID()), 'store'); // cancelled one no longer blocks it
  assert.notEqual(right.id, wrong.id);

  const bad = await api('POST', '/expenses', { expense_date: '2026-02-30', expense_type: 'Other expense', amount: '10', payment_mode: 'Cash', notes: 'x' }, 'store');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.message, 'Choose a valid date');

  assert.equal((await ok('GET', `/purchases/${right.id}`, null, 'store')).payments, undefined);
  assert.ok(Array.isArray((await ok('GET', `/purchases/${right.id}`, null, 'manager')).payments));
  assert.equal((await api('POST', '/payments', { payment_date: day, supplier_id: ids.supplier, payment_mode: 'Barter',
    allocations: [{ purchase_id: right.id, amount: '1' }] }, 'manager')).status, 400);

  const leaver = await ok('POST', '/labourers', { name: 'Leaving Labourer', pay_type: 'DAILY', rate: '500' }, 'manager');
  await ok('POST', '/labour/advances', { labourer_id: leaver.id, pay_date: day, amount: '1000', payment_mode: 'Cash' }, 'manager');
  await ok('PUT', `/labourers/${leaver.id}`, { name: 'Leaving Labourer', pay_type: 'DAILY', rate: '500', is_active: false }, 'manager');
  assert.equal((await api('POST', '/labour/advances', { labourer_id: leaver.id, pay_date: day, amount: '100', payment_mode: 'Cash' }, 'manager')).status, 400);
  const last = await ok('POST', '/labour/salaries', { labourer_id: leaver.id, pay_date: day, salary_month: day.slice(0, 7), days_worked: '4', advance_cut: '1000', payment_mode: 'Cash' }, 'manager');
  assert.equal(last.amount, '1000.00');

  for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/auth/login', { username: 'lockme', password: 'nope' }, null)).status, 401);
  assert.equal((await api('POST', '/auth/login', { username: 'lockme', password: 'nope' }, null)).status, 429);
});

test('list totals skip cancelled purchases and cancelled stock entries', async () => {
  const purchases = await ok('GET', '/purchases?all=1');
  const counted = purchases.rows.filter((p) => p.status !== 'CANCELLED').reduce((a, p) => a + Number(p.grand_total), 0);
  assert.equal(Number(purchases.totals.grand_total), counted);
  assert.ok(purchases.rows.some((p) => p.status === 'CANCELLED'));
  const entries = await ok('GET', '/stock/entries?all=1');
  const out = entries.rows.filter((t) => t.status === 'ACTIVE').reduce((a, t) => a + Number(t.value_out), 0);
  assert.equal(Number(entries.totals.value_out).toFixed(2), out.toFixed(2));
});

test('workers never see what is owed or paid to suppliers', async () => {
  const get = (path) => ok('GET', path, undefined, 'store');
  const suppliers = await get('/suppliers?all=1');
  assert.ok(suppliers.rows.length > 0);
  for (const s of suppliers.rows) assert.equal(s.outstanding, undefined);
  assert.equal(suppliers.totals.outstanding, undefined);
  const s = await get(`/suppliers/${suppliers.rows[0].id}`);
  assert.equal(s.outstanding, undefined); assert.equal(s.total_paid, undefined); assert.equal(s.opening_balance, undefined);
  for (const p of s.purchases) { assert.equal(p.balance, undefined); assert.ok(['ACTIVE', 'CANCELLED'].includes(p.status)); }
  const purchases = await get('/purchases?all=1');
  for (const p of purchases.rows) { assert.equal(p.amount_paid, undefined); assert.equal(p.balance, undefined); assert.ok(['ACTIVE', 'CANCELLED'].includes(p.status)); }
  assert.equal(purchases.totals.balance, undefined);
  assert.equal((await get('/purchases?status=PAID&all=1')).rows.length, purchases.rows.length); // the filter is ignored
  const p = await get(`/purchases/${purchases.rows[0].id}`);
  assert.equal(p.amount_paid, undefined); assert.equal(p.payments, undefined);
  const catalog = await get('/reports');
  assert.ok(!catalog.some((r) => r.key === 'unpaid-invoices' || /paid/i.test(r.title)));
  for (const r of catalog) assert.ok(!r.columns.some((c) => ['amount_paid', 'balance'].includes(c.key)), r.key);
  const monthly = catalog.find((r) => r.title === 'Monthly purchases');
  const run = await get(`/reports/${monthly.key}`);
  for (const row of run.rows) assert.equal(row.balance, undefined);
  const dash = await get('/dashboard');
  for (const r of dash.recentPurchases) assert.ok(['ACTIVE', 'CANCELLED'].includes(r.status));
  // the manager still sees everything
  const m = await ok('GET', '/purchases?all=1');
  assert.ok(m.rows.every((r) => r.amount_paid !== undefined));
});
