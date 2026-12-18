import express, { Router } from 'express';
import { UPLOAD_TYPES, MAX_FILE_BYTES } from '../services/fileService.js';
import { authenticate, allow } from '../middleware/auth.js';
import {
  auth, userCtl, materialCtl, stockCtl, supplierCtl, purchaseCtl, paymentCtl, expenseCtl, labourCtl, settingsCtl, dashboardCtl, reportCtl, backupCtl, phoneCtl, billetCtl, tallyCtl, linkCtl,
} from '../controllers/index.js';
import { helperAuth } from '../services/tallyService.js';
import { summaryAuth } from '../services/linkService.js';

const r = Router();

r.post('/auth/login', auth.login);
// The link to Unit 2: the owner arriving with a one-time pass, and the totals Unit 2 asks for (see services/linkService.js).
r.post('/auth/link-login', auth.linkLogin);
r.get('/link/summary', summaryAuth, linkCtl.summary);
// The Tally helper program signs in with its own code (Settings > Tally), not a user login.
r.get('/tally/helper/work', helperAuth, tallyCtl.work);
r.post('/tally/helper/results', helperAuth, express.json({ limit: '25mb' }), tallyCtl.results);
r.use(authenticate); // everything below needs a valid token
r.get('/auth/me', auth.me);
r.post('/auth/change-password', auth.changePassword);

r.get('/dashboard', allow('dashboard.view'), dashboardCtl.get);
r.get('/link/both', allow('units.switch'), linkCtl.both);
r.post('/link/pass', allow('units.switch'), linkCtl.pass);

r.get('/users', allow('users.manage'), userCtl.list);
r.post('/users', allow('users.manage'), userCtl.create);
r.put('/users/:id', allow('users.manage'), userCtl.update);
r.get('/users/approvers', allow('stock.adjust'), userCtl.approvers);

r.get('/categories', allow('stock.view'), materialCtl.categories);
r.post('/categories', allow('categories.manage'), materialCtl.createCategory);
r.put('/categories/:id', allow('categories.manage'), materialCtl.updateCategory);

r.get('/materials', allow('stock.view'), materialCtl.list);
r.get('/materials/options', allow('stock.view'), materialCtl.options);
r.post('/materials', allow('materials.manage'), materialCtl.create);
r.put('/materials/:id', allow('materials.manage'), materialCtl.update);
r.delete('/materials/:id', allow('materials.manage'), materialCtl.remove);

r.get('/stock/entries', allow('stock.view'), stockCtl.entries);
r.get('/stock/inward', allow('stock.view'), stockCtl.inward);
r.post('/stock/inward', allow('stock.move'), stockCtl.createInward);
r.get('/stock/outward', allow('stock.view'), stockCtl.outward);
r.post('/stock/outward', allow('stock.move'), stockCtl.createOutward);
r.post('/stock/transactions/:id/cancel', allow('stock.cancel'), stockCtl.cancel);
r.get('/stock/adjustments', allow('stock.view'), stockCtl.adjustments);
r.post('/stock/adjustments', allow('stock.adjust'), stockCtl.createAdjustment);
r.get('/stock/current', allow('stock.view'), stockCtl.current);
r.get('/stock/ledger/:id', allow('stock.view'), stockCtl.ledger);

r.get('/suppliers', allow('suppliers.view'), supplierCtl.list);
r.get('/suppliers/options', allow('suppliers.view'), supplierCtl.options);
r.get('/suppliers/outstanding', allow('payments.view'), supplierCtl.outstanding);
r.get('/suppliers/:id', allow('suppliers.view'), supplierCtl.get);
r.get('/suppliers/:id/payables', allow('payments.create'), supplierCtl.payables);
r.post('/suppliers', allow('suppliers.manage'), supplierCtl.create);
r.put('/suppliers/:id', allow('suppliers.manage'), supplierCtl.update);
r.delete('/suppliers/:id', allow('suppliers.manage'), supplierCtl.remove);

