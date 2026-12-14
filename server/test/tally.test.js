// The Tally link end to end: the real helper program, the real app, and a stand-in TallyPrime.
// The stand-in answers like Tally's XML server does and is strict where Tally is strict:
// every voucher must add up to zero, signs must match debit/credit, names must exist in its lists,
// the company must be open. Like the real TallyPrime (checked on a real one), it numbers vouchers itself and
// cancels by MasterID. The real one also matches our REMOTEID when a voucher is sent again; this stand-in
// deliberately does not (sending twice makes two), so the tests prove the app's look-up alone prevents copies.
// It cannot prove the real Tally accepts every field; that is checked on a test company (see TALLY.md).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });
process.env.DB_NAME = 'steel_plant_test';
process.env.DB_USER = process.env.DB_ROOT_USER || 'root';
process.env.DB_PASSWORD = process.env.DB_ROOT_PASSWORD || '';
const tmp = path.join(os.tmpdir(), `spm-tally-test-${process.pid}`);
process.env.UPLOAD_DIR = `${tmp}-uploads`;
process.env.BACKUP_DIR = `${tmp}-backups`;

const helper = await import('../../tally-helper/sunrise-tally-helper.mjs');
let server, base, pool, tallyServer, helperConfig;
const tokens = {};
const ids = {};
const outbox = `${tmp}-unreported.json`;

