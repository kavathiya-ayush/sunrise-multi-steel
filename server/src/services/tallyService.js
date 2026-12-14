// The Tally link (option C). A helper program on the PC that runs TallyPrime calls in every half minute:
//   GET  /api/tally/helper/work     -> requests to post to Tally (lists to read, vouchers to create or cancel)
//   POST /api/tally/helper/results  <- Tally's answers
// Entries are only ever added or cancelled, so what still has to go to Tally is worked out from the entries
// themselves (dated on or after the start date) and tally_sync, which records each send.
// A voucher handed out is leased for 3 minutes and marked "unsure" until Tally's answer arrives. If no answer
// comes (helper or internet down mid-way), the app first asks Tally whether it has the voucher (found by the
// document number at the start of its narration) and only sends it again if Tally does not.
// A cancel first looks the voucher up to get Tally's MasterID, then cancels by it (see tally/xml.js).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { query, withTransaction, audit } from '../config/db.js';
import * as D from '../utils/decimal.js';
import { toBaseQty } from '../utils/units.js';
import { HttpError } from '../utils/http.js';
import { getSettings as companySettings } from './settingsService.js';
import {
  DEFAULT_CONFIG, TallyNameError, collectionRequest, parseCollection, parseImportResponse, remoteId,
  purchaseVoucher, paymentVoucher, expenseVoucher, labourVoucher, cancelVoucher, findRequest, parseFound,
} from './tally/xml.js';

export const HELPER_VERSION = 1;
const POLL_SECONDS = 30;
const BATCH = 10;
const NAMES_EVERY_MIN = 10;
const DONE = ['SENT', 'BY_HAND'];
const json = (v, fallback) => { try { return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// Why each waiting entry cannot go yet, remembered for a minute so the screens' refreshes and the helper's
// rounds do not rebuild every waiting voucher each time. Forgotten whenever names, settings or sends change.
const checked = new Map();
const forget = () => checked.clear();

// ---------- settings ----------

export async function loadSettings() {
  const [row] = await query('SELECT * FROM tally_settings WHERE id = 1');
  if (!row) throw new Error('Tally settings are missing. Run: npm --prefix server run db:migrate');
  const cfg = { ...DEFAULT_CONFIG, ...json(row.config, {}) };
  cfg.units = { ...DEFAULT_CONFIG.units, ...(json(row.config, {}).units || {}) };
  return {
    enabled: Boolean(row.enabled), company_name: row.company_name, start_date: row.start_date, purchase_mode: row.purchase_mode,
    config: cfg, has_helper: Boolean(row.helper_code_hash), helper_seen_at: row.helper_seen_at, helper: json(row.helper_info, null),
    companies: json(row.tally_companies, null), names: json(row.tally_names, null), names_at: row.names_at, names_wanted: Boolean(row.names_wanted),
  };
}

export async function updateSettings(d, user) {
  const s = await loadSettings();
  const config = { ...s.config, ...d.config, units: { ...s.config.units, ...(d.config?.units || {}) } };
  const start = d.start_date || s.start_date || (d.enabled ? new Date().toLocaleDateString('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata' }) : null);
  if (d.enabled && !d.company_name?.trim()) throw new HttpError(400, 'Enter the company name exactly as it shows in Tally', { company_name: 'Enter the company name exactly as it shows in Tally' });
  await withTransaction(async (conn) => {
    await conn.query('UPDATE tally_settings SET enabled = ?, company_name = ?, start_date = ?, purchase_mode = ?, config = ?, names_wanted = 1 WHERE id = 1',
      [d.enabled ? 1 : 0, d.company_name?.trim() || null, start, d.purchase_mode, JSON.stringify(config)]);
    await audit(conn, user.id, 'UPDATED', 'tally_settings', 1, { enabled: d.enabled, company_name: d.company_name, start_date: start });
  });
  forget();
  return overview();
}

/** A new code for the helper. The old one stops working. Shown once; only its hash is kept. */
export async function newHelperCode(user) {
  const code = `sts_${randomBytes(24).toString('base64url')}`;
  await withTransaction(async (conn) => {
    await conn.query('UPDATE tally_settings SET helper_code_hash = ?, names_wanted = 1 WHERE id = 1', [sha256(code)]);
    await audit(conn, user.id, 'HELPER_CODE', 'tally_settings', 1, {});
  });
  return { code };
}

/** Middleware for the helper's calls: its own code, not a user login. */
export async function helperAuth(req, _res, next) {
  const code = req.headers.authorization?.replace(/^Bearer /, '') || '';
  const [row] = await query('SELECT helper_code_hash AS h FROM tally_settings WHERE id = 1');
  const ok = row?.h && code && timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(row.h));
  if (!ok) throw new HttpError(401, 'This Tally helper is not connected. In the app open Settings, Tally and make a new code');
  next();
}

