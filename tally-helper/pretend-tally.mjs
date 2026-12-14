#!/usr/bin/env node
// A pretend TallyPrime for trying the Tally link without Tally (or without touching a real company).
// It answers the helper the way TallyPrime's XML server does and is strict where Tally is strict:
// a voucher must add up to zero, every ledger / stock item / unit / voucher type must exist, the company
// must be the open one. Like the real TallyPrime, it numbers vouchers itself, cancels by MasterID, and answers
// the app's "find" request (vouchers whose narration starts with a document number). Unlike the real one it
// does not match the app's REMOTEID, so a voucher sent twice shows twice here.
// Open http://localhost:9090 in a browser for its Day Book, and to add ledgers or stock items.
//
//   node tally-helper/pretend-tally.mjs [port] [company name]
import http from 'node:http';

const PORT = Number(process.argv[2]) || 9090;
const COMPANY = process.argv[3] || 'Sunrise Test Co';
const tally = {
  open: [COMPANY],
  ledgers: ['Shree Metals & Co', 'Pune Alloys', 'Purchase', 'Input CGST', 'Input SGST', 'Input IGST', 'Freight Inward',
    'Cash', 'HDFC Bank', 'Electricity', 'Water Charges', 'Diesel', 'Salary & Wages', 'Staff Advance'],
  items: ['Scrap', 'Ramming mass', 'Coal'],
  units: ['MT', 'Kgs', 'Kg', 'Ltr', 'Nos'],
  godowns: ['Main Location'],
  vchtypes: ['Purchase', 'Payment', 'Journal'],
  vouchers: [], // { no, type, date, narration, lines, items, cancelled, at }
};

const money = (s) => Math.round(Number(s) * 100);
const rupees = (p) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const has = (list, n) => list.some((x) => x.toLowerCase() === n.toLowerCase());
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const html = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const answer = (r) => `<RESPONSE><CREATED>${r.created || 0}</CREATED><ALTERED>${r.altered || 0}</ALTERED><DELETED>0</DELETED>`
  + `<LASTVCHID>${r.id || 0}</LASTVCHID><LASTMID>0</LASTMID><COMBINED>0</COMBINED><IGNORED>0</IGNORED><ERRORS>${r.error ? 1 : 0}</ERRORS>`
  + `<CANCELLED>${r.cancelled || 0}</CANCELLED><EXCEPTIONS>${r.exception ? 1 : 0}</EXCEPTIONS>${r.error || r.exception ? `<LINEERROR>${html(r.error || r.exception)}</LINEERROR>` : ''}</RESPONSE>`;
