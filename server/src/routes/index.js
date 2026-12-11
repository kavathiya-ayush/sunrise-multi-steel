import { Router } from 'express';
import { authenticate, allow } from '../middleware/auth.js';
import {
  auth, userCtl, materialCtl, stockCtl, supplierCtl, purchaseCtl, paymentCtl, expenseCtl, labourCtl, settingsCtl, dashboardCtl, reportCtl,
} from '../controllers/index.js';

const r = Router();

r.post('/auth/login', auth.login);
r.use(authenticate); // everything below needs a valid token
r.get('/auth/me', auth.me);
r.post('/auth/change-password', auth.changePassword);

r.get('/dashboard', allow('dashboard.view'), dashboardCtl.get);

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

r.get('/payments', allow('payments.view'), paymentCtl.list);
r.get('/payments/:id', allow('payments.view'), paymentCtl.get);
r.post('/payments', allow('payments.create'), paymentCtl.create);
r.post('/payments/:id/cancel', allow('payments.cancel'), paymentCtl.cancel);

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

r.get('/reports', reportCtl.catalog);
r.get('/reports/:key', reportCtl.run); // permission checked per report group

export default r;
