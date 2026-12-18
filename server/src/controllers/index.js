// Thin HTTP layer: validate input with the shared schemas, call a service, send JSON.
import * as V from '../validators/index.js';
import { env } from '../config/env.js';
import * as users from '../services/userService.js';
import * as materials from '../services/materialService.js';
import * as stock from '../services/stockService.js';
import * as suppliers from '../services/supplierService.js';
import * as purchases from '../services/purchaseService.js';
import * as payments from '../services/paymentService.js';
import * as expenses from '../services/expenseService.js';
import * as labour from '../services/labourService.js';
import * as files from '../services/fileService.js';
import * as billets from '../services/billetService.js';
import { today as plantToday } from '../utils/http.js';
import * as settings from '../services/settingsService.js';
import * as backups from '../services/backupService.js';
import { query as dbQuery } from '../config/db.js';
import { dashboard as dashboardData } from '../services/dashboardService.js';
import * as reports from '../services/reportService.js';
import { can } from '../config/permissions.js';
import * as tally from '../services/tallyService.js';
import * as link from '../services/linkService.js';
import { changed as dataChanged } from '../services/liveBackupService.js';
import { fileURLToPath } from 'node:url';

const id = (req) => Number(req.params.id);
const reason = (req) => V.cancelSchema.parse(req.body).reason;

export const auth = {
  login: async (req, res) => {
    const r = await users.login(V.loginSchema.parse(req.body));
    res.json({ ...r, user: { ...r.user, ...link.unitInfo(r.user) } });
  },
  // The owner arriving from Unit 2 with a one-time pass (see services/linkService.js).
  linkLogin: async (req, res) => res.json(await link.loginWithPass(V.linkLoginSchema.parse(req.body).pass)),
  me: (req, res) => res.json({ ...users.profile(req.user), ...link.unitInfo(req.user) }),
  changePassword: async (req, res) => res.json(await users.changePassword(req.user, V.changePasswordSchema.parse(req.body))),
};

export const userCtl = {
  list: async (_req, res) => res.json(await users.listUsers()),
  approvers: async (_req, res) => res.json(await users.approverOptions()),
  create: async (req, res) => res.status(201).json(await users.createUser(V.userSchema.parse(req.body), req.user)),
  update: async (req, res) => res.json(await users.updateUser(id(req), V.userSchema.parse(req.body), req.user)),
};

export const materialCtl = {
  categories: async (_req, res) => res.json(await materials.listCategories()),
  createCategory: async (req, res) => res.status(201).json(await materials.createCategory(V.categorySchema.parse(req.body), req.user)),
  updateCategory: async (req, res) => res.json(await materials.updateCategory(id(req), V.categorySchema.parse(req.body), req.user)),
  list: async (req, res) => res.json(await materials.listMaterials(req.query)),
  options: async (_req, res) => res.json(await materials.materialOptions()),
  create: async (req, res) => res.status(201).json(await materials.createMaterial(V.materialSchema.parse(req.body), req.user)),
  update: async (req, res) => res.json(await materials.updateMaterial(id(req), V.materialSchema.parse(req.body), req.user)),
  remove: async (req, res) => res.json(await materials.deleteMaterial(id(req), req.user)),
};

export const stockCtl = {
  // Stock in and stock out in one list; ?type=IN or ?type=OUT narrows it.
  entries: async (req, res) => res.json(await stock.listMovements(
    { IN: ['INWARD', 'PURCHASE'], OUT: ['OUTWARD'] }[req.query.type] || ['INWARD', 'PURCHASE', 'OUTWARD'], req.query)),
  inward: async (req, res) => res.json(await stock.listMovements(['INWARD', 'PURCHASE'], req.query)),
  outward: async (req, res) => res.json(await stock.listMovements(['OUTWARD'], req.query)),
  createInward: async (req, res) => res.status(201).json(await stock.createInward(V.inwardSchema.parse(req.body), req.user)),
  createOutward: async (req, res) => res.status(201).json(await stock.createOutward(V.outwardSchema.parse(req.body), req.user)),
  cancel: async (req, res) => res.json(await stock.cancelMovement(id(req), reason(req), req.user)),
  adjustments: async (req, res) => res.json(await stock.listAdjustments(req.query)),
  createAdjustment: async (req, res) => res.status(201).json(await stock.createAdjustment(V.adjustmentSchema.parse(req.body), req.user)),
  current: async (req, res) => res.json(await stock.currentStock(req.query)),
  ledger: async (req, res) => res.json(await stock.ledger(id(req), req.query)),
};

// Workers see bills and suppliers, never what is owed or paid: that needs payments.view.
const DUE_FIELDS = ['amount_paid', 'balance', 'outstanding', 'total_paid', 'opening_balance', 'opening_paid', 'opening_balance_id',
  'opening_date', 'last_payment_date', 'payment_status', 'payments'];