// ---------- names: what Tally calls our things ----------

const NAME_KINDS = ['supplier', 'material', 'expense_type', 'payment_mode', 'account', 'labourer'];

async function nameMap() {
  const map = {};
  for (const k of NAME_KINDS) map[k] = new Map();
  for (const r of await query('SELECT kind, ref, tally_name FROM tally_names')) map[r.kind].set(String(r.ref), r.tally_name);
  return map;
}

/** Cash or bank ledger for a payment: its account if mapped, else its mode, else Cash / the bank ledger. */
function moneyLedger(names, cfg, mode, account) {
  return (account && names.account.get(account)) || names.payment_mode.get(mode)
    || (/cash/i.test(mode || '') ? cfg.cash_ledger : cfg.bank_ledger) || '';
}

/** Every name the accountant may need to match, with what will be sent and whether Tally has it. */
export async function listNames() {
  const [s, names, settings] = [await loadSettings(), await nameMap(), await companySettings()];
  const tallyHas = (list) => (n) => (s.names ? (s.names[list] || []).some((x) => same(x.name, n)) : null);
  const ledger = tallyHas('ledgers'), item = tallyHas('items');
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  const rows = [];
  const add = (kind, ref, label, fallback, check, extra = {}) => {
    const mapped = names[kind].get(String(ref));
    const tally_name = mapped || fallback || '';
    rows.push({ kind, ref: String(ref), label, tally_name, mapped: Boolean(mapped), default_name: fallback || '', in_tally: tally_name ? check(tally_name) : false, ...extra });
  };
  for (const r of await query('SELECT id, code, name, is_active FROM suppliers ORDER BY name')) add('supplier', r.id, r.name, r.name, ledger, { note: r.code, active: Boolean(r.is_active) });
  for (const r of await query('SELECT id, code, name, base_unit, is_active FROM materials ORDER BY name')) add('material', r.id, r.name, r.name, item, { note: `${r.code}, ${r.base_unit}`, active: Boolean(r.is_active) });
  const types = await query('SELECT name FROM expense_types UNION SELECT DISTINCT expense_type FROM expenses');
  for (const t of uniq(types.map((r) => r.name)).sort()) add('expense_type', t, t, t, ledger);
  const modes = await query('SELECT DISTINCT payment_mode AS m FROM payments UNION SELECT DISTINCT payment_mode FROM expenses UNION SELECT DISTINCT payment_mode FROM labour_payments');
  for (const m of uniq([...settings.payment_modes, ...modes.map((r) => r.m)])) add('payment_mode', m, m, /cash/i.test(m) ? s.config.cash_ledger : s.config.bank_ledger, ledger);
  const accounts = await query('SELECT DISTINCT account AS a FROM payments WHERE account IS NOT NULL');
  for (const a of uniq([...settings.payment_accounts, ...accounts.map((r) => r.a)])) add('account', a, a, '', ledger, { note: 'Used before the payment mode when a payment names this account' });
  for (const r of await query('SELECT id, name, is_active FROM labourers ORDER BY name')) add('labourer', r.id, r.name, s.config.advance_ledger, ledger, { note: 'Advance ledger', active: Boolean(r.is_active) });
  return { rows, tally_known: Boolean(s.names), names_at: s.names_at, tally: s.names };
}

export async function setName({ kind, ref, tally_name }, user) {
  if (!NAME_KINDS.includes(kind)) throw new HttpError(400, 'Unknown kind of name');
  const name = String(tally_name || '').trim();
  await withTransaction(async (conn) => {
    if (name) await conn.query('INSERT INTO tally_names (kind, ref, tally_name) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE tally_name = VALUES(tally_name)', [kind, String(ref), name]);
    else await conn.query('DELETE FROM tally_names WHERE kind = ? AND ref = ?', [kind, String(ref)]);
    await audit(conn, user.id, 'UPDATED', 'tally_name', `${kind}:${ref}`, { tally_name: name || null });
  });
  forget();
  return { ok: true };
}

// ---------- which entries still need Tally ----------