const list = (tag, names) => `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION>${
  names.map((n) => `<${tag} NAME="${n.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" RESERVEDNAME=""><PARENT TYPE="String">Group</PARENT></${tag}>`).join('')
}</COLLECTION></DATA></BODY></ENVELOPE>`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function findAnswer(xml) {
  const m = xml.match(/\$\$StringPart:\$Narration:0:(\d+) = "([^"]*)"/);
  const mark = m ? unesc(m[2]) : null;
  const day = (xml.match(/<SVFROMDATE>(\d{8})</) || [])[1];
  const rows = tally.vouchers.filter((v) => (!day || v.date === day) && mark !== null && v.narration.slice(0, Number(m[1])) === mark).map((v) => `<VOUCHER VCHTYPE="${html(v.type)}">`
    + `<DATE TYPE="Date">${v.date}</DATE><NARRATION TYPE="String">${html(v.narration)}</NARRATION><VOUCHERTYPENAME>${html(v.type)}</VOUCHERTYPENAME>`
    + `<VOUCHERNUMBER>${v.no}</VOUCHERNUMBER><MASTERID TYPE="Number"> ${tally.vouchers.indexOf(v) + 1}</MASTERID><ISCANCELLED TYPE="Logical">${v.cancelled ? 'Yes' : 'No'}</ISCANCELLED></VOUCHER>`);
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION>${rows.join('')}</COLLECTION></DATA></BODY></ENVELOPE>`;
}
const log = (...a) => console.log(new Date().toLocaleTimeString('en-IN'), ...a);

function importVoucher(xml) {
  const company = unesc((xml.match(/<SVCURRENTCOMPANY>([^<]*)</) || [])[1] || '');
  if (!tally.open.includes(company)) return answer({ error: `Could not set 'SVCurrentCompany' to '${company}'` });
  // Like the real one: a cancel names the voucher by its MasterID; an unknown one is refused.
  const cancel = xml.match(/<VOUCHER DATE="[^"]*" TAGNAME="MasterID" TAGVALUE="(\d+)" VCHTYPE="[^"]+" ACTION="Cancel"/);
  if (cancel) {
    const v = tally.vouchers[Number(cancel[1]) - 1];
    if (!v) return answer({ exception: 'The date 0-0-0 is Out of Range!' });
    v.cancelled = true;
    const cancelledId = Number(cancel[1]); v.at = new Date();
    log(`Cancelled ${v.type} no. ${v.no}`);
    return answer({ altered: 1, id: cancelledId });
  }
  const head = xml.match(/<VOUCHER [^>]*VCHTYPE="([^"]+)" ACTION="Create"/);
  if (!head) return answer({ error: 'No voucher in the request' });
  const vchType = unesc(head[1]);
  if (!has(tally.vchtypes, vchType)) return answer({ error: `Voucher type '${vchType}' does not exist` });
  let total = 0;
  const items = [];
  for (const inv of xml.matchAll(/<ALLINVENTORYENTRIES\.LIST>([\s\S]*?)<\/ALLINVENTORYENTRIES\.LIST>/g)) {
    const b = inv[1];
    const item = unesc(b.match(/<STOCKITEMNAME>([^<]*)</)[1]);
    if (!has(tally.items, item)) return answer({ error: `Stock item '${item}' does not exist` });
    const qtyText = unesc(b.match(/<BILLEDQTY>([^<]*)</)[1]).trim();
    const unit = qtyText.split(' ').slice(1).join(' ');
    if (!has(tally.units, unit)) return answer({ error: `Unit '${unit}' does not exist` });
    const amounts = [...b.matchAll(/<AMOUNT>([^<]*)<\/AMOUNT>/g)].map((m) => money(m[1]));
    if (new Set(amounts).size !== 1) return answer({ error: `Item ${item}: the amounts differ` });
    const rate = Number(b.match(/<RATE>([\d.]+)\//)[1]);
    const qty = Number(qtyText.split(' ')[0]);
    const disc = Number((b.match(/<DISCOUNT>([\d.]+)</) || [0, 0])[1]);
    if (Math.abs(Math.round(qty * rate * (1 - disc / 100) * 100) + amounts[0]) > 100) return answer({ error: `Item ${item}: quantity x rate does not give the amount` });
    items.push({ item, qty: qtyText, rate, amount: -amounts[0] });
    total += amounts[0];
  }
  const lines = [];
  const ledgerPart = xml.replace(/<ALLINVENTORYENTRIES\.LIST>[\s\S]*?<\/ALLINVENTORYENTRIES\.LIST>/g, '');
  for (const e of ledgerPart.matchAll(/<LEDGERNAME>([^<]*)<\/LEDGERNAME><ISDEEMEDPOSITIVE>(Yes|No)<\/ISDEEMEDPOSITIVE><AMOUNT>([^<]*)<\/AMOUNT>/g)) {
    const [, name, positive, value] = e;
    const ledger = unesc(name);
    if (!has(tally.ledgers, ledger)) return answer({ error: `Ledger '${ledger}' does not exist` });
    if ((positive === 'Yes') !== (money(value) < 0)) return answer({ error: `Ledger ${ledger}: debit/credit sign is wrong` });
    lines.push({ ledger, amount: money(value) });
    total += money(value);
  }
  if (total !== 0) return answer({ error: `Voucher totals do not match (difference ${rupees(total)})` });
  const v = {
    no: String(tally.vouchers.filter((x) => x.type === vchType).length + 1), type: vchType, date: (xml.match(/<DATE>(\d{8})</) || [])[1] || '',
    narration: unesc((xml.match(/<NARRATION>([^<]*)</) || [])[1] || ''), lines, items, cancelled: false, at: new Date(),
  };
  tally.vouchers.push(v);
  log(`Created ${v.type} no. ${v.no}: ${v.narration.slice(0, 40)}`);
  return answer({ created: 1, id: tally.vouchers.length });
}

function dayBook() {
  const d = (s) => (s ? `${s.slice(6, 8)}-${s.slice(4, 6)}-${s.slice(0, 4)}` : '');
  const rows = [...tally.vouchers].reverse().map((v) => `<tr class="${v.cancelled ? 'x' : ''}">
    <td>${d(v.date)}</td><td><b>${html(v.type)} no. ${html(v.no)}</b>${v.cancelled ? '<br><span class=c>CANCELLED</span>' : ''}</td>
    <td>${v.lines.map((l) => `<div>${l.amount < 0 ? 'Dr' : 'Cr'} ${html(l.ledger)} <span class=n>${rupees(Math.abs(l.amount))}</span></div>`).join('')}
      ${v.items.map((i) => `<div class=i>${html(i.item)}: ${html(i.qty)} @ ${i.rate} <span class=n>${rupees(i.amount)}</span></div>`).join('')}</td>
    <td><small>${html(v.narration)}</small></td></tr>`).join('');
  const names = (title, key) => `<div><h3>${title}</h3><p>${tally[key].map(html).join(', ')}</p></div>`;
  return `<!doctype html><meta charset=utf-8><meta http-equiv=refresh content=5><title>Pretend Tally</title>