const PAY_STATUS = ['UNPAID', 'PARTIAL', 'PAID'];
const seesDues = (req) => can(req.user.role, 'payments.view');
export function withoutDues(o) {
  for (const k of DUE_FIELDS) delete o[k];
  if (PAY_STATUS.includes(o.status)) o.status = 'ACTIVE'; // a bill is either standing or cancelled
  return o;
}
const pageWithoutDues = (page) => ({ ...page, rows: page.rows.map(withoutDues), totals: withoutDues({ ...page.totals }) });
// No sorting or filtering by a hidden figure either, or the order would give it away.
function duesFreeQuery(req) {
  if (seesDues(req)) return req.query;
  const q = { ...req.query };
  if (['outstanding', 'balance', 'amount_paid', 'total_paid'].includes(q.sort)) delete q.sort;
  if (PAY_STATUS.includes(q.status)) delete q.status;
  return q;
}

export const supplierCtl = {
  list: async (req, res) => {
    const page = await suppliers.listSuppliers(duesFreeQuery(req));
    res.json(seesDues(req) ? page : pageWithoutDues(page));
  },
  options: async (_req, res) => res.json(await suppliers.supplierOptions()),
  get: async (req, res) => {
    const s = await suppliers.getSupplier(id(req));
    if (!seesDues(req)) { withoutDues(s); s.purchases.forEach(withoutDues); }
    res.json(s);
  },
  create: async (req, res) => res.status(201).json(await suppliers.createSupplier(V.supplierSchema.parse(req.body), req.user)),
  update: async (req, res) => res.json(await suppliers.updateSupplier(id(req), V.supplierSchema.parse(req.body), req.user)),
  remove: async (req, res) => res.json(await suppliers.deleteSupplier(id(req), req.user)),
  outstanding: async (req, res) => res.json(await suppliers.outstanding(req.query)),
  payables: async (req, res) => res.json(await payments.payables(id(req))),
};

export const purchaseCtl = {
  list: async (req, res) => {
    const page = await purchases.listPurchases(duesFreeQuery(req));
    res.json(seesDues(req) ? page : pageWithoutDues(page));
  },
  get: async (req, res) => {
    const p = await purchases.getPurchase(id(req));
    if (!seesDues(req)) withoutDues(p); // workers see the bill, not what was paid or is still owed
    res.json(p);
  },
  create: async (req, res) => res.status(201).json(await purchases.createPurchase(V.purchaseSchema.parse(req.body), req.user)),
  cancel: async (req, res) => res.json(await purchases.cancelPurchase(id(req), reason(req), req.user)),
  files: async (req, res) => res.json(await files.listFiles(id(req))),
  addFile: async (req, res) => {
    let name = 'bill';
    try { name = decodeURIComponent(req.get('X-File-Name') || 'bill'); } catch { /* keep the default name */ }
    res.status(201).json(await files.addFile(id(req), req.body, name, req.user));
  },
  file: async (req, res) => {
    const f = await files.filePath(id(req), Number(req.params.fileId));
    res.type(f.mime_type);
    res.set('Content-Disposition', `inline; filename="${f.file_name.replace(/"/g, '')}"`);
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(f.fullPath, (err) => { if (err && !res.headersSent) res.status(404).json({ message: 'This file is missing on the server' }); });
  },
  removeFile: async (req, res) => res.json(await files.removeFile(id(req), Number(req.params.fileId), req.user)),
};

export const paymentCtl = {
  list: async (req, res) => res.json(await payments.listPayments(req.query)),
  get: async (req, res) => res.json(await payments.getPayment(id(req))),
  create: async (req, res) => res.status(201).json(await payments.createPayment(V.paymentSchema.parse(req.body), req.user)),
  cancel: async (req, res) => res.json(await payments.cancelPayment(id(req), reason(req), req.user)),
};

export const expenseCtl = {
  types: async (_req, res) => res.json(await expenses.listExpenseTypes()),
  addType: async (req, res) => res.status(201).json(await expenses.createExpenseType(V.expenseTypeSchema.parse(req.body), req.user)),
  setTypeActive: async (req, res) => res.json(await expenses.setExpenseTypeActive(id(req), Boolean(V.expenseTypeSchema.partial().parse(req.body).is_active), req.user)),
  list: async (req, res) => res.json(await expenses.listExpenses(req.query)),
  create: async (req, res) => res.status(201).json(await expenses.createExpense(V.expenseSchema.parse(req.body), req.user)),
  cancel: async (req, res) => res.json(await expenses.cancelExpense(id(req), reason(req), req.user)),
};