r.get('/purchases', allow('purchases.view'), purchaseCtl.list);
r.get('/purchases/:id', allow('purchases.view'), purchaseCtl.get);
r.post('/purchases', allow('purchases.create'), purchaseCtl.create);
r.post('/purchases/:id/cancel', allow('purchases.cancel'), purchaseCtl.cancel);
// Bill photos / PDFs: the file is the request body; its name comes in the X-File-Name header.
r.get('/purchases/:id/files', allow('purchases.view'), purchaseCtl.files);
r.post('/purchases/:id/files', allow('purchases.create'), express.raw({ type: UPLOAD_TYPES, limit: MAX_FILE_BYTES }), purchaseCtl.addFile);
r.get('/purchases/:id/files/:fileId', allow('purchases.view'), purchaseCtl.file);
r.delete('/purchases/:id/files/:fileId', allow('purchases.files.delete'), purchaseCtl.removeFile);

r.get('/payments', allow('payments.view'), paymentCtl.list);
r.get('/payments/:id', allow('payments.view'), paymentCtl.get);
r.post('/payments', allow('payments.create'), paymentCtl.create);
r.post('/payments/:id/cancel', allow('payments.cancel'), paymentCtl.cancel);

r.get('/billets/sizes', allow('billets.view'), billetCtl.sizes);
r.post('/billets/sizes', allow('billets.create'), billetCtl.addSize);
r.put('/billets/sizes/:id', allow('billet_sizes.manage'), billetCtl.setSizeActive);
r.get('/billets/entries', allow('billets.view'), billetCtl.entries);
r.post('/billets/entries', allow('billets.create'), billetCtl.create);
r.post('/billets/entries/:id/cancel', allow('billets.cancel'), billetCtl.cancel);
r.get('/expense-types', allow('expenses.view'), expenseCtl.types);
r.post('/expense-types', allow('expenses.create'), expenseCtl.addType);
r.put('/expense-types/:id', allow('expense_types.manage'), expenseCtl.setTypeActive);
r.get('/expenses', allow('expenses.view'), expenseCtl.list);
r.post('/expenses', allow('expenses.create'), expenseCtl.create);
r.post('/expenses/:id/cancel', allow('expenses.cancel'), expenseCtl.cancel);

r.get('/labourers', allow('labour.view'), labourCtl.list);
r.post('/labourers', allow('labour.manage'), labourCtl.create);
r.put('/labourers/:id', allow('labour.manage'), labourCtl.update);
r.get('/labour/payments', allow('labour.view'), labourCtl.payments);
r.post('/labour/advances', allow('labour.manage'), labourCtl.advance);
r.post('/labour/salaries', allow('labour.manage'), labourCtl.salary);
r.post('/labour/payments/:id/cancel', allow('labour.cancel'), labourCtl.cancel);

r.get('/settings', settingsCtl.get);
r.put('/settings', allow('settings.manage'), settingsCtl.update);
r.get('/backups', allow('settings.manage'), backupCtl.status);
r.get('/phone-setup', allow('phones.setup'), phoneCtl.info);
r.post('/backups/run', allow('settings.manage'), backupCtl.run);

r.get('/tally', allow('tally.manage'), tallyCtl.overview);
r.put('/tally/settings', allow('tally.manage'), tallyCtl.updateSettings);
r.post('/tally/helper-code', allow('tally.manage'), tallyCtl.newCode);
r.get('/tally/helper-file', allow('tally.manage'), tallyCtl.helperFile);
r.post('/tally/refresh-names', allow('tally.manage'), tallyCtl.refreshNames);
r.get('/tally/names', allow('tally.manage'), tallyCtl.names);
r.put('/tally/names', allow('tally.manage'), tallyCtl.setName);
r.get('/tally/entries', allow('tally.manage'), tallyCtl.entries);
r.get('/tally/entries/:type/:id', allow('tally.manage'), tallyCtl.entry);
r.post('/tally/entries/retry', allow('tally.manage'), tallyCtl.retry);
r.post('/tally/entries/by-hand', allow('tally.manage'), tallyCtl.byHand);

r.get('/reports', reportCtl.catalog);
r.get('/reports/:key', reportCtl.run); // permission checked per report group

export default r;