const ENTRIES_SQL = `
  SELECT d.*, c.state AS c_state, c.attempts AS c_attempts, c.last_error AS c_error, c.sent_at AS c_sent, c.unsure AS c_unsure,
         c.lease_until > NOW() AS c_leased, (c.next_try_at IS NULL OR c.next_try_at <= NOW()) AS c_due,
         x.state AS x_state, x.attempts AS x_attempts, x.last_error AS x_error, x.sent_at AS x_sent, x.unsure AS x_unsure,
         x.lease_until > NOW() AS x_leased, (x.next_try_at IS NULL OR x.next_try_at <= NOW()) AS x_due,
         x.tally_vch_id AS x_tally_id, x.tally_type AS x_tally_type, x.tally_date AS x_tally_date
  FROM (
    SELECT 'purchase' AS doc_type, p.id AS doc_id, p.purchase_no AS doc_no, p.purchase_date AS doc_date,
           p.status = 'CANCELLED' AS cancelled, p.grand_total AS amount, s.name AS party, p.created_at
      FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
    UNION ALL SELECT 'payment', p.id, p.payment_no, p.payment_date, p.status = 'CANCELLED', p.amount, s.name, p.created_at
      FROM payments p JOIN suppliers s ON s.id = p.supplier_id
    UNION ALL SELECT 'expense', e.id, e.expense_no, e.expense_date, e.status = 'CANCELLED', e.amount, e.expense_type, e.created_at
      FROM expenses e
    UNION ALL SELECT 'labour', l.id, l.entry_no, l.pay_date, l.status = 'CANCELLED', l.amount, w.name, l.created_at
      FROM labour_payments l JOIN labourers w ON w.id = l.labourer_id
  ) d
  LEFT JOIN tally_sync c ON c.doc_type = d.doc_type AND c.doc_id = d.doc_id AND c.action = 'create'
  LEFT JOIN tally_sync x ON x.doc_type = d.doc_type AND x.doc_id = d.doc_id AND x.action = 'cancel'
  WHERE d.doc_date >= ?`;

/** Where an entry stands with Tally, and the next thing to send for it (if any). */
export function standing(r) {
  const step = (p, action) => {
    const st = r[`${p}_state`];
    // unsure: handed to the helper and no clear answer came back, so Tally may have it: look before sending again.
    // A cancel always looks first, for Tally's own number of the voucher.
    const unsure = Boolean(Number(r[`${p}_unsure`]));
    const find = unsure || (action === 'cancel' && !r.x_tally_id);
    const base = { action, attempts: Number(r[`${p}_attempts`] || 0), error: r[`${p}_error`] || null, handed: unsure, find };
    if (!st) return { ...base, status: 'WAITING', due: true };
    if (st === 'SENDING') return r[`${p}_leased`] ? { ...base, status: 'SENDING', due: false } : { ...base, status: 'WAITING', due: true };
    // Not yet refused by Tally (only Tally off or the company closed): still waiting, with the reason shown.
    return { ...base, status: base.attempts ? 'FAILED' : 'WAITING', due: Boolean(Number(r[`${p}_due`])) };
  };
  const cancelled = Boolean(Number(r.cancelled));
  if (!DONE.includes(r.c_state)) {
    if (!cancelled) return step('c', 'create');
    // Cancelled before Tally confirmed it. If it was handed out and no answer came, Tally may have it:
    // look it up (it is then marked sent), and the cancel follows.
    return Number(r.c_unsure) ? step('c', 'create') : { status: 'NOT_NEEDED' };
  }
  if (!cancelled) return { status: r.c_state === 'BY_HAND' ? 'BY_HAND' : 'SENT', sent_at: r.c_sent };
  if (DONE.includes(r.x_state)) return { status: r.x_state === 'BY_HAND' ? 'BY_HAND' : 'CANCELLED_IN_TALLY', sent_at: r.x_sent };
  return step('x', 'cancel');
}

async function entries(s) {
  if (!s.start_date) return [];
  return (await query(`${ENTRIES_SQL} ORDER BY d.doc_date, d.created_at, d.doc_id`, [s.start_date])).map((r) => ({ ...r, ...standing(r) }));
}

// ---------- building vouchers ----------

const VCH_TYPE = (cfg, docType, labourCash) => (docType === 'purchase' ? cfg.purchase_vch
  : docType === 'labour' && !labourCash ? cfg.journal_vch : cfg.payment_vch);

