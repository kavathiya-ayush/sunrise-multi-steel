// Optional demo data: suppliers, purchases, issues, an adjustment and payments over recent months.
// Everything goes through the same services as the app, so balances follow the real rules.
// Usage: npm run db:demo   (refuses if purchases already exist)
import bcrypt from 'bcryptjs';
import { pool, query } from '../config/db.js';
import { today } from '../utils/http.js';
import { createSupplier } from '../services/supplierService.js';
import { createPurchase } from '../services/purchaseService.js';
import { createOutward, createAdjustment } from '../services/stockService.js';
import { createPayment } from '../services/paymentService.js';

const [{ n }] = await query('SELECT COUNT(*) AS n FROM purchases');
if (n > 0) { console.log('Purchases already exist. Demo data not added.'); process.exit(0); }
const [admin] = await query("SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id LIMIT 1");
if (!admin) throw new Error('Run npm run db:init first');

const mat = Object.fromEntries((await query('SELECT id, name FROM materials')).map((m) => [m.name, m.id]));
const daysAgo = (d) => {
  const t = new Date(`${today()}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - d);
  return t.toISOString().slice(0, 10);
};

// Demo logins for the other roles share DEMO_PASSWORD from .env.
const demoPassword = process.env.DEMO_PASSWORD;
if (!demoPassword || demoPassword.length < 8) throw new Error('Set DEMO_PASSWORD (8+ characters) in .env for the demo logins');
const hash = await bcrypt.hash(demoPassword, 10);
for (const [name, username, role] of [['Ramesh Patel', 'store', 'WORKER'], ['Vikram Mehta', 'manager', 'MANAGER']]) {
  await query('INSERT INTO users (name, username, password_hash, role) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = VALUES(role)', [name, username, hash, role]);
}
const [manager] = await query("SELECT id FROM users WHERE username = 'manager'");
const user = { id: admin.id };

const sup = {};
for (const [key, data] of Object.entries({
  scrap: { name: 'Shree Ganesh Scrap Traders', contact_person: 'Mahesh Joshi', phone: '98250 41120', gst_number: '24AAKFS1234L1Z5', payment_terms: '15 days', address: 'Plot 14, GIDC Sihor, Bhavnagar', opening_balance: '185000.00', opening_date: daysAgo(120) },
  sponge: { name: 'Saurashtra Sponge Iron Pvt Ltd', contact_person: 'Anil Desai', phone: '97240 88315', gst_number: '24AACCS5678M1Z2', payment_terms: '30 days', address: 'Survey 221, Gandhidham, Kutch' },
  alloys: { name: 'Kutch Ferro Alloys', contact_person: 'Farhan Sheikh', phone: '99090 21764', gst_number: '24AAJFK9012N1Z8', payment_terms: '30 days', address: 'Anjar Road, Bhuj' },
  refractory: { name: 'Rajkot Refractories', contact_person: 'Hiren Bhatt', phone: '98795 33410', payment_terms: '45 days', address: 'Aji GIDC Phase 2, Rajkot' },
  gas: { name: 'Gujarat Industrial Gases', contact_person: 'Sunil Rao', phone: '96876 50219', payment_terms: 'Advance' },
})) sup[key] = (await createSupplier({ ...data, notes: 'Demo supplier' }, user)).id;

const item = (name, quantity, unit, rate, gst = '18') => ({ material_id: mat[name], quantity, unit, rate, discount_percent: '0', gst_percent: gst });
const buy = (day, supplier, inv, items, other = '0') =>
  createPurchase({ purchase_date: daysAgo(day), supplier_id: sup[supplier], supplier_invoice_no: inv, other_charges: other, notes: 'Demo purchase', items }, user);
const issue = (day, name, quantity, unit, issued_to, purpose) =>
  createOutward({ txn_date: daysAgo(day), material_id: mat[name], quantity, unit, issued_to, purpose }, user);

const p = {};
p.s1 = await buy(110, 'scrap', 'SGS/2026/311', [item('MS SCRAP', '62.450', 'MT', '33800')], '4500');
p.sp1 = await buy(104, 'sponge', 'SSI/1187', [item('SPONGE IRON LUMPS', '40.000', 'MT', '31200')], '6000');
p.a1 = await buy(98, 'alloys', 'KFA-772', [item('SILICON MANGANESE', '4000', 'KG', '86.00'), item('ALU. INGOT (NOTCH BAR)', '500', 'KG', '228.00')]);
p.r1 = await buy(92, 'refractory', 'RR/24-25/0912', [item('RAMMING MASS (NALITOP)', '6000', 'KG', '21.40'), item('RADEX', '800', 'KG', '46.00')]);
await issue(90, 'MS SCRAP', '24.300', 'MT', 'Melting Shop', 'Heats 1102 to 1110');
await issue(88, 'SPONGE IRON LUMPS', '15.000', 'MT', 'Melting Shop', 'Heats 1102 to 1110');
await issue(85, 'RAMMING MASS (NALITOP)', '1800', 'KG', 'Melting Shop', 'Furnace relining');
p.s2 = await buy(75, 'scrap', 'SGS/2026/356', [item('MS SCRAP', '48.900', 'MT', '34250')], '3800');
p.g1 = await buy(70, 'gas', 'GIG/5521', [item('ARGON CYLINDER', '12', 'Nos', '2650')]);
await issue(66, 'MS SCRAP', '38.150', 'MT', 'Melting Shop', 'Heats 1111 to 1124');
await issue(64, 'SILICON MANGANESE', '1100', 'KG', 'Melting Shop', 'Grade Fe 500D');
await issue(63, 'ALU. INGOT (NOTCH BAR)', '150', 'KG', 'Melting Shop', 'Heats 1111 to 1124');
await issue(60, 'ARGON CYLINDER', '5', 'Nos', 'Laboratory', 'Spectro analysis');
p.sp2 = await buy(52, 'sponge', 'SSI/1243', [item('SPONGE IRON LUMPS', '35.500', 'MT', '30650')], '5500');
p.a2 = await buy(45, 'alloys', 'KFA-809', [item('SILICON MANGANESE', '2500', 'KG', '84.50')]);
await issue(40, 'SPONGE IRON LUMPS', '28.000', 'MT', 'Melting Shop', 'Heats 1125 to 1140');
await issue(38, 'SILICON MANGANESE', '900', 'KG', 'Melting Shop', 'Grade Fe 500D');
await issue(35, 'RADEX', '200', 'KG', 'Melting Shop', 'Furnace maintenance');
p.s3 = await buy(28, 'scrap', 'SGS/2026/402', [item('MS SCRAP - IMPORT', '55.200', 'MT', '35100')], '4200');
await issue(21, 'MS SCRAP - IMPORT', '41.700', 'MT', 'Melting Shop', 'Heats 1141 to 1156');
await issue(18, 'ALU. INGOT (NOTCH BAR)', '90', 'KG', 'Melting Shop', 'Heats 1141 to 1156');
await issue(14, 'RAMMING MASS (NALITOP)', '2100', 'KG', 'Melting Shop', 'Furnace relining');
p.r2 = await buy(10, 'refractory', 'RR/24-25/1047', [item('RAMMING MASS (PRIMEX)', '4000', 'KG', '21.90'), item('TAM. TIPS 900 MM', '50', 'Nos', '310')], '2500');
await issue(6, 'MS SCRAP', '28.400', 'MT', 'Melting Shop', 'Heats 1157 to 1166');
await issue(5, 'SPONGE IRON LUMPS', '18.000', 'MT', 'Melting Shop', 'Heats 1157 to 1166');
await issue(2, 'ARGON CYLINDER', '3', 'Nos', 'Laboratory', 'Spectro analysis');
await issue(0, 'TAM. TIPS 900 MM', '6', 'Nos', 'Melting Shop', 'Furnace use');
await createAdjustment({ adj_date: daysAgo(30), material_id: mat['SILICON MANGANESE'], physical_stock: '4465', reason: 'Monthly physical verification, bag count short', approved_by: manager.id }, user);

const pay = (day, supplier, mode, allocations, extra = {}) =>
  createPayment({ payment_date: daysAgo(day), supplier_id: sup[supplier], payment_mode: mode, account: 'Main bank account', allocations, ...extra }, user);
const all = async (purchase) => (await query('SELECT grand_total - amount_paid AS due FROM purchases WHERE id = ?', [purchase.id]))[0].due;

await pay(100, 'scrap', 'Bank Transfer', [{ opening_balance: true, amount: '185000.00' }], { reference_no: 'UTR2026081100412' });
await pay(96, 'scrap', 'Bank Transfer', [{ purchase_id: p.s1.id, amount: await all(p.s1) }], { reference_no: 'UTR2026081500388' });
await pay(80, 'sponge', 'Cheque', [{ purchase_id: p.sp1.id, amount: '800000.00' }], { cheque_no: '004512' });
await pay(72, 'alloys', 'Bank Transfer', [{ purchase_id: p.a1.id, amount: await all(p.a1) }], { reference_no: 'UTR2026090200119' });
await pay(69, 'gas', 'UPI', [{ purchase_id: p.g1.id, amount: await all(p.g1) }], { reference_no: '6128 4471 9920', account: 'Cash in hand' });
await pay(55, 'sponge', 'Bank Transfer', [{ purchase_id: p.sp1.id, amount: await all(p.sp1) }], { reference_no: 'UTR2026092000741' });
await pay(44, 'scrap', 'Bank Transfer', [{ purchase_id: p.s2.id, amount: '1000000.00' }], { reference_no: 'UTR2026093000215' });
await pay(30, 'refractory', 'Cheque', [{ purchase_id: p.r1.id, amount: '150000.00' }], { cheque_no: '004538' });
await pay(12, 'scrap', 'Bank Transfer', [{ purchase_id: p.s2.id, amount: await all(p.s2) }, { purchase_id: p.s3.id, amount: '900000.00' }], { reference_no: 'UTR2026110100602' });
await pay(3, 'alloys', 'Bank Transfer', [{ purchase_id: p.a2.id, amount: '100000.00' }], { reference_no: 'UTR2026112000093' });

console.log('Demo data added: 5 suppliers, 10 purchases, 17 issues, 1 adjustment, 10 payments');
console.log('Demo logins: store (worker), manager (password: DEMO_PASSWORD in .env)');
await pool.end();