<style>body{font:14px system-ui;margin:24px;color:#222;max-width:1100px}h1{margin:0}table{border-collapse:collapse;width:100%;margin-top:12px}
td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left;vertical-align:top}.n{float:right;font-variant-numeric:tabular-nums}.i{color:#555}
.x{background:#fff3f3}.c{color:#b00;font-weight:600}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 24px}h3{margin:12px 0 2px;font-size:14px}p{margin:0;color:#444}
form{margin-top:14px;display:flex;gap:8px}input,select,button{font:inherit;padding:6px}</style>
<h1>Pretend Tally</h1><p>Company open: <b>${html(tally.open.join(', '))}</b>. Not real TallyPrime: nothing here is saved. This page refreshes every 5 seconds.</p>
<h2>Day Book (${tally.vouchers.length})</h2>
<table><tr><th>Date</th><th>Voucher</th><th>Entries</th><th>Narration</th></tr>${rows || '<tr><td colspan=4>No vouchers yet</td></tr>'}</table>
<h2>Masters</h2><div class=g>${names('Ledgers', 'ledgers')}${names('Stock items', 'items')}${names('Units', 'units')}${names('Godowns', 'godowns')}${names('Voucher types', 'vchtypes')}</div>
<form method=post action=/masters><select name=kind><option value=ledgers>Ledger</option><option value=items>Stock item</option><option value=units>Unit</option></select>
<input name=name placeholder="Name, exactly" required><button>Create in pretend Tally</button></form>`;
}

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    if (req.method === 'POST' && req.url === '/masters') {
      const f = new URLSearchParams(body);
      const name = (f.get('name') || '').trim();
      if (name && tally[f.get('kind')] && !has(tally[f.get('kind')], name)) { tally[f.get('kind')].push(name); log(`Created ${f.get('kind')} "${name}"`); }
      return res.writeHead(303, { Location: '/' }).end();
    }
    if (req.method === 'GET' && /text\/html/.test(req.headers.accept || '')) return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(dayBook());
    let out = '<RESPONSE>TallyPrime Server is Running</RESPONSE>';
    if (req.method === 'POST' && /<TALLYREQUEST>Export/.test(body)) {
      const type = (body.match(/<TYPE>(\w+)<\/TYPE><FETCH>/) || [])[1];
      const map = { Company: ['COMPANY', tally.open], Ledger: ['LEDGER', tally.ledgers], StockItem: ['STOCKITEM', tally.items],
        Unit: ['UNIT', tally.units], Godown: ['GODOWN', tally.godowns], VoucherType: ['VOUCHERTYPE', tally.vchtypes] }[type];
      out = type === 'Voucher' ? findAnswer(body) : map ? list(...map) : list('X', []);
    } else if (req.method === 'POST') out = importVoucher(body);
    res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' }).end(out);
  });
}).listen(PORT, '127.0.0.1', () => log(`Pretend Tally on http://localhost:${PORT}, company "${COMPANY}". Open it in a browser for the Day Book.`));