async function api(method, p, body, who = 'admin') {
  const res = await fetch(base + p, {
    method, headers: { 'Content-Type': 'application/json', ...(who && { Authorization: `Bearer ${tokens[who]}` }) }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const ok = async (...args) => {
  const r = await api(...args);
  assert.ok(r.status < 300, `${args[0]} ${args[1]} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

// ---------- the stand-in TallyPrime ----------
const tally = {
  company: 'Sunrise Test Co', open: ['Sunrise Test Co'],
  ledgers: [], items: [], units: [], godowns: [], vchtypes: [],
  vouchers: [], // { no, type, date, narration, xml, cancelled }, in the order made
  refuseParty: null, imports: 0,
};
const money = (s) => Math.round(Number(s) * 100);
const has = (list, n) => !list.length || list.some((x) => x.toLowerCase() === n.toLowerCase());
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const unesc = (v) => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const escx = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** Tally's answer to the app's "find" request: our vouchers whose narration starts with the asked text. */
function findAnswer(xml) {
  const m = xml.match(/\$\$StringPart:\$Narration:0:(\d+) = "([^"]*)"/);
  const mark = unesc(m[2]);
  const day = (xml.match(/<SVFROMDATE>(\d{8})</) || [])[1];
  const rows = tally.vouchers.filter((v) => (!day || v.date === day) && v.narration.slice(0, Number(m[1])) === mark).map((v) => `<VOUCHER REMOTEID="x-${v.no}" VCHTYPE="${escx(v.type)}">`
    + `<DATE TYPE="Date">${v.date}</DATE><NARRATION TYPE="String">${escx(v.narration)}</NARRATION><VOUCHERTYPENAME>${escx(v.type)}</VOUCHERTYPENAME>`
    + `<VOUCHERNUMBER>${v.no}</VOUCHERNUMBER><MASTERID TYPE="Number"> ${tally.vouchers.indexOf(v) + 1}</MASTERID><ISCANCELLED TYPE="Logical">${v.cancelled ? 'Yes' : 'No'}</ISCANCELLED></VOUCHER>`);
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION>${rows.join('')}</COLLECTION></DATA></BODY></ENVELOPE>`;
}
const answer = (r) => `<RESPONSE><CREATED>${r.created || 0}</CREATED><ALTERED>${r.altered || 0}</ALTERED><DELETED>0</DELETED><LASTVCHID>${r.id || 0}</LASTVCHID>`
  + `<LASTMID>0</LASTMID><COMBINED>0</COMBINED><IGNORED>0</IGNORED><ERRORS>${r.error ? 1 : 0}</ERRORS><CANCELLED>${r.cancelled || 0}</CANCELLED><EXCEPTIONS>${r.exception ? 1 : 0}</EXCEPTIONS>`
  + `${r.error || r.exception ? `<LINEERROR>${r.error || r.exception}</LINEERROR>` : ''}</RESPONSE>`;
const list = (tag, names) => `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION>${
  names.map((n) => `<${tag} NAME="${n.replace(/&/g, '&amp;')}" RESERVEDNAME=""><PARENT TYPE="String">Group</PARENT></${tag}>`).join('')}</COLLECTION></DATA></BODY></ENVELOPE>`;

function importVoucher(xml) {
  const company = (xml.match(/<SVCURRENTCOMPANY>([^<]*)</) || [])[1];
  if (!tally.open.includes(company)) return answer({ error: `Could not set 'SVCurrentCompany' to '${company}'` });
  // Like the real one: a cancel names the voucher by its MasterID; an unknown one is refused.
  const cancel = xml.match(/<VOUCHER DATE="[^"]*" TAGNAME="MasterID" TAGVALUE="(\d+)" VCHTYPE="[^"]+" ACTION="Cancel"/);
  if (cancel) {
    const v = tally.vouchers[Number(cancel[1]) - 1];
    if (!v) return answer({ exception: 'The date 0-0-0 is Out of Range!' });
    v.cancelled = true;
    const cancelledId = Number(cancel[1]);
    return answer({ altered: 1, id: cancelledId });
  }
  const vchType = unesc(xml.match(/<VOUCHER [^>]*VCHTYPE="([^"]+)" ACTION="Create"/)[1]);
  if (!has(tally.vchtypes, vchType)) return answer({ error: `Voucher type '${vchType}' does not exist` });
  // Inventory lines: item amount = its batch amount = its accounting allocation, and qty x rate (less discount) gives it.
  let total = 0;
  for (const inv of xml.matchAll(/<ALLINVENTORYENTRIES\.LIST>([\s\S]*?)<\/ALLINVENTORYENTRIES\.LIST>/g)) {
    const b = inv[1];
    const item = b.match(/<STOCKITEMNAME>([^<]*)</)[1];
    if (!has(tally.items, item)) return answer({ error: `Stock item '${item}' does not exist` });
    const amounts = [...b.matchAll(/<AMOUNT>([^<]*)<\/AMOUNT>/g)].map((m) => money(m[1]));
    if (new Set(amounts).size !== 1) return answer({ error: `Item ${item}: amounts differ ${amounts}` });
    const rate = Number(b.match(/<RATE>([\d.]+)\//)[1]);
    const qty = Number(b.match(/<BILLEDQTY> ([\d.]+) /)[1]);
    const disc = Number((b.match(/<DISCOUNT>([\d.]+)</) || [0, 0])[1]);
    if (Math.abs(Math.round(qty * rate * (1 - disc / 100) * 100) + amounts[0]) > 100) return answer({ error: `Item ${item}: qty x rate does not give the amount` });
    total += amounts[0];
  }
  const ledgerPart = xml.replace(/<ALLINVENTORYENTRIES\.LIST>[\s\S]*?<\/ALLINVENTORYENTRIES\.LIST>/g, '');
  for (const e of ledgerPart.matchAll(/<LEDGERNAME>([^<]*)<\/LEDGERNAME><ISDEEMEDPOSITIVE>(Yes|No)<\/ISDEEMEDPOSITIVE><AMOUNT>([^<]*)<\/AMOUNT>/g)) {
    const [, name, positive, value] = e;
    const ledger = name.replace(/&amp;/g, '&');
    if (!has(tally.ledgers, ledger)) return answer({ error: `Ledger '${ledger}' does not exist` });
    if ((positive === 'Yes') !== (money(value) < 0)) return answer({ error: `Ledger ${ledger}: sign does not match debit/credit` });
    if (tally.refuseParty && ledger === tally.refuseParty) return answer({ error: `Ledger '${ledger}' is locked` });
    total += money(value);
  }
  if (total !== 0) return answer({ error: `Voucher totals do not match (difference ${total / 100})` });
  // Tally's own number, per voucher type; our VOUCHERNUMBER is ignored (and, unlike the real one, our REMOTEID too).
  const no = String(tally.vouchers.filter((v) => v.type === vchType).length + 1);
  const narration = unesc((xml.match(/<NARRATION>([^<]*)</) || [])[1] || '');
  tally.vouchers.push({ no, type: vchType, date: xml.match(/<DATE>(\d{8})</)[1], narration, xml, cancelled: false });
  return answer({ created: 1, id: tally.vouchers.length });
}

function tallyHandler(req, res) {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const xml = Buffer.concat(chunks).toString('utf8');
    let out = '<RESPONSE>TallyPrime Server is Running</RESPONSE>';
    if (req.method === 'POST' && /<TALLYREQUEST>Export/.test(xml)) {
      const type = xml.match(/<TYPE>(\w+)<\/TYPE><FETCH>/)[1];
      out = type === 'Voucher' ? findAnswer(xml) : type === 'Company' ? list('COMPANY', tally.open)
        : list({ Ledger: 'LEDGER', StockItem: 'STOCKITEM', Unit: 'UNIT', Godown: 'GODOWN', VoucherType: 'VOUCHERTYPE' }[type],
          { Ledger: tally.ledgers, StockItem: tally.items, Unit: tally.units, Godown: tally.godowns, VoucherType: tally.vchtypes }[type]);
    } else if (req.method === 'POST') { tally.imports++; out = importVoucher(xml); }
    res.writeHead(200, { 'Content-Type': 'text/xml' }).end(out);
  });
}

/** Run helper rounds until nothing more is sent (like the helper running for a few minutes). */
async function syncAll(max = 8) {
  let total = 0;
  for (let i = 0; i < max; i++) {
    const r = await helper.cycle(helperConfig, { outbox });
    total += r.sent + r.failed;
    if (i > 1 && r.sent + r.failed === 0) break;
  }
  return total;
}
const entry = async (type, id) => (await ok('GET', '/tally/entries?status=all')).rows.find((r) => r.doc_type === type && r.doc_id === id);
const DOC_NO = { purchase: 'purchase_no FROM purchases', payment: 'payment_no FROM payments', expense: 'expense_no FROM expenses', labour: 'entry_no FROM labour_payments' };
const docNo = async (type, id) => Object.values((await pool.query(`SELECT ${DOC_NO[type]} WHERE id = ?`, [id]))[0][0])[0];
/** Every voucher Tally has for this entry (found by the document number its narration starts with). */
const copies = async (type, id) => { const mark = `${await docNo(type, id)} from the Sunrise app`; return tally.vouchers.filter((v) => v.narration === mark || v.narration.startsWith(`${mark}.`)); };
const vch = async (type, id) => { const c = await copies(type, id); assert.ok(c.length <= 1, `${type} ${id} is in Tally ${c.length} times`); return c[0]; };

before(async () => {
  const mysql = (await import('mysql2/promise')).default;
  const bcrypt = (await import('bcryptjs')).default;
  const schema = (await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8')).replaceAll('steel_plant', 'steel_plant_test');
  const c = await mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, multipleStatements: true });
  await c.query(schema);
  const hash = await bcrypt.hash('password123', 4);
  for (const [u, role] of [['admin', 'ADMIN'], ['store', 'WORKER'], ['manager', 'MANAGER']]) {
    await c.query('INSERT INTO steel_plant_test.users (name, username, password_hash, role) VALUES (?, ?, ?, ?)', [u, u, hash, role]);
  }
  await c.query("UPDATE steel_plant_test.company_settings SET gst_number = '24AAACS1234F1Z5' WHERE id = 1"); // Gujarat
  await c.end();
  const { app } = await import('../src/app.js');
  ({ pool } = await import('../src/config/db.js'));
  server = app.listen(0);
  base = `http://localhost:${server.address().port}/api`;
  for (const u of ['admin', 'store', 'manager']) tokens[u] = (await ok('POST', '/auth/login', { username: u, password: 'password123' }, null)).token;
  tallyServer = http.createServer(tallyHandler).listen(0);
});

after(async () => {
  server?.close();
  tallyServer?.close();
  await pool?.end();
  for (const p of [`${tmp}-uploads`, `${tmp}-backups`, outbox]) await rm(p, { recursive: true, force: true });
});

test('only managers and the admin see the Tally pages; the helper needs its code', async () => {
  assert.equal((await api('GET', '/tally', null, 'store')).status, 403);
  assert.equal((await api('PUT', '/tally/settings', { enabled: true }, 'store')).status, 403);
  const anon = await fetch(`${base}/tally/helper/work?tally=up`);
  assert.equal(anon.status, 401);
  const wrong = await fetch(`${base}/tally/helper/work?tally=up`, { headers: { Authorization: 'Bearer sts_wrong' } });
  assert.equal(wrong.status, 401);
});

test('entries made in the app reach Tally as balanced vouchers, once each', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  // Entries in the app: a supplier in Maharashtra (so IGST), one in Gujarat (CGST + SGST), materials, a bill, a payment, an expense, labour.
  ids.gj = (await ok('POST', '/suppliers', { name: 'Shree Metals & Co', gst_number: '24ABCDE1234F1Z5' })).id;
  ids.mh = (await ok('POST', '/suppliers', { name: 'Pune Alloys', gst_number: '27ABCDE1234F1Z5' })).id;
  ids.scrap = (await ok('POST', '/materials', { name: 'Scrap', category_id: 1, base_unit: 'MT' })).id;
  ids.paste = (await ok('POST', '/materials', { name: 'Ramming mass', category_id: 1, base_unit: 'KG' })).id;
  ids.bill = (await ok('POST', '/purchases', {
    purchase_date: day, supplier_id: ids.gj, supplier_invoice_no: 'SM/9', other_charges: '1250.50', request_id: randomUUID(),
    items: [
      { material_id: ids.scrap, quantity: '2500', unit: 'KG', rate: '36.25', discount_percent: '2', gst_percent: '18' },
      { material_id: ids.paste, quantity: '120', unit: 'KG', rate: '41.10', gst_percent: '5' },
    ],
  }, 'store')).id;
  ids.bill2 = (await ok('POST', '/purchases', {
    purchase_date: day, supplier_id: ids.mh, supplier_invoice_no: 'PA-1', request_id: randomUUID(),
    items: [{ material_id: ids.scrap, quantity: '3.2', unit: 'MT', rate: '35500', gst_percent: '18' }],
  }, 'store')).id;
  ids.payment = (await ok('POST', '/payments', { payment_date: day, supplier_id: ids.gj, payment_mode: 'Bank Transfer', reference_no: 'UTR123',
    allocations: [{ purchase_id: ids.bill, amount: '50000' }] }, 'manager')).id;
  ids.expense = (await ok('POST', '/expenses', { expense_date: day, expense_type: 'Electricity', amount: '8450.75', payment_mode: 'Cash', paid_to: 'PGVCL' }, 'store')).id;
  const raju = await ok('POST', '/labourers', { name: 'Raju', pay_type: 'DAILY', rate: '600' }, 'manager');
  ids.advance = (await ok('POST', '/labour/advances', { pay_date: day, payment_mode: 'Cash', labourer_id: raju.id, amount: '2000' }, 'manager')).id;
  const month = day.slice(0, 7);
  ids.salary = (await ok('POST', '/labour/salaries', { pay_date: day, payment_mode: 'Cash', labourer_id: raju.id, salary_month: month, days_worked: '10', extra: '150', advance_cut: '1500' }, 'manager')).id;

  // Set up the link: settings, then a code for the helper.
  await ok('PUT', '/tally/settings', { enabled: true, company_name: tally.company, start_date: day, purchase_mode: 'items',
    config: { bank_ledger: 'HDFC Bank', units: { KG: 'Kgs' } } });
  const { code } = await ok('POST', '/tally/helper-code', {});
  helperConfig = { app: base.replace(/\/api$/, ''), code, tally: `http://localhost:${tallyServer.address().port}` };

  // Tally's masters (what the accountant already has).
  Object.assign(tally, {
    ledgers: ['Shree Metals & Co', 'Pune Alloys', 'Purchase', 'Input CGST', 'Input SGST', 'Input IGST', 'Freight Inward', 'HDFC Bank', 'Cash',
      'Electricity', 'Salary & Wages', 'Staff Advance'],
    items: ['Scrap', 'Ramming mass'], units: ['MT', 'Kgs'], godowns: ['Main Location'], vchtypes: ['Purchase', 'Payment', 'Journal'],
  });

  // Nothing goes before the app has Tally's names to check against.
  const before = await ok('GET', '/tally');
  assert.equal(before.counts.BLOCKED, 6);
  assert.match((await entry('expense', ids.expense)).error, /read the ledger names/);
  // Round 1 finds the open company, round 2 reads the names; neither may send a voucher.
  for (let i = 0; i < 2; i++) {
    const r = await helper.cycle(helperConfig, { outbox });
    assert.equal(r.sent + r.failed, 0);
  }
  assert.equal(tally.vouchers.length, 0);

  // Once the names are in, the payment still waits for its bill.
  const named = await ok('GET', '/tally');
  assert.equal(named.counts.WAITING, 5);
  assert.equal(named.counts.BLOCKED, 1);
  assert.match((await entry('payment', ids.payment)).error, /Waits for bill PUR-/);
  await syncAll();

  for (const [t, id] of [['purchase', ids.bill], ['purchase', ids.bill2], ['payment', ids.payment], ['expense', ids.expense], ['labour', ids.advance], ['labour', ids.salary]]) {
    const e = await entry(t, id);
    assert.equal(e.status, 'SENT', `${t} ${id}: ${e.error}`);
    assert.ok(await vch(t, id), `${t} ${id} reached Tally`);
  }
  assert.equal(tally.vouchers.length, 6);

  // What the bill looks like in Tally: quantities in the item's own unit, GST split inside Gujarat, IGST for Maharashtra.
  const bill = (await vch('purchase', ids.bill)).xml;
  assert.match(bill, /<PARTYLEDGERNAME>Shree Metals &amp; Co<\/PARTYLEDGERNAME>/);
  assert.match(bill, /<BILLEDQTY> 2\.5 MT<\/BILLEDQTY>/);
  assert.match(bill, /<BILLEDQTY> 120 Kgs<\/BILLEDQTY>/);
  assert.match(bill, /<LEDGERNAME>Input CGST<\/LEDGERNAME>/);
  assert.doesNotMatch(bill, /Input IGST/);
  assert.match(bill, /<BILLTYPE>New Ref<\/BILLTYPE>/);
  assert.match((await vch('purchase', ids.bill2)).xml, /<LEDGERNAME>Input IGST<\/LEDGERNAME>/);
  assert.match((await vch('payment', ids.payment)).xml, /<NAME>SM\/9<\/NAME><BILLTYPE>Agst Ref<\/BILLTYPE><AMOUNT>-50000\.00<\/AMOUNT>/);
  assert.match((await vch('labour', ids.salary)).xml, /<LEDGERNAME>Staff Advance<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><AMOUNT>1500\.00/);

  // Nothing is sent twice.
  const imports = tally.imports;
  await syncAll(3);
  assert.equal(tally.imports, imports);
});

test('an answer lost on the way back is sent again without a second voucher in Tally', async () => {
  // As if the helper posted to Tally, then the internet dropped before the app heard back.
  await pool.query("UPDATE tally_sync SET state = 'SENDING', unsure = 1, sent_at = NULL, lease_until = NOW() - INTERVAL 1 MINUTE WHERE doc_type = 'expense' AND doc_id = ?", [ids.expense]);
  const count = tally.vouchers.length;
  await syncAll(3);
  const e = await entry('expense', ids.expense);
  assert.equal(e.status, 'SENT');
  assert.equal(tally.vouchers.length, count); // Tally was asked first and had it: not sent twice
  assert.equal((await copies('expense', ids.expense)).length, 1);

  // An entry whose send never reached Tally (lost on the way there) is looked for, not found, and sent.
  const day = (await ok('GET', '/dashboard')).today;
  const lost = await ok('POST', '/expenses', { expense_date: day, expense_type: 'Electricity', amount: '77', payment_mode: 'Cash' }, 'store');
  await pool.query("INSERT INTO tally_sync (doc_type, doc_id, action, state, unsure, lease_until, request_xml) VALUES ('expense', ?, 'create', 'SENDING', 1, NOW() - INTERVAL 1 MINUTE, '<x/>')", [lost.id]);
  await syncAll(3);
  assert.equal((await entry('expense', lost.id)).status, 'SENT');
  assert.equal((await copies('expense', lost.id)).length, 1);

  // And an answer the helper saved but could not deliver is delivered on its next round.
  await pool.query("UPDATE tally_sync SET state = 'SENDING', lease_until = NOW() + INTERVAL 3 MINUTE WHERE doc_type = 'expense' AND doc_id = ?", [ids.expense]);
  (await import('node:fs')).writeFileSync(outbox, JSON.stringify([{ id: `vch:expense:${ids.expense}:create`, status: 200, body: answer({ altered: 1 }) }]));
  await helper.cycle(helperConfig, { outbox });
  assert.equal((await entry('expense', ids.expense)).status, 'SENT');
});

test('cancelling in the app cancels in Tally; a cancel before sending sends nothing', async () => {
  await ok('POST', `/expenses/${ids.expense}/cancel`, { reason: 'Entered twice by mistake' }, 'manager');
  assert.equal((await entry('expense', ids.expense)).status, 'WAITING');
  await syncAll(3);
  assert.equal((await entry('expense', ids.expense)).status, 'CANCELLED_IN_TALLY');
  assert.equal((await vch('expense', ids.expense)).cancelled, true);
  // Only that voucher: a real TallyPrime, asked by voucher number, cancelled the Purchase no. 1 of the same day instead.
  assert.equal(tally.vouchers.filter((v) => v.cancelled).length, 1);
  assert.equal((await vch('purchase', ids.bill)).cancelled, false);

  const day = (await ok('GET', '/dashboard')).today;
  const late = await ok('POST', '/expenses', { expense_date: day, expense_type: 'Electricity', amount: '10', payment_mode: 'Cash' }, 'store');
  await ok('POST', `/expenses/${late.id}/cancel`, { reason: 'Wrong amount typed' }, 'manager');
  await syncAll(3);
  assert.equal(await vch('expense', late.id), undefined);
  assert.equal(await entry('expense', late.id), undefined); // never needed Tally
});

test('a name Tally does not have holds the entry, with the reason, until it is matched', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const water = await ok('POST', '/expenses', { expense_date: day, expense_type: 'Water', amount: '700', payment_mode: 'Cash' }, 'store');
  await ok('POST', '/tally/refresh-names', {});
  await syncAll(3);
  let e = await entry('expense', water.id);
  assert.equal(e.status, 'BLOCKED');
  assert.match(e.error, /ledger "Water"/);
  assert.equal(await vch('expense', water.id), undefined);

  // The accountant matches it to Tally's ledger.
  const names = await ok('GET', '/tally/names');
  assert.equal(names.rows.find((r) => r.kind === 'expense_type' && r.ref === 'Water').in_tally, false);
  tally.ledgers.push('Water Charges');
  await ok('PUT', '/tally/names', { kind: 'expense_type', ref: 'Water', tally_name: 'Water Charges' });
  await ok('POST', '/tally/refresh-names', {});
  await syncAll(3);
  e = await entry('expense', water.id);
  assert.equal(e.status, 'SENT', e.error);
  assert.match((await vch('expense', water.id)).xml, /<LEDGERNAME>Water Charges<\/LEDGERNAME>/);
});

test('Tally refusing an entry shows why; Retry and "entered by hand" settle it', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  tally.refuseParty = 'Pune Alloys';
  const pay = await ok('POST', '/payments', { payment_date: day, supplier_id: ids.mh, payment_mode: 'Cash', allocations: [{ purchase_id: ids.bill2, amount: '1000' }] }, 'manager');
  await syncAll(3);
  let e = await entry('payment', pay.id);
  assert.equal(e.status, 'FAILED');
  assert.match(e.error, /locked/);
  const detail = await ok('GET', `/tally/entries/payment/${pay.id}`);
  assert.match(detail[0].response_xml, /LINEERROR/);

  tally.refuseParty = null;
  await ok('POST', '/tally/entries/retry', { doc_type: 'payment', doc_id: pay.id, action: 'create' });
  await syncAll(3);
  assert.equal((await entry('payment', pay.id)).status, 'SENT');

  const other = await ok('POST', '/expenses', { expense_date: day, expense_type: 'Electricity', amount: '99', payment_mode: 'Cash' }, 'store');
  await ok('POST', '/tally/entries/by-hand', { doc_type: 'expense', doc_id: other.id, action: 'create' });
  await syncAll(3);
  assert.equal((await entry('expense', other.id)).status, 'BY_HAND');
  assert.equal(await vch('expense', other.id), undefined);
});