async function loadDoc(docType, id, names, cfg, company) {
  if (docType === 'purchase') {
    const [p] = await query('SELECT p.*, s.name AS supplier_name, s.gst_number AS supplier_gst FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?', [id]);
    const items = await query(`SELECT i.*, m.name AS material_name, m.base_unit FROM purchase_items i JOIN materials m ON m.id = i.material_id
      WHERE i.purchase_id = ? ORDER BY i.id`, [id]);
    return {
      kind: 'purchase', id: remoteId('purchase', id), no: p.purchase_no, date: p.purchase_date, supplier_invoice_no: p.supplier_invoice_no, notes: p.notes,
      party: names.supplier.get(String(p.supplier_id)) || p.supplier_name, supplier_name: p.supplier_name,
      supplier_gst: p.supplier_gst, company_gst: company.gst_number, other_charges: p.other_charges, grand_total: p.grand_total,
      cancelled: p.status === 'CANCELLED', reason: p.cancel_reason, vchType: cfg.purchase_vch,
      items: items.map((it) => {
        // Tally gets the quantity in the material's own unit; the rate follows.
        const q = toBaseQty(it.quantity, it.unit, it.base_unit);
        return {
          material_name: it.material_name, base_unit: it.base_unit,
          item: names.material.get(String(it.material_id)) || it.material_name, unit: cfg.units[it.base_unit] || it.base_unit,
          // 4 decimals in the rate, so quantity x rate comes back to the amount after a KG -> MT change.
          qty: D.fmtQty(q), rate: D.format(D.div(D.money(it.amount), D.MONEY, q, D.QTY, 4), 4),
          discount_percent: it.discount_percent, taxable_amount: it.taxable_amount, gst_percent: it.gst_percent, gst_amount: it.gst_amount,
        };
      }),
    };
  }
  if (docType === 'payment') {
    const [p] = await query('SELECT p.*, s.name AS supplier_name FROM payments p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?', [id]);
    const allocations = await query(`SELECT a.amount, pu.supplier_invoice_no AS bill, pu.purchase_no, pu.purchase_date, ts.state AS bill_tally
      FROM payment_allocations a LEFT JOIN purchases pu ON pu.id = a.purchase_id
      LEFT JOIN tally_sync ts ON ts.doc_type = 'purchase' AND ts.doc_id = pu.id AND ts.action = 'create'
      WHERE a.payment_id = ? ORDER BY a.id`, [id]);
    return {
      kind: 'payment', id: remoteId('payment', id), no: p.payment_no, date: p.payment_date, amount: p.amount, mode: p.payment_mode,
      reference: p.reference_no, cheque_no: p.cheque_no, notes: p.notes, allocations, supplier_name: p.supplier_name,
      party: names.supplier.get(String(p.supplier_id)) || p.supplier_name, money_ledger: moneyLedger(names, cfg, p.payment_mode, p.account),
      cancelled: p.status === 'CANCELLED', reason: p.cancel_reason, vchType: cfg.payment_vch,
    };
  }
  if (docType === 'expense') {
    const [e] = await query('SELECT * FROM expenses WHERE id = ?', [id]);
    return {
      kind: 'expense', id: remoteId('expense', id), no: e.expense_no, date: e.expense_date, amount: e.amount, mode: e.payment_mode, type: e.expense_type,
      paid_to: e.paid_to, reference: e.reference_no, notes: e.notes,
      ledger: names.expense_type.get(e.expense_type) || e.expense_type, money_ledger: moneyLedger(names, cfg, e.payment_mode),
      cancelled: e.status === 'CANCELLED', reason: e.cancel_reason, vchType: cfg.payment_vch,
    };
  }
  const [l] = await query('SELECT l.*, w.name FROM labour_payments l JOIN labourers w ON w.id = l.labourer_id WHERE l.id = ?', [id]);
  return {
    kind: 'labour', id: remoteId('labour', id), no: l.entry_no, date: l.pay_date, type: l.entry_type, name: l.name,
    amount: l.amount, earned: l.earned, extra: l.extra, advance_cut: l.advance_cut, month: l.salary_month, mode: l.payment_mode, notes: l.notes,
    advance_ledger: names.labourer.get(String(l.labourer_id)) || cfg.advance_ledger, money_ledger: moneyLedger(names, cfg, l.payment_mode),
    cancelled: l.status === 'CANCELLED', reason: l.cancel_reason, vchType: VCH_TYPE(cfg, 'labour', D.money(l.amount) > 0n),
  };
}

const BUILD = { purchase: (d, c, cfg, mode) => purchaseVoucher(d, c, cfg, mode), payment: paymentVoucher, expense: expenseVoucher, labour: labourVoucher };

