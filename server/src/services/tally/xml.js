// Tally's XML language: the requests the helper posts to TallyPrime (http://localhost:9000) and
// reading Tally's answers. Nothing here touches the database, so it can be tested on its own.
//
// Signs follow Tally: a debit is a negative AMOUNT with ISDEEMEDPOSITIVE Yes, a credit is positive
// with ISDEEMEDPOSITIVE No, and every voucher adds up to zero.
// What a real TallyPrime 7.2 did (tried on a test company):
// - It numbers vouchers itself (Purchase 1, 2 ...) and ignores the VOUCHERNUMBER we send.
// - It never exports our REMOTEID (it shows its own GUID there), but it does match it on import: the same
//   voucher sent again alters the one it has ("ALTERED 1") instead of adding a second. So a REMOTEID must
//   never be reused for another entry, and a test copy of the app must never send to the real company.
// - A cancel by voucher number matched only number and date: it cancelled the wrong voucher. Cancels go by
//   MasterID instead (unique; an unknown one is refused).
// Every voucher's narration starts with our document number ("PUR-2026-00012 from the Sunrise app"). That is
// how the app finds it in Tally: to check whether a send whose answer was lost got through, and to learn the
// MasterID for a cancel.
import * as D from '../../utils/decimal.js';

export const DEFAULT_CONFIG = {
  purchase_ledger: 'Purchase',
  cgst_ledger: 'Input CGST',
  sgst_ledger: 'Input SGST',
  igst_ledger: 'Input IGST',
  gst_default: 'local',            // when a GST number is missing: local (CGST + SGST) or interstate (IGST)
  other_charges_ledger: 'Freight Inward',
  cash_ledger: 'Cash',
  bank_ledger: '',                 // for payment modes other than cash, unless mapped one by one
  salary_ledger: 'Salary & Wages',
  advance_ledger: 'Staff Advance',
  godown: 'Main Location',
  bill_wise: true,                 // bill references on supplier ledgers (Maintain balances bill-by-bill)
  purchase_vch: 'Purchase',
  payment_vch: 'Payment',
  journal_vch: 'Journal',
  units: { KG: 'Kg', MT: 'MT', Litre: 'Ltr', Nos: 'Nos' },
};

/** A name or setting Tally needs is missing: the entry waits until someone fills it in. */
export class TallyNameError extends Error {}