test('nothing is sent while the company is closed in Tally or Tally is off', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const e = await ok('POST', '/expenses', { expense_date: day, expense_type: 'Electricity', amount: '55', payment_mode: 'Cash' }, 'store');
  tally.open = ['Some Other Company'];
  await syncAll(3);
  assert.equal((await entry('expense', e.id)).status, 'WAITING');
  const o = await ok('GET', '/tally');
  assert.equal(o.tally.company_open, false);
  assert.equal(o.helper.online, true);

  // Tally switched off: the helper says so, nothing is lost.
  tally.open = [tally.company];
  const off = { ...helperConfig, tally: 'http://localhost:1' };
  const r = await helper.cycle(off, { outbox });
  assert.equal(r.tally.up, false);
  assert.equal((await ok('GET', '/tally')).helper.tally_up, false);
  await syncAll(3);
  assert.equal((await entry('expense', e.id)).status, 'SENT');
});

test('an entry cancelled after its answer was lost is still cancelled in Tally', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const e = await ok('POST', '/expenses', { expense_date: day, expense_type: 'Electricity', amount: '321', payment_mode: 'Cash' }, 'store');
  await syncAll(3);
  assert.ok(await vch('expense', e.id));
  // Tally made it, but the answer never reached the app; then the entry is cancelled.
  await pool.query("UPDATE tally_sync SET state = 'SENDING', unsure = 1, sent_at = NULL, lease_until = NOW() - INTERVAL 1 MINUTE WHERE doc_type = 'expense' AND doc_id = ?", [e.id]);
  await ok('POST', `/expenses/${e.id}/cancel`, { reason: 'Paid from the wrong account' }, 'manager');
  await syncAll(4);
  assert.equal((await entry('expense', e.id)).status, 'CANCELLED_IN_TALLY');
  assert.equal((await vch('expense', e.id)).cancelled, true);
});