/** Names the voucher uses that Tally does not have (only once Tally's lists have been read). */
function missingInTally(u, tally) {
  if (!tally) return [];
  const missing = [];
  const check = (set, list, what) => {
    const have = tally[list];
    if (!have?.length) return;
    for (const n of set) if (!have.some((x) => same(x.name, n))) missing.push(`${what} "${n}"`);
  };
  check(u.ledgers, 'ledgers', 'ledger'); check(u.items, 'items', 'stock item'); check(u.units, 'units', 'unit');
  check(u.godowns, 'godowns', 'godown'); check(u.vchtypes, 'vchtypes', 'voucher type');
  return missing;
}

/** The XML for one step of an entry, or why it cannot be sent yet. */
async function buildStep(e, s, names, company) {
  try {
    const doc = await loadDoc(e.doc_type, e.doc_id, names, s.config, company);
    if (e.doc_type === 'payment' && e.action === 'create') {
      // A payment goes after the bills it pays, so Tally can set it against them. Bills before the start date are already there.
      const first = doc.allocations.find((a) => a.purchase_no && a.purchase_date >= s.start_date && !DONE.includes(a.bill_tally));
      if (first) return { blocked: `Waits for bill ${first.purchase_no} to reach Tally first` };
    }
    const built = e.action === 'cancel'
      ? cancelVoucher({ docNo: doc.no, masterId: e.x_tally_id, tallyType: e.x_tally_type, tallyDate: e.x_tally_date, reason: doc.reason }, s.company_name)
      : BUILD[e.doc_type](doc, s.company_name, s.config, s.purchase_mode);
    // Only send once the app has Tally's names to check against (every company has at least the Cash ledger).
    if (e.action === 'create' && !s.names?.ledgers?.length) return { blocked: 'Waits until the app has read the ledger names from Tally (within a minute)' };
    const missing = missingInTally(built.uses, s.names);
    if (missing.length) return { blocked: `Not in Tally yet: ${missing.join(', ')}. Create it in Tally, or choose the right name under Tally names` };
    return { xml: built.xml };
  } catch (err) {
    // A missing name or setting (TallyNameError), or an entry that does not add up: it waits, with the reason shown.
    if (!(err instanceof TallyNameError)) console.error(`Tally: ${e.doc_type} ${e.doc_id}: ${err.message}`);
    return { blocked: err.message };
  }
}

/** Why an entry's next step cannot go yet (null if it can), remembered for a minute. */
async function blockedReason(e, s, names, company) {
  const key = `${e.doc_type}:${e.doc_id}:${e.action}`;
  const hit = checked.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.blocked;
  const { blocked = null } = await buildStep(e, s, names, company);
  checked.set(key, { at: Date.now(), blocked });
  return blocked;
}

// ---------- the helper's calls ----------

let lock = Promise.resolve();
const serial = (fn) => { const run = lock.then(fn, fn); lock = run.catch(() => {}); return run; };

const PROBES = {
  ledgers: ['Ledger', 'NAME, PARENT', 'LEDGER', ['PARENT']],
  items: ['StockItem', 'NAME, BASEUNITS', 'STOCKITEM', ['BASEUNITS']],
  units: ['Unit', 'NAME', 'UNIT', []],
  godowns: ['Godown', 'NAME', 'GODOWN', []],
  vchtypes: ['VoucherType', 'NAME, PARENT', 'VOUCHERTYPE', ['PARENT']],
};