export const labourCtl = {
  list: async (req, res) => res.json(await labour.listLabourers(req.query)),
  create: async (req, res) => res.status(201).json(await labour.saveLabourer(null, V.labourerSchema.parse(req.body), req.user)),
  update: async (req, res) => res.json(await labour.saveLabourer(id(req), V.labourerSchema.parse(req.body), req.user)),
  payments: async (req, res) => res.json(await labour.listLabourPayments(req.query)),
  advance: async (req, res) => res.status(201).json(await labour.giveAdvance(V.advanceSchema.parse(req.body), req.user)),
  salary: async (req, res) => res.status(201).json(await labour.paySalary(V.salarySchema.parse(req.body), req.user)),
  cancel: async (req, res) => res.json(await labour.cancelLabourPayment(id(req), reason(req), req.user)),
};

export const billetCtl = {
  sizes: async (_req, res) => res.json(await billets.listSizes(plantToday())),
  addSize: async (req, res) => res.status(201).json(await billets.createSize(V.billetSizeSchema.parse(req.body), req.user)),
  setSizeActive: async (req, res) => res.json(await billets.setSizeActive(id(req), Boolean(req.body?.is_active), req.user)),
  entries: async (req, res) => res.json(await billets.listEntries(req.query)),
  create: async (req, res) => res.status(201).json(await billets.createEntry(V.billetEntrySchema.parse(req.body), req.user)),
  cancel: async (req, res) => res.json(await billets.cancelEntry(id(req), reason(req), req.user)),
};

export const phoneCtl = {
  // Addresses a phone uses, and whether the https app is running (npm start) or only the dev API.
  info: async (req, res) => {
    const certs = await import('../services/certService.js');
    const fingerprint = await certs.caFingerprint().catch(() => null);
    res.json({ ips: certs.lanAddresses(), httpsPort: env.httpsPort, httpPort: env.httpPort, secure: req.secure, fingerprint, publicUrl: env.publicUrl });
  },
};

export const tallyCtl = {
  // The helper on the Tally PC (its own code, not a login)
  work: async (req, res) => res.json(await tally.work({ tallyUp: req.query.tally === 'up', version: req.query.v, error: req.query.error })),
  results: async (req, res) => {
    const r = await tally.results(req.body || {});
    if (r.changed) dataChanged(); // entries now marked as in Tally: keep the instant backup current
    res.json({ ok: true });
  },
  helperFile: (_req, res) => res.download(fileURLToPath(new URL('../../../tally-helper/sunrise-tally-helper.mjs', import.meta.url)), 'sunrise-tally-helper.mjs'),
  // Screens
  overview: async (_req, res) => res.json(await tally.overview()),
  updateSettings: async (req, res) => res.json(await tally.updateSettings(V.tallySettingsSchema.parse(req.body), req.user)),
  newCode: async (req, res) => res.json(await tally.newHelperCode(req.user)),
  refreshNames: async (_req, res) => res.json(await tally.askForNames()),
  names: async (_req, res) => res.json(await tally.listNames()),
  setName: async (req, res) => res.json(await tally.setName(V.tallyNameSchema.parse(req.body), req.user)),
  entries: async (req, res) => res.json(await tally.listEntries(req.query)),
  entry: async (req, res) => res.json(await tally.entryDetail(req.params.type, req.params.id)),
  retry: async (req, res) => res.json(await tally.retry(V.tallyEntrySchema.parse(req.body), req.user)),
  byHand: async (req, res) => res.json(await tally.byHand(V.tallyEntrySchema.parse(req.body), req.user)),
};

export const backupCtl = {
  status: async (_req, res) => {
    const { liveBackupStatus } = await import('../services/liveBackupService.js');
    const [status, live] = [await backups.backupStatus(dbQuery), await liveBackupStatus()];
    if (live.error) status.warning = `The instant backup copy is failing: ${live.error.message}`;
    res.json({ ...status, live });
  },
  run: async (_req, res) => res.status(202).json(await backups.startBackup(dbQuery)),
};

export const settingsCtl = {
  get: async (_req, res) => res.json(await settings.getSettings()),
  update: async (req, res) => res.json(await settings.updateSettings(V.settingsSchema.parse(req.body), req.user)),
};

export const dashboardCtl = { get: async (req, res) => res.json(await dashboardData(req.user)) };

export const reportCtl = {
  catalog: (req, res) => res.json(reports.catalog(req.user)),
  run: async (req, res) => res.json(await reports.runReport(req.params.key, req.query, req.user)),
};

// The link to the other unit, for the owner.
export const linkCtl = {
  summary: async (_req, res) => res.json(await link.ownSummary()),
  both: async (_req, res) => res.json(await link.bothUnits()),
  pass: (req, res) => res.json(link.makePass(req.user)),
};