test('a payment waits for the bill it pays', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const coal = (await ok('POST', '/materials', { name: 'Coal', category_id: 1, base_unit: 'MT' })).id;
  const bill = await ok('POST', '/purchases', { purchase_date: day, supplier_id: ids.gj, supplier_invoice_no: 'SM/77', request_id: randomUUID(),
    items: [{ material_id: coal, quantity: '1.5', unit: 'MT', rate: '12000', gst_percent: '5' }] }, 'store');
  const pay = await ok('POST', '/payments', { payment_date: day, supplier_id: ids.gj, payment_mode: 'Cash', allocations: [{ purchase_id: bill.id, amount: '5000' }] }, 'manager');
  await syncAll(3);
  assert.match((await entry('purchase', bill.id)).error, /stock item "Coal"/);
  const held = await entry('payment', pay.id);
  assert.equal(held.status, 'BLOCKED');
  assert.match(held.error, /Waits for bill PUR-/);
  assert.equal(await vch('payment', pay.id), undefined);

  tally.items.push('Coal');
  await ok('POST', '/tally/refresh-names', {});
  await syncAll(5);
  assert.equal((await entry('purchase', bill.id)).status, 'SENT');
  assert.equal((await entry('payment', pay.id)).status, 'SENT');
  assert.ok(tally.vouchers.indexOf(await vch('purchase', bill.id)) < tally.vouchers.indexOf(await vch('payment', pay.id)));
});