/** What the helper should send to Tally now. tallyUp: the helper could reach Tally just before asking. */
export const work = ({ tallyUp, version, error }) => serial(async () => {
  await query('UPDATE tally_settings SET helper_seen_at = NOW(), helper_info = ? WHERE id = 1',
    [JSON.stringify({ version: version || null, tally_up: Boolean(tallyUp), error: error || null, at: new Date().toISOString() })]);
  const out = { pollSeconds: POLL_SECONDS, helperVersion: HELPER_VERSION, requests: [] };
  if (!tallyUp) return out;
  const s = await loadSettings();
  out.requests.push({ id: 'probe:companies', xml: collectionRequest('SunriseCompanies', 'Company', 'NAME') });
  const companyOpen = Boolean(s.company_name && s.companies?.some((c) => same(c, s.company_name)));
  if (!companyOpen) return out;

  const namesOld = !s.names_at || Date.now() - new Date(s.names_at).getTime() > NAMES_EVERY_MIN * 60000;
  if (s.names_wanted || namesOld) {
    for (const [key, [type, fetch]] of Object.entries(PROBES)) {
      out.requests.push({ id: `probe:names:${key}`, xml: collectionRequest(`Sunrise_${key}`, type, fetch, s.company_name) });
    }
  }
  if (!s.enabled) return out;

  const [names, company] = [await nameMap(), await companySettings()];
  let given = 0;
  for (const e of await entries(s)) {
    if (given >= BATCH) break;
    if (!e.action || !e.due) continue;
    if (e.find) {
      // Look in Tally first (a lost answer, or Tally's number for a cancel).
      await query(`INSERT INTO tally_sync (doc_type, doc_id, action, state, lease_until) VALUES (?, ?, ?, 'SENDING', NOW() + INTERVAL 3 MINUTE)
        ON DUPLICATE KEY UPDATE state = 'SENDING', lease_until = VALUES(lease_until)`, [e.doc_type, e.doc_id, e.action]);
      out.requests.push({ id: `find:${e.doc_type}:${e.doc_id}:${e.action}`, xml: findRequest(e.doc_no, s.company_name, e.doc_date) });
      given++;
      continue;
    }
    if (await blockedReason(e, s, names, company)) continue;
    const step = await buildStep(e, s, names, company); // fresh, for what is actually sent
    if (step.blocked) { checked.set(`${e.doc_type}:${e.doc_id}:${e.action}`, { at: Date.now(), blocked: step.blocked }); continue; }
    await query(`INSERT INTO tally_sync (doc_type, doc_id, action, state, lease_until, request_xml, unsure)
      VALUES (?, ?, ?, 'SENDING', NOW() + INTERVAL 3 MINUTE, ?, 1)
      ON DUPLICATE KEY UPDATE state = 'SENDING', lease_until = VALUES(lease_until), request_xml = VALUES(request_xml), unsure = 1`,
    [e.doc_type, e.doc_id, e.action, step.xml]);
    out.requests.push({ id: `vch:${e.doc_type}:${e.doc_id}:${e.action}`, xml: step.xml });
    given++;
  }
  return out;
});

/** Tally's answers, as the helper got them. Returns whether any entry changed (for the instant backup). */
export const results = ({ results: list = [] }) => serial(async () => {
  let changed = false;
  const names = {};
  for (const r of list) {
    const body = typeof r.body === 'string' ? r.body : '';
    if (r.id === 'probe:companies') {
      if (body && !r.error) await query('UPDATE tally_settings SET tally_companies = ? WHERE id = 1', [JSON.stringify(parseCollection(body, 'COMPANY').map((c) => c.name))]);
      continue;
    }
    const probe = /^probe:names:(\w+)$/.exec(r.id || '');
    if (probe && PROBES[probe[1]]) {
      const [, , tag, fields] = PROBES[probe[1]];
      if (body && !r.error) names[probe[1]] = parseCollection(body, tag, fields);
      continue;
    }
    const step = /^(vch|find):(purchase|payment|expense|labour):(\d+):(create|cancel)$/.exec(r.id || '');
    if (!step) continue;
    const [, kind, docType, docId, action] = step;
    const [row] = await query('SELECT state FROM tally_sync WHERE doc_type = ? AND doc_id = ? AND action = ?', [docType, docId, action]);
    if (!row || DONE.includes(row.state)) continue; // already settled (a late answer to an earlier try)
    if (kind === 'find') { await foundInTally(r, body, docType, docId, action); changed = true; continue; }
    const res = r.error ? { ok: false, messages: [r.error], transport: true } : parseImportResponse(body);
    const keep = (body || '').slice(0, 200000);
    if (res.ok) {
      await query(`UPDATE tally_sync SET state = 'SENT', sent_at = NOW(), lease_until = NULL, next_try_at = NULL, attempts = attempts + 1, unsure = 0,
        last_error = ?, tally_vch_id = ?, response_xml = ? WHERE doc_type = ? AND doc_id = ? AND action = ?`,
      [res.note || null, res.vchId, keep, docType, docId, action]);
    } else if (res.transport || res.companyNotOpen) {
      // Tally was not reachable or the company was closed: not the entry's fault. The next round checks Tally
      // first and only hands it out again once Tally and the company are there. A closed company surely did not
      // take it; with no answer at all it stays unsure, so Tally is asked before it is sent again.
      await query(`UPDATE tally_sync SET state = 'FAILED', lease_until = NULL, next_try_at = NOW(), last_error = ?, response_xml = ?${res.companyNotOpen ? ', unsure = 0' : ''}
        WHERE doc_type = ? AND doc_id = ? AND action = ?`,
      [(res.companyNotOpen ? 'The company is not open in Tally' : res.messages.join('; ')).slice(0, 1000), keep, docType, docId, action]);
    } else {
      // Tally refused it. Wait longer each time (2, 4, 8 ... up to 60 minutes); Retry sends it at once.
      // A refused cancel forgets the MasterID, so the next try looks the voucher up again first: a real Tally
      // keeps an empty voucher among its exceptions for every cancel aimed at a voucher it cannot find.
      await query(`UPDATE tally_sync SET state = 'FAILED', lease_until = NULL, attempts = attempts + 1, unsure = 0${action === 'cancel' ? ', tally_vch_id = NULL' : ''},
        next_try_at = NOW() + INTERVAL LEAST(60, POW(2, attempts + 1)) MINUTE, last_error = ?, response_xml = ?
        WHERE doc_type = ? AND doc_id = ? AND action = ?`,
      [res.messages.join('; ').slice(0, 1000) || 'Tally refused it', keep, docType, docId, action]);
    }
    changed = true;
  }
  if (Object.keys(names).length) {
    const s = await loadSettings();
    const merged = { ...(s.names || {}), ...names };
    const all = Object.keys(PROBES).every((k) => k in names);
    await query(`UPDATE tally_settings SET tally_names = ?, names_at = NOW()${all ? ', names_wanted = 0' : ''} WHERE id = 1`, [JSON.stringify(merged)]);
  }
  if (changed || Object.keys(names).length) forget();
  return { changed };
});