const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ENT[c]);
export const unesc = (v) => String(v ?? '')
  .replace(/&#(\d+);/g, (_, n) => (Number(n) < 32 ? '' : String.fromCodePoint(Number(n))))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(lt|gt|quot|apos);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'" })[e])
  .replace(/&amp;/g, '&');

const tdate = (d) => String(d).slice(0, 10).replaceAll('-', '');                 // 20261212
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const tdateAttr = (d) => {
  const s = String(d).replace(/-/g, '').slice(0, 8); // 2026-12-01 or 20261201
  return `${s.slice(6, 8)}-${MONTHS[Number(s.slice(4, 6)) - 1]}-${s.slice(0, 4)}`;
};
/** The start of every narration we send; unique per entry. */
export const marker = (docNo) => `${docNo} from the Sunrise app`;
const amt = (n) => D.fmtMoney(n);
const trimNum = (s) => (String(s).includes('.') ? String(s).replace(/0+$/, '').replace(/\.$/, '') : String(s));
export const remoteId = (docType, docId) => `SUNRISE-${docType.toUpperCase()}-${docId}`;

const need = (value, what) => {
  if (!String(value ?? '').trim()) throw new TallyNameError(`Choose ${what} in Tally settings`);
  return String(value).trim();
};

/** Collects every Tally name a voucher uses, so they can be checked against Tally's own lists. */
function uses() {
  const u = { ledgers: new Set(), items: new Set(), units: new Set(), godowns: new Set(), vchtypes: new Set() };
  u.ledger = (n) => { u.ledgers.add(n); return n; };
  return u;
}

function envelope(company, body) {
  return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`
    + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`
    + `<REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF">${body}</TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}

function ledgerEntry(tag, name, amount, extra = '') {
  return `<${tag}><LEDGERNAME>${esc(name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${amount < 0n ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`
    + `<AMOUNT>${amt(amount)}</AMOUNT>${extra}</${tag}>`;
}
const bill = (type, amount, name) => `<BILLALLOCATIONS.LIST>${name ? `<NAME>${esc(name)}</NAME>` : ''}<BILLTYPE>${type}</BILLTYPE><AMOUNT>${amt(amount)}</AMOUNT></BILLALLOCATIONS.LIST>`;

function voucherHead({ id, vchType, date, number, narration, view, invoice, party, reference }) {
  return `<VOUCHER REMOTEID="${esc(id)}" VCHTYPE="${esc(vchType)}" ACTION="Create" OBJVIEW="${view}">`
    + `<DATE>${tdate(date)}</DATE><EFFECTIVEDATE>${tdate(date)}</EFFECTIVEDATE><VOUCHERTYPENAME>${esc(vchType)}</VOUCHERTYPENAME>`
    + `<VOUCHERNUMBER>${esc(number)}</VOUCHERNUMBER>`
    + (reference ? `<REFERENCE>${esc(reference)}</REFERENCE><REFERENCEDATE>${tdate(date)}</REFERENCEDATE>` : '')
    + (party ? `<PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME>` : '')
    + `<PERSISTEDVIEW>${view}</PERSISTEDVIEW><ISINVOICE>${invoice ? 'Yes' : 'No'}</ISINVOICE>`
    + `<NARRATION>${esc(narration)}</NARRATION>`;
}

/** Two-digit state code at the start of a GST number, or null. */
const stateOf = (gst) => (/^\d{2}/.test(gst || '') ? gst.slice(0, 2) : null);

/**
 * Purchase bill -> Purchase voucher.
 * p: { id, no, date, supplier_invoice_no, notes, party, supplier_gst, company_gst, other_charges, grand_total,
 *      items: [{ item, unit, qty, rate, discount_percent, taxable_amount, gst_percent, gst_amount }] }
 *   item/unit are Tally names, qty and rate are in that unit.
 */
export function purchaseVoucher(p, company, cfg, mode = 'items') {
  const u = uses();
  const vchType = need(cfg.purchase_vch, 'the voucher type for purchases');
  u.vchtypes.add(vchType);
  const party = u.ledger(need(p.party, `the Tally ledger for supplier ${p.supplier_name || ''}`));
  const purchaseLedger = u.ledger(need(cfg.purchase_ledger, 'the purchase ledger'));
  const godown = mode === 'items' ? need(cfg.godown, 'the godown') : null;
  if (godown) u.godowns.add(godown);

  // GST: CGST + SGST inside the state, IGST across states (from the two GST numbers' state codes).
  const [ours, theirs] = [stateOf(p.company_gst), stateOf(p.supplier_gst)];
  const interstate = ours && theirs ? ours !== theirs : cfg.gst_default === 'interstate';
  const taxes = new Map();
  const addTax = (template, what, rate, value) => {
    if (value === 0n) return;
    const name = need(template, `the ${what} ledger`).replace('{rate}', trimNum(rate));
    taxes.set(name, (taxes.get(name) || 0n) + value);
  };

  let lines = '';
  let taxable = 0n;
  for (const it of p.items) {
    const value = D.money(it.taxable_amount);
    taxable += value;
    const gst = D.money(it.gst_amount);
    const pct = D.parse(it.gst_percent || '0', 2);
    if (interstate) addTax(cfg.igst_ledger, 'IGST', D.format(pct, 2), gst);
    else {
      const half = gst / 2n;
      const halfRate = D.format(pct * 5n, 3); // half the rate: 18 -> 9, 5 -> 2.5
      addTax(cfg.cgst_ledger, 'CGST', halfRate, half);
      addTax(cfg.sgst_ledger, 'SGST', halfRate, gst - half);
    }
    if (mode === 'items') {
      const item = need(it.item, `the Tally stock item for ${it.material_name || 'a material'}`);
      const unit = need(it.unit, `the Tally unit for ${it.base_unit || 'a unit'}`);
      u.items.add(item); u.units.add(unit);
      const q = ` ${trimNum(it.qty)} ${unit}`;
      const disc = Number(it.discount_percent || 0) ? `<DISCOUNT>${trimNum(it.discount_percent)}</DISCOUNT>` : '';
      lines += `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${esc(item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>`
        + `<RATE>${trimNum(it.rate)}/${esc(unit)}</RATE>${disc}<AMOUNT>${amt(-value)}</AMOUNT><ACTUALQTY>${esc(q)}</ACTUALQTY><BILLEDQTY>${esc(q)}</BILLEDQTY>`
        + `<BATCHALLOCATIONS.LIST><GODOWNNAME>${esc(godown)}</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><AMOUNT>${amt(-value)}</AMOUNT>`
        + `<ACTUALQTY>${esc(q)}</ACTUALQTY><BILLEDQTY>${esc(q)}</BILLEDQTY></BATCHALLOCATIONS.LIST>`
        + `<ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>${esc(purchaseLedger)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>${amt(-value)}</AMOUNT></ACCOUNTINGALLOCATIONS.LIST>`
        + `</ALLINVENTORYENTRIES.LIST>`;
    }
  }

  const tag = mode === 'items' ? 'LEDGERENTRIES.LIST' : 'ALLLEDGERENTRIES.LIST';
  const total = D.money(p.grand_total);
  let ledgers = ledgerEntry(tag, party, total, cfg.bill_wise ? bill('New Ref', total, p.supplier_invoice_no) : '');
  if (mode !== 'items') ledgers += ledgerEntry(tag, purchaseLedger, -taxable);
  for (const [name, value] of taxes) ledgers += ledgerEntry(tag, u.ledger(name), -value);
  const other = D.money(p.other_charges || '0');
  if (other !== 0n) ledgers += ledgerEntry(tag, u.ledger(need(cfg.other_charges_ledger, 'the ledger for other charges')), -other);

  // The bill must add up exactly, or Tally refuses it.
  let gstTotal = 0n; for (const v of taxes.values()) gstTotal += v;
  if (taxable + gstTotal + other !== total) throw new Error(`${p.no}: items, GST and other charges do not add up to the bill total`);

  const view = mode === 'items' ? 'Invoice Voucher View' : 'Accounting Voucher View';
  const narration = `${marker(p.no)}. Supplier bill ${p.supplier_invoice_no}${p.notes ? `. ${p.notes}` : ''}`;
  const body = voucherHead({ id: p.id, vchType, date: p.date, number: p.no, narration, view, invoice: mode === 'items', party, reference: p.supplier_invoice_no })
    + (mode === 'items' ? ledgers + lines : ledgers) + '</VOUCHER>';
  return { xml: envelope(company, body), uses: u };
}

/** Money paid out: one or more debits, credited to the cash or bank ledger. Payment voucher, or Journal when no money moved. */
function moneyVoucher({ id, no, date, narration, debits, credits, cashLedger, cash }, company, cfg) {
  const u = uses();
  const vchType = need(cash > 0n ? cfg.payment_vch : cfg.journal_vch, cash > 0n ? 'the voucher type for payments' : 'the voucher type for journals');
  u.vchtypes.add(vchType);
  const tag = 'ALLLEDGERENTRIES.LIST';
  let ledgers = '';
  let sum = 0n;
  for (const d of debits) { ledgers += ledgerEntry(tag, u.ledger(d.ledger), -d.amount, d.extra || ''); sum -= d.amount; }
  for (const c of credits) { ledgers += ledgerEntry(tag, u.ledger(c.ledger), c.amount); sum += c.amount; }
  if (cash > 0n) { ledgers += ledgerEntry(tag, u.ledger(cashLedger), cash); sum += cash; }
  if (sum !== 0n) throw new Error(`${no}: the amounts do not add up`);
  const view = 'Accounting Voucher View';
  const body = voucherHead({ id, vchType, date, number: no, narration, view, invoice: false }) + ledgers + '</VOUCHER>';
  return { xml: envelope(company, body), uses: u };
}

/** Supplier payment. p: { id, no, date, party, money_ledger, amount, reference, mode, allocations: [{ bill, amount }] } (bill null = opening balance) */
export function paymentVoucher(p, company, cfg) {
  const amount = D.money(p.amount);
  const refs = cfg.bill_wise
    ? p.allocations.map((a) => (a.bill ? bill('Agst Ref', -D.money(a.amount), a.bill) : bill('On Account', -D.money(a.amount)))).join('')
    : '';
  const narration = [marker(p.no), p.mode, p.reference && `Ref ${p.reference}`, p.cheque_no && `Cheque ${p.cheque_no}`, p.notes].filter(Boolean).join('. ');
  return moneyVoucher({
    id: p.id, no: p.no, date: p.date, narration,
    debits: [{ ledger: need(p.party, `the Tally ledger for supplier ${p.supplier_name || ''}`), amount, extra: refs }],
    credits: [], cashLedger: need(p.money_ledger, `the Tally ledger for payment mode ${p.mode}`), cash: amount,
  }, company, cfg);
}

/** Expense. e: { id, no, date, ledger, money_ledger, amount, mode, paid_to, reference, notes, type } */
export function expenseVoucher(e, company, cfg) {
  const amount = D.money(e.amount);
  const narration = [marker(e.no), e.type, e.paid_to && `Paid to ${e.paid_to}`, e.reference && `Ref ${e.reference}`, e.notes].filter(Boolean).join('. ');
  return moneyVoucher({
    id: e.id, no: e.no, date: e.date, narration,
    debits: [{ ledger: need(e.ledger, `the Tally ledger for expense type ${e.type}`), amount }],
    credits: [], cashLedger: need(e.money_ledger, `the Tally ledger for payment mode ${e.mode}`), cash: amount,
  }, company, cfg);
}

/**
 * Labour advance or salary. l: { id, no, date, type: ADVANCE|SALARY, name, advance_ledger, money_ledger,
 *   amount, earned, extra, advance_cut, month, mode, notes }
 * Salary: Dr salary (earned + extra), Cr advance ledger (advance cut), Cr cash (paid).
 */
export function labourVoucher(l, company, cfg) {
  const cash = D.money(l.amount);
  const advanceLedger = need(l.advance_ledger, `the advance ledger for ${l.name}`);
  const narration = [marker(l.no), l.type === 'ADVANCE' ? `Advance to ${l.name}` : `Salary of ${l.name}${l.month ? ` for ${l.month}` : ''}`, l.mode, l.notes].filter(Boolean).join('. ');
  const moneyLedger = cash > 0n ? need(l.money_ledger, `the Tally ledger for payment mode ${l.mode}`) : null;
  if (l.type === 'ADVANCE') {
    return moneyVoucher({ id: l.id, no: l.no, date: l.date, narration, debits: [{ ledger: advanceLedger, amount: cash }], credits: [], cashLedger: moneyLedger, cash }, company, cfg);
  }
  const cut = D.money(l.advance_cut || '0');
  return moneyVoucher({
    id: l.id, no: l.no, date: l.date, narration,
    debits: [{ ledger: need(cfg.salary_ledger, 'the salary ledger'), amount: D.money(l.earned) + D.money(l.extra || '0') }],
    credits: cut > 0n ? [{ ledger: advanceLedger, amount: cut }] : [],
    cashLedger: moneyLedger, cash,
  }, company, cfg);
}

/** Cancel a voucher we sent, by Tally's MasterID (found in Tally first).
 *  Not by voucher number: a real TallyPrime matched only number and date, ignored the type, and cancelled a
 *  Purchase no. 1 instead of the Payment no. 1 of that day. A MasterID is unique in the company, and one that
 *  does not exist is refused. */
export function cancelVoucher({ docNo, masterId, tallyType, tallyDate, reason }, company) {
  if (!/^\d+$/.test(String(masterId || ''))) throw new Error('Tally\'s ID for this voucher is not known, so it is not cancelled');
  const body = `<VOUCHER DATE="${tdateAttr(tallyDate)}" TAGNAME="MasterID" TAGVALUE="${masterId}" VCHTYPE="${esc(tallyType)}" ACTION="Cancel">`
    + `<NARRATION>${esc(`${marker(docNo)}. Cancelled in the Sunrise app${reason ? `: ${reason}` : ''}`)}</NARRATION></VOUCHER>`;
  return { xml: envelope(company, body), uses: uses() };
}

/** Ask Tally for the vouchers of that day whose narration starts with our document number.
 *  Only that day is searched, so the request stays light however many vouchers the company has. */
export function findRequest(docNo, company, date) {
  const mark = marker(docNo);
  const day = String(date).replace(/-/g, '').slice(0, 8);
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>SunriseFind</ID></HEADER>`
    + `<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>`
    + `<SVFROMDATE>${day}</SVFROMDATE><SVTODATE>${day}</SVTODATE></STATICVARIABLES>`
    + `<TDL><TDLMESSAGE><COLLECTION NAME="SunriseFind" ISMODIFY="No"><TYPE>Voucher</TYPE>`
    + `<FETCH>DATE, VOUCHERNUMBER, VOUCHERTYPENAME, MASTERID, ISCANCELLED, NARRATION</FETCH><FILTER>SunriseFindF</FILTER></COLLECTION>`
    + `<SYSTEM TYPE="Formulae" NAME="SunriseFindF">$$StringPart:$Narration:0:${mark.length} = "${esc(mark)}"</SYSTEM>`
    + `</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}

/** Our vouchers in a find answer (checked here too, whatever Tally's filter did). */
export function parseFound(xml, docNo) {
  const mark = marker(docNo);
  const out = [];
  for (const m of String(xml).matchAll(/<VOUCHER(\s[^>]*)?>([\s\S]*?)<\/VOUCHER>/g)) {
    const g = (t) => { const c = m[2].match(new RegExp(`<${t}(?:\\s[^>]*)?>([^<]*)</${t}>`)); return c ? unesc(c[1]).trim() : ''; };
    const narration = g('NARRATION');
    if (narration !== mark && !narration.startsWith(`${mark}.`)) continue;
    out.push({ date: g('DATE'), no: g('VOUCHERNUMBER'), type: g('VOUCHERTYPENAME'), masterId: g('MASTERID'), cancelled: /^yes$/i.test(g('ISCANCELLED')), narration });
  }
  return out;
}

/** Ask Tally for a list (companies, ledgers, stock items...). */
export function collectionRequest(id, type, fetch, company) {
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER>`
    + `<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>`
    + (company ? `<SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>` : '')
    + `</STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch}</FETCH></COLLECTION>`
    + `</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}

/** The objects in a collection answer: [{ name, ...child fields asked for }]. */
export function parseCollection(xml, tag, fields = []) {
  const out = [];
  const re = new RegExp(`<${tag}(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
  for (const m of String(xml).matchAll(re)) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const child = (f) => { const c = inner.match(new RegExp(`<${f}(?:\\s[^>]*)?>([\\s\\S]*?)</${f}>`)); return c ? unesc(c[1]).trim() : ''; };
    const name = unesc((attrs.match(/\sNAME="([^"]*)"/) || [])[1] || '').trim() || child('NAME');
    if (!name) continue;
    const row = { name };
    for (const f of fields) row[f.toLowerCase()] = child(f);
    out.push(row);
  }
  return out;
}

/** Tally's answer to an import: what it created or changed, and its error lines. */
export function parseImportResponse(xml) {
  const text = String(xml || '');
  const num = (tag) => Number((text.match(new RegExp(`<${tag}>\\s*(-?\\d+)\\s*</${tag}>`)) || [])[1] || 0);
  const messages = [...text.matchAll(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/g)].map((m) => unesc(m[1]).trim()).filter(Boolean);
  const r = {
    created: num('CREATED'), altered: num('ALTERED'), deleted: num('DELETED'), cancelled: num('CANCELLED'),
    ignored: num('IGNORED'), errors: num('ERRORS'), exceptions: num('EXCEPTIONS'),
    vchId: (text.match(/<LASTVCHID>\s*(\d+)\s*<\/LASTVCHID>/) || [])[1] || null, messages,
  };
  const known = /<(CREATED|ALTERED|ERRORS|LINEERROR)>/.test(text);
  if (!known) messages.push(text.trim() ? `Tally gave an unexpected answer: ${text.trim().slice(0, 200)}` : 'Tally gave no answer');
  // "Ignored" without errors: Tally already had this voucher (an earlier send got through), which is what we want.
  r.ok = known && r.errors === 0 && r.exceptions === 0 && messages.length === 0
    && r.created + r.altered + r.deleted + r.cancelled + r.ignored > 0;
  if (r.ok && r.ignored && !r.created && !r.altered) r.note = 'Tally already had this entry';
  // Only Tally's own company-selection errors, not any refusal that happens to name a "... Company" ledger.
  r.companyNotOpen = messages.some((m) => /SVCurrentCompany|^\s*(no\s+)?compan(y|ies)\s+(is\s+|are\s+)?not\s+(open|loaded)/i.test(m));
  return r;
}
