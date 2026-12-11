import { withTransaction, query, nextDocNo, audit } from '../config/db.js';
import { HttpError, notFound } from '../utils/http.js';
import { queryPage, filters } from '../utils/list.js';
import { assertNotFuture } from './stockService.js';
import { getSettings } from './settingsService.js';

/** Always allowed besides the types listed in settings; needs a note saying what it was. */
export const OTHER_EXPENSE = 'Other expense';

// ---------- Expense types ----------
export function listExpenseTypes() {
  return query(`
    SELECT t.id, t.name, t.is_active,
           (SELECT COUNT(*) FROM expenses e WHERE e.expense_type = t.name AND e.status = 'ACTIVE') AS expense_count
    FROM expense_types t ORDER BY t.is_active DESC, t.id`);
}

export async function createExpenseType(d, user) {
  if (d.name.toLowerCase() === OTHER_EXPENSE.toLowerCase()) throw new HttpError(400, 'Other expense is always there already');
  return withTransaction(async (conn) => {
    const [[same]] = await conn.query('SELECT id, name, is_active FROM expense_types WHERE LOWER(name) = LOWER(?)', [d.name]);
    if (same?.is_active) throw new HttpError(409, `${same.name} is already in the list`);
    if (same) { // a deactivated type with this name comes back instead of a near-duplicate
      await conn.query('UPDATE expense_types SET is_active = 1 WHERE id = ?', [same.id]);
      await audit(conn, user.id, 'UPDATED', 'expense_type', same.id, { name: same.name, is_active: true });
      return { id: same.id, name: same.name };
    }
    const [r] = await conn.query('INSERT INTO expense_types (name) VALUES (?)', [d.name]);
    await audit(conn, user.id, 'CREATED', 'expense_type', r.insertId, { name: d.name });
    return { id: r.insertId, name: d.name };
  });
}

/** Only turns a type on or off: past expenses keep the name they were saved with. */
export async function setExpenseTypeActive(id, isActive, user) {
  return withTransaction(async (conn) => {
    const [r] = await conn.query('UPDATE expense_types SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, id]);
    if (!r.affectedRows) throw notFound('Expense type');
    await audit(conn, user.id, 'UPDATED', 'expense_type', id, { is_active: isActive });
    return { id };
  });
}

// ---------- Expenses ----------
export async function createExpense(d, user) {
  assertNotFuture(d.expense_date);
  if (d.request_id) {
    const [dup] = await query('SELECT id, expense_no FROM expenses WHERE request_id = ?', [d.request_id]);
    if (dup) return { ...dup, duplicate: true };
  }
  const settings = await getSettings();
  if (d.expense_type !== OTHER_EXPENSE) {
    const [t] = await query('SELECT id FROM expense_types WHERE name = ? AND is_active = 1', [d.expense_type]);
    if (!t) throw new HttpError(400, 'Choose an expense type from the list');
  }
  if (d.expense_type === OTHER_EXPENSE && !d.notes) {
    throw new HttpError(400, 'Write what this expense was for');
  }
  if (!settings.payment_modes.includes(d.payment_mode)) {
    throw new HttpError(400, 'Choose how it was paid');
  }
  return withTransaction(async (conn) => {
    const expenseNo = await nextDocNo(conn, 'EXP', d.expense_date);
    const [r] = await conn.query(`INSERT INTO expenses
      (expense_no, expense_date, expense_type, amount, paid_to, payment_mode, reference_no, notes, request_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [expenseNo, d.expense_date, d.expense_type, d.amount, d.paid_to, d.payment_mode, d.reference_no, d.notes, d.request_id || null, user.id]);
    await audit(conn, user.id, 'CREATED', 'expense', r.insertId, { expense_no: expenseNo, type: d.expense_type, amount: d.amount });
    return { id: r.insertId, expense_no: expenseNo };
  });
}

/** Wrong entries are cancelled with a reason and stay listed; they no longer count in any total. */
export async function cancelExpense(id, reason, user) {
  return withTransaction(async (conn) => {
    const [[e]] = await conn.query('SELECT * FROM expenses WHERE id = ? FOR UPDATE', [id]);
    if (!e) throw notFound('Expense');
    if (e.status === 'CANCELLED') throw new HttpError(400, 'This expense is already cancelled');
    await conn.query("UPDATE expenses SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ? WHERE id = ?",
      [user.id, reason, id]);
    await audit(conn, user.id, 'CANCELLED', 'expense', id, { expense_no: e.expense_no, amount: e.amount, reason });
    return { id };
  });
}

export async function listExpenses(q) {
  const f = filters([
    ['e.expense_date >= ?', q.from], ['e.expense_date <= ?', q.to], ['e.expense_type = ?', q.expense_type],
    ['e.payment_mode = ?', q.payment_mode], ['e.status = ?', q.status],
  ]);
  const res = await queryPage(`
    SELECT e.id, e.expense_no, e.expense_date, e.expense_type, e.amount,
           CASE WHEN e.status = 'ACTIVE' THEN e.amount ELSE 0 END AS counted_amount,
           e.paid_to, e.payment_mode, e.reference_no, e.notes, e.status, e.cancel_reason,
           u.name AS entered_by, e.created_at
    FROM expenses e JOIN users u ON u.id = e.created_by
    WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['expense_date', 'expense_no', 'expense_type', 'amount', 'created_at'],
    search: ['expense_no', 'expense_type', 'paid_to', 'reference_no', 'notes'],
    sums: ['counted_amount'],
    defaultSort: 'created_at',
  });
  return { ...res, totals: { amount: res.totals.counted_amount } }; // cancelled expenses do not count
}