const DOC_NO_SQL = {
  purchase: 'SELECT purchase_no AS no FROM purchases WHERE id = ?', payment: 'SELECT payment_no AS no FROM payments WHERE id = ?',
  expense: 'SELECT expense_no AS no FROM expenses WHERE id = ?', labour: 'SELECT entry_no AS no FROM labour_payments WHERE id = ?',
};

/** Tally's answer to "do you have this voucher?". */
async function foundInTally(r, body, docType, docId, action) {
  const where = [docType, docId, action];
  if (r.error || !/<ENVELOPE/i.test(body)) {
    // Could not ask: try again next round, still unsure.
    await query(`UPDATE tally_sync SET state = 'FAILED', lease_until = NULL, next_try_at = NOW(), last_error = ?
      WHERE doc_type = ? AND doc_id = ? AND action = ?`, [`Could not check Tally: ${r.error || 'unexpected answer'}`.slice(0, 1000), ...where]);
    return;
  }
  const [{ no }] = await query(DOC_NO_SQL[docType], [docId]);
  const found = parseFound(body, no);
  const live = found.find((v) => !v.cancelled);
  if (action === 'create') {
    if (found.length) {
      const v = live || found[0];
      await query(`UPDATE tally_sync SET state = 'SENT', sent_at = NOW(), lease_until = NULL, next_try_at = NULL, unsure = 0, tally_vch_id = ?,
        last_error = ? WHERE doc_type = ? AND doc_id = ? AND action = ?`,
      [v.masterId || null, `Found in Tally as ${v.type} no. ${v.no}: the earlier send had got through`, ...where]);
    } else {
      await query(`UPDATE tally_sync SET state = 'FAILED', lease_until = NULL, next_try_at = NOW(), unsure = 0, last_error = NULL
        WHERE doc_type = ? AND doc_id = ? AND action = ?`, where); // not there: send it
    }
    return;
  }
  if (found.length && !live) {
    await query(`UPDATE tally_sync SET state = 'SENT', sent_at = NOW(), lease_until = NULL, next_try_at = NULL, unsure = 0, last_error = NULL
      WHERE doc_type = ? AND doc_id = ? AND action = ?`, where); // already cancelled in Tally
  } else if (live && /^\d+$/.test(live.masterId)) {
    const date = `${live.date.slice(0, 4)}-${live.date.slice(4, 6)}-${live.date.slice(6, 8)}`;
    await query(`UPDATE tally_sync SET state = 'FAILED', lease_until = NULL, next_try_at = NOW(), unsure = 0, last_error = NULL,
      tally_vch_id = ?, tally_no = ?, tally_type = ?, tally_date = ? WHERE doc_type = ? AND doc_id = ? AND action = ?`, [live.masterId, live.no, live.type, date, ...where]);
  } else {
    await query(`UPDATE tally_sync SET state = 'FAILED', lease_until = NULL, unsure = 0, attempts = attempts + 1,
      next_try_at = NOW() + INTERVAL LEAST(60, POW(2, attempts + 1)) MINUTE, last_error = ?
      WHERE doc_type = ? AND doc_id = ? AND action = ?`,
    ['Not found in Tally, so it cannot be cancelled there. If it was entered or removed in Tally by hand, check Tally and press Done by hand', ...where]);
  }
}

// ---------- screens ----------

const COUNTED = ['WAITING', 'SENDING', 'FAILED', 'BLOCKED', 'SENT', 'CANCELLED_IN_TALLY', 'BY_HAND'];

