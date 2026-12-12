import { withTransaction, query, nextDocNo, audit } from '../config/db.js';
import { HttpError, notFound } from '../utils/http.js';
import { queryPage, filters } from '../utils/list.js';
import * as D from '../utils/decimal.js';
import { assertNotFuture } from './stockService.js';
import { getSettings } from './settingsService.js';

// Pending advance = active advances given - advance cut from active salaries. Worked out, never stored.
const PENDING_SQL = `COALESCE((SELECT SUM(CASE WHEN p.entry_type = 'ADVANCE' THEN p.amount ELSE -p.advance_cut END)
  FROM labour_payments p WHERE p.labourer_id = l.id AND p.status = 'ACTIVE'), 0)`;

export const daysInMonth = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** Earned for a month: daily = rate x days; monthly = salary x days / days in that month (a full month = full salary). */
export function earnedFor(pay_type, rate, days, month) {
  const r = D.parse(rate, 2), d = D.parse(days, 1);
  if (pay_type === 'DAILY') return D.mul(r, 2, d, 1, 2);
  return D.div(D.mul(r, 2, d, 1, 3), 3, BigInt(daysInMonth(month)), 0, 2);
}

// ---------- Labourers ----------
export function listLabourers(q) {
  const f = filters([['l.pay_type = ?', q.pay_type], ['l.is_active = ?', q.active === undefined || q.active === '' ? undefined : Number(q.active)]]);
  return queryPage(`
    SELECT l.id, l.name, l.phone, l.work, l.pay_type, l.rate, l.is_active, ${PENDING_SQL} AS pending_advance,
           (SELECT MAX(p.salary_month) FROM labour_payments p WHERE p.labourer_id = l.id AND p.entry_type = 'SALARY' AND p.status = 'ACTIVE') AS last_salary_month
    FROM labourers l WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['name', 'work', 'rate', 'pending_advance'],
    search: ['name', 'work', 'phone'],
    sums: ['pending_advance'],
    defaultSort: 'name', defaultDir: 'asc',
  });
}

export async function saveLabourer(id, d, user) {
  return withTransaction(async (conn) => {
    const row = { name: d.name, phone: d.phone, work: d.work, pay_type: d.pay_type, rate: d.rate, is_active: d.is_active === false ? 0 : 1 };
    if (id) {
      const [[old]] = await conn.query('SELECT * FROM labourers WHERE id = ? FOR UPDATE', [id]);
      if (!old) throw notFound('Labourer');
      await conn.query('UPDATE labourers SET ? WHERE id = ?', [row, id]);
      await audit(conn, user.id, 'UPDATED', 'labourer', id, { name: d.name, pay_type: d.pay_type, rate: d.rate, old_rate: old.rate });
      return { id };
    }
    const [r] = await conn.query('INSERT INTO labourers SET ?', [row]);
    await audit(conn, user.id, 'CREATED', 'labourer', r.insertId, { name: d.name, pay_type: d.pay_type, rate: d.rate });
    return { id: r.insertId };
  });
}

// ---------- Advances and salaries ----------
async function start(d) {
  assertNotFuture(d.pay_date);
  if (d.request_id) {
    const [dup] = await query('SELECT id, entry_no FROM labour_payments WHERE request_id = ?', [d.request_id]);
    if (dup) return { dup: { ...dup, duplicate: true } };
  }
  if (!(await getSettings()).payment_modes.includes(d.payment_mode)) throw new HttpError(400, 'Choose how it was paid');
  return {};
}

/** Someone who has left can still get their last salary (and have their advance cut), but no new advance. */
async function lockLabourer(conn, id, { forAdvance = false } = {}) {
  const [[l]] = await conn.query(`SELECT l.*, ${PENDING_SQL} AS pending_advance FROM labourers l WHERE l.id = ? FOR UPDATE`, [id]);
  if (!l) throw notFound('Labourer');
  if (forAdvance && !l.is_active) throw new HttpError(400, `${l.name} is marked as left. Mark them active first`);
  return l;
}

export async function giveAdvance(d, user) {
  const { dup } = await start(d);
  if (dup) return dup;
  return withTransaction(async (conn) => {
    const l = await lockLabourer(conn, d.labourer_id, { forAdvance: true });
    const entryNo = await nextDocNo(conn, 'ADV', d.pay_date);
    const [r] = await conn.query(`INSERT INTO labour_payments
      (entry_no, entry_type, labourer_id, pay_date, amount, payment_mode, notes, request_id, created_by)
      VALUES (?, 'ADVANCE', ?, ?, ?, ?, ?, ?, ?)`,
    [entryNo, l.id, d.pay_date, d.amount, d.payment_mode, d.notes, d.request_id || null, user.id]);
    await audit(conn, user.id, 'CREATED', 'labour_advance', r.insertId, { entry_no: entryNo, labourer: l.name, amount: d.amount });
    return { id: r.insertId, entry_no: entryNo };
  });
}

export async function paySalary(d, user) {
  const { dup } = await start(d);
  if (dup) return dup;
  if (d.salary_month > d.pay_date.slice(0, 7)) throw new HttpError(400, 'Salary cannot be paid for a month that has not started');
  const dim = daysInMonth(d.salary_month);
  if (D.parse(d.days_worked, 1) > BigInt(dim) * 10n) throw new HttpError(400, `${d.salary_month} has only ${dim} days`);

  return withTransaction(async (conn) => {
    const l = await lockLabourer(conn, d.labourer_id);
    const [[paid]] = await conn.query(
      "SELECT entry_no FROM labour_payments WHERE labourer_id = ? AND salary_month = ? AND entry_type = 'SALARY' AND status = 'ACTIVE'",
      [l.id, d.salary_month]);
    if (paid) throw new HttpError(409, `${l.name}'s salary for ${d.salary_month} is already paid (${paid.entry_no}). Cancel it first to correct it`);

    const earned = earnedFor(l.pay_type, l.rate, d.days_worked, d.salary_month);
    const extra = D.money(d.extra || '0');
    const cut = D.money(d.advance_cut || '0');
    const pending = D.money(l.pending_advance);
    if (cut > pending) throw new HttpError(400, `Advance cut is more than the pending advance of ₹${D.fmtMoney(pending)}`);
    if (cut > earned + extra) throw new HttpError(400, 'Advance cut is more than the salary earned');
    const net = earned + extra - cut;

    const entryNo = await nextDocNo(conn, 'SAL', d.pay_date);
    const [r] = await conn.query(`INSERT INTO labour_payments
      (entry_no, entry_type, labourer_id, pay_date, salary_month, days_worked, rate, earned, extra, advance_cut, amount,
       payment_mode, notes, request_id, created_by)
      VALUES (?, 'SALARY', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [entryNo, l.id, d.pay_date, d.salary_month, d.days_worked, l.rate, D.fmtMoney(earned), D.fmtMoney(extra), D.fmtMoney(cut),
      D.fmtMoney(net), d.payment_mode, d.notes, d.request_id || null, user.id]);
    await audit(conn, user.id, 'CREATED', 'labour_salary', r.insertId,
      { entry_no: entryNo, labourer: l.name, month: d.salary_month, earned: D.fmtMoney(earned), advance_cut: D.fmtMoney(cut), paid: D.fmtMoney(net) });
    return { id: r.insertId, entry_no: entryNo, earned: D.fmtMoney(earned), amount: D.fmtMoney(net) };
  });
}

/** Cancel with a reason; the entry stays listed. An advance already cut from a salary cannot be cancelled. */
export async function cancelLabourPayment(id, reason, user) {
  return withTransaction(async (conn) => {
    const [[p]] = await conn.query('SELECT * FROM labour_payments WHERE id = ? FOR UPDATE', [id]);
    if (!p) throw notFound('Entry');
    if (p.status === 'CANCELLED') throw new HttpError(400, 'This entry is already cancelled');
    if (p.entry_type === 'ADVANCE') {
      const [[l]] = await conn.query(`SELECT l.id, ${PENDING_SQL} AS pending_advance FROM labourers l WHERE l.id = ? FOR UPDATE`, [p.labourer_id]);
      if (D.money(l.pending_advance) < D.money(p.amount)) {
        throw new HttpError(400, 'This advance has already been cut from a salary. Cancel that salary first');
      }
    }
    await conn.query("UPDATE labour_payments SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ? WHERE id = ?",
      [user.id, reason, id]);
    await audit(conn, user.id, 'CANCELLED', 'labour_payment', id, { entry_no: p.entry_no, amount: p.amount, reason });
    return { id };
  });
}

export async function listLabourPayments(q) {
  const f = filters([
    ['p.pay_date >= ?', q.from], ['p.pay_date <= ?', q.to], ['p.labourer_id = ?', q.labourer_id],
    ['p.entry_type = ?', q.entry_type], ['p.salary_month = ?', q.salary_month], ['p.status = ?', q.status],
  ]);
  const res = await queryPage(`
    SELECT p.id, p.entry_no, p.entry_type, p.pay_date, p.salary_month, l.name AS labourer_name, l.work, l.pay_type,
           p.days_worked, p.rate, p.earned, p.extra, p.advance_cut, p.amount,
           CASE WHEN p.status = 'ACTIVE' THEN p.amount ELSE 0 END AS counted_amount,
           p.payment_mode, p.notes, p.status, p.cancel_reason, u.name AS entered_by, p.created_at
    FROM labour_payments p JOIN labourers l ON l.id = p.labourer_id JOIN users u ON u.id = p.created_by
    WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['pay_date', 'entry_no', 'labourer_name', 'salary_month', 'amount', 'created_at'],
    search: ['entry_no', 'labourer_name', 'work', 'notes'],
    sums: ['counted_amount'],
    defaultSort: 'created_at',
  });
  return { ...res, totals: { amount: res.totals.counted_amount } }; // cancelled entries do not count
}
