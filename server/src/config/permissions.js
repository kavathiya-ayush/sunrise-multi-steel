// What each role may do. The server checks these on every API; the client gets the
// same list from /api/auth/me to hide menus and buttons.
//   ADMIN   the owner: everything
//   MANAGER runs the plant: stock, suppliers, payments, expenses, reports; approves adjustments
//   WORKER  store and gate: goods received, stock out, returns, adjustments, expenses
const ALL = ['ADMIN', 'MANAGER', 'WORKER'];
const BOSS = ['ADMIN', 'MANAGER'];

export const ROLES = ALL;

export const PERMISSIONS = {
  'dashboard.view':      ALL,
  'stock.view':          ALL,
  'materials.manage':    ALL,
  'categories.manage':   ['ADMIN'],
  'stock.move':          ALL,                 // stock out, return to store
  'stock.adjust':        ALL,                 // an admin or manager must approve each one
  'stock.cancel':        BOSS,
  'suppliers.view':      ALL,
  'suppliers.manage':    BOSS,
  'purchases.view':      ALL,
  'purchases.create':    ALL,                 // goods received
  'purchases.cancel':    ['ADMIN'],
  'purchases.files.delete': BOSS,
  'phones.setup':        BOSS,          // the QR code for setting up a worker's phone          // remove a wrong bill photo; anyone entering purchases can add one
  'payments.view':       BOSS,
  'payments.create':     BOSS,
  'payments.cancel':     ['ADMIN'],
  'billets.view':        ALL,
  'billets.create':      ALL,           // billets made and billets out; also adds a new size
  'billets.cancel':      BOSS,
  'billet_sizes.manage': BOSS,          // hide a size that is no longer made
  'expenses.view':       ALL,
  'expenses.create':     ALL,
  'expenses.cancel':     BOSS,
  'expense_types.manage': BOSS,             // deactivate old types; anyone entering expenses can add one
  'labour.view':         BOSS,             // labour salary and advances
  'labour.manage':       BOSS,
  'labour.cancel':       BOSS,
  'reports.stock':       ALL,
  'reports.purchase':    ALL,
  'reports.payment':     BOSS,
  'reports.expense':     BOSS,
  'tally.manage':        BOSS,          // the Tally link: settings, names, what was sent
  'users.manage':        ['ADMIN'],
  'settings.manage':     ['ADMIN'],
  'units.switch':        ['ADMIN'],           // the owner: switch to the other unit, Both units dashboard
};

export const can = (role, perm) => Boolean(PERMISSIONS[perm]?.includes(role));
export const permissionsFor = (role) => Object.keys(PERMISSIONS).filter((p) => can(role, p));