test('Tally refusing a ledger whose name has "Company" in it is a refusal, not a closed company', async () => {
  const { parseImportResponse } = await import('../src/services/tally/xml.js');
  const refused = parseImportResponse(answer({ error: "Ledger 'ABC Steel Company' does not exist" }));
  assert.equal(refused.ok, false);
  assert.equal(refused.companyNotOpen, false);
  assert.equal(parseImportResponse(answer({ error: "Could not set 'SVCurrentCompany' to 'X'" })).companyNotOpen, true);
});

test('entries dated before the start date are never sent', async () => {
  const old = await ok('POST', '/expenses', { expense_date: '2026-01-05', expense_type: 'Electricity', amount: '12', payment_mode: 'Cash' }, 'store');
  await syncAll(3);
  assert.equal(await entry('expense', old.id), undefined);
  assert.equal(await vch('expense', old.id), undefined);
});

test('a refused cancel looks the voucher up again before it is tried again', async () => {
  const day = (await ok('GET', '/dashboard')).today;
  const e = await ok('POST', '/expenses', { expense_date: day, expense_type: 'Electricity', amount: '55', payment_mode: 'Cash' }, 'store');
  await syncAll(3);
  await ok('POST', `/expenses/${e.id}/cancel`, { reason: 'Wrong amount' }, 'manager');
  // As if the voucher's MasterID changed in Tally (say, the company was restored from a backup): the one kept points nowhere.
  await pool.query("INSERT INTO tally_sync (doc_type, doc_id, action, state, tally_vch_id, tally_type, tally_date, next_try_at) VALUES ('expense', ?, 'cancel', 'FAILED', '9999', 'Payment', ?, NOW())", [e.id, day]);
  const sent = tally.imports;
  await syncAll(2);
  assert.equal(tally.imports, sent + 1); // the one cancel, refused
  const [[row]] = await pool.query("SELECT state, tally_vch_id FROM tally_sync WHERE doc_type = 'expense' AND doc_id = ? AND action = 'cancel'", [e.id]);
  assert.equal(row.state, 'FAILED');
  assert.equal(row.tally_vch_id, null);
  // Next try (Retry, or the wait is over): looked up first, then cancelled by the right MasterID.
  await pool.query("UPDATE tally_sync SET next_try_at = NOW() WHERE doc_type = 'expense' AND doc_id = ? AND action = 'cancel'", [e.id]);
  await syncAll(3);
  assert.equal((await entry('expense', e.id)).status, 'CANCELLED_IN_TALLY');
  assert.equal((await vch('expense', e.id)).cancelled, true);
});