export async function overview() {
  const s = await loadSettings();
  const counts = Object.fromEntries(COUNTED.map((k) => [k, 0]));
  const list = await entriesWithProblems(s);
  for (const e of list) if (e.status in counts) counts[e.status]++;
  const online = s.helper_seen_at && Date.now() - new Date(s.helper_seen_at).getTime() < 3 * POLL_SECONDS * 1000;
  return {
    settings: { enabled: s.enabled, company_name: s.company_name, start_date: s.start_date, purchase_mode: s.purchase_mode, config: s.config },
    helper: { connected: s.has_helper, seen_at: s.helper_seen_at, online: Boolean(online), ...(s.helper || {}) },
    tally: { companies: s.companies, company_open: Boolean(s.company_name && s.companies?.some((c) => same(c, s.company_name))), names_at: s.names_at },
    counts,
  };
}

/** Entries with their Tally standing; waiting ones are checked so problems show before sending. */
async function entriesWithProblems(s) {
  const list = (await entries(s)).filter((e) => e.status !== 'NOT_NEEDED');
  const pending = list.filter((e) => ['WAITING', 'FAILED'].includes(e.status));
  if (pending.length) {
    const [names, company] = [await nameMap(), await companySettings()];
    for (const e of pending) {
      if (e.find) continue; // only looks something up in Tally
      const blocked = await blockedReason(e, s, names, company);
      if (blocked) { e.status = 'BLOCKED'; e.error = blocked; }
    }
  }
  return list;
}

const DOC_LINK = { purchase: (id) => `/purchases/${id}`, payment: (id) => `/payments/${id}`, expense: () => '/expenses', labour: () => '/labour' };

export async function listEntries(q) {
  const s = await loadSettings();
  const want = q.status && q.status !== 'all' ? q.status.split(',') : null;
  let list = (await entriesWithProblems(s)).reverse(); // newest first
  if (want) list = list.filter((e) => want.includes(e.status));
  return {
    rows: list.slice(0, 500).map((e) => ({
      doc_type: e.doc_type, doc_id: e.doc_id, doc_no: e.doc_no, doc_date: e.doc_date, party: e.party, amount: e.amount,
      cancelled: Boolean(Number(e.cancelled)), status: e.status, action: e.action || null, attempts: e.attempts || 0, error: e.error || null, handed: Boolean(e.handed),
      sent_at: e.sent_at || null, link: DOC_LINK[e.doc_type](e.doc_id),
    })),
    total: list.length,
  };
}

async function settle(d, sql, params, user, what) {
  const { doc_type: t, doc_id: id, action } = d;
  if (!['purchase', 'payment', 'expense', 'labour'].includes(t) || !['create', 'cancel'].includes(action)) throw new HttpError(400, 'Unknown entry');
  await withTransaction(async (conn) => {
    await conn.query(sql, [...params, t, Number(id), action]);
    await audit(conn, user.id, what, 'tally_sync', `${t}:${id}:${action}`, {});
  });
  forget();
  return { ok: true };
}

/** Send a failed entry again now. */
export const retry = (d, user) => settle(d, `INSERT INTO tally_sync (state, next_try_at, attempts, doc_type, doc_id, action) VALUES ('FAILED', NOW(), 0, ?, ?, ?)
  ON DUPLICATE KEY UPDATE next_try_at = IF(state = 'FAILED', NOW(), next_try_at), attempts = IF(state = 'FAILED', 0, attempts)`, [], user, 'TALLY_RETRY');

/** The accountant entered (or cancelled) it in Tally by hand: never send it. */
export const byHand = (d, user) => settle(d, `INSERT INTO tally_sync (state, done_by, sent_at, doc_type, doc_id, action) VALUES ('BY_HAND', ?, NOW(), ?, ?, ?)
  ON DUPLICATE KEY UPDATE state = 'BY_HAND', done_by = VALUES(done_by), sent_at = NOW(), lease_until = NULL, next_try_at = NULL, unsure = 0`, [user.id], user, 'TALLY_BY_HAND');

/** What was sent and what Tally answered, for one entry. */
export async function entryDetail(t, id) {
  return query('SELECT action, state, attempts, last_error, tally_vch_id, sent_at, updated_at, request_xml, response_xml FROM tally_sync WHERE doc_type = ? AND doc_id = ?', [t, Number(id)]);
}

export const askForNames = () => query('UPDATE tally_settings SET names_wanted = 1 WHERE id = 1').then(() => ({ ok: true }));
