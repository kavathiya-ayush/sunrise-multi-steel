// Billets, the plant's finished product. Kept per size, in MT and pieces.
//   MADE     billets cast (adds stock)
//   OUT      billets that left the yard (takes stock; no party or vehicle is recorded)
//   OPENING  billets already in the yard when a size was added
// Stock is never stored: it is always worked out from the ACTIVE entries, so it can't drift.
import { withTransaction, query, nextDocNo, audit } from '../config/db.js';
import { HttpError, notFound } from '../utils/http.js';
import { queryPage, filters } from '../utils/list.js';
import { assertNotFuture } from './stockService.js';
import { parse } from '../utils/decimal.js';

const mt = (v) => parse(v, 3); // exact MT, never floating point
const fmtMt = (v) => Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 });

const SIGNED_WEIGHT = "CASE WHEN e.entry_type = 'OUT' THEN -e.weight_mt ELSE e.weight_mt END";
const SIGNED_PIECES = "CASE WHEN e.entry_type = 'OUT' THEN -e.pieces ELSE e.pieces END";
const PREFIX = { MADE: 'BM', OUT: 'BO', OPENING: 'BOP' };
export const TYPE_LABEL = { MADE: 'Made', OUT: 'Out', OPENING: 'Opening stock' };

async function stockOf(conn, sizeId) {
  const [[s]] = await conn.query(`
    SELECT COALESCE(SUM(${SIGNED_WEIGHT}), 0) AS weight_mt, COALESCE(SUM(${SIGNED_PIECES}), 0) AS pieces
    FROM billet_entries e WHERE e.size_id = ? AND e.status = 'ACTIVE'`, [sizeId]);
  return s;
}

// ---------- Sizes ----------
/** Every size with its stock, what was made and sent out today and this month. */
export function listSizes(today) {
  const month = `${today.slice(0, 7)}-01`;
  return query(`
    SELECT s.id, s.name, s.is_active,
      COALESCE(SUM(CASE WHEN e.status = 'ACTIVE' THEN ${SIGNED_WEIGHT} END), 0) AS stock_weight,
      COALESCE(SUM(CASE WHEN e.status = 'ACTIVE' THEN ${SIGNED_PIECES} END), 0) AS stock_pieces,
      COALESCE(SUM(CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'MADE' AND e.entry_date = ? THEN e.weight_mt END), 0) AS made_today_weight,
      COALESCE(SUM(CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'MADE' AND e.entry_date = ? THEN e.pieces END), 0) AS made_today_pieces,
      COALESCE(SUM(CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'OUT' AND e.entry_date = ? THEN e.weight_mt END), 0) AS out_today_weight,
      COALESCE(SUM(CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'OUT' AND e.entry_date = ? THEN e.pieces END), 0) AS out_today_pieces,
      COALESCE(SUM(CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'MADE' AND e.entry_date >= ? THEN e.weight_mt END), 0) AS made_month_weight,
      COALESCE(SUM(CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'OUT' AND e.entry_date >= ? THEN e.weight_mt END), 0) AS out_month_weight
    FROM billet_sizes s LEFT JOIN billet_entries e ON e.size_id = s.id
    GROUP BY s.id ORDER BY s.is_active DESC, s.name`, [today, today, today, today, month, month]);
}

/** Add a size, with the billets of that size already in the yard if any. */
export async function createSize(d, user) {
  if (d.opening_entry_date) assertNotFuture(d.opening_entry_date);
  const hasOpening = Boolean(d.opening_weight_mt || d.opening_pieces);
  if (hasOpening && !(Number(d.opening_weight_mt) > 0 && Number(d.opening_pieces) > 0)) {
    throw new HttpError(400, 'For billets already in the yard, enter both the weight and the pieces');
  }
  return withTransaction(async (conn) => {
    const [[same]] = await conn.query('SELECT id, name, is_active FROM billet_sizes WHERE LOWER(name) = LOWER(?)', [d.name]);
    if (same?.is_active) throw new HttpError(409, `${same.name} is already in the list`);
    let id = same?.id;
    if (same) {
      await conn.query('UPDATE billet_sizes SET is_active = 1 WHERE id = ?', [id]);
      await audit(conn, user.id, 'UPDATED', 'billet_size', id, { name: same.name, is_active: true });
    } else {
      [{ insertId: id }] = await conn.query('INSERT INTO billet_sizes (name) VALUES (?)', [d.name]);
      await audit(conn, user.id, 'CREATED', 'billet_size', id, { name: d.name });
    }
    if (hasOpening) {
      const date = d.opening_entry_date;
      const entryNo = await nextDocNo(conn, PREFIX.OPENING, date);
      const [e] = await conn.query(`INSERT INTO billet_entries (entry_no, entry_type, entry_date, size_id, weight_mt, pieces, note, created_by)
        VALUES (?, 'OPENING', ?, ?, ?, ?, 'Already in the yard when the size was added', ?)`, [entryNo, date, id, d.opening_weight_mt, d.opening_pieces, user.id]);
      await audit(conn, user.id, 'CREATED', 'billet_entry', e.insertId, { size_id: id, entry_no: entryNo, type: 'OPENING', weight_mt: d.opening_weight_mt, pieces: d.opening_pieces });
    }
    return { id, name: same?.name ?? d.name };
  });
}

/** A size with billets still in stock can't be hidden: they would disappear from the stock list. */
export async function setSizeActive(id, isActive, user) {
  return withTransaction(async (conn) => {
    const [[s]] = await conn.query('SELECT * FROM billet_sizes WHERE id = ? FOR UPDATE', [id]);
    if (!s) throw notFound('Billet size');
    if (!isActive) {
      const st = await stockOf(conn, id);
      if (mt(st.weight_mt) !== 0n || Number(st.pieces) !== 0) throw new HttpError(400, `${s.name} still has billets in stock. Send them out first`);
    }
    await conn.query('UPDATE billet_sizes SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, id]);
    await audit(conn, user.id, 'UPDATED', 'billet_size', id, { is_active: isActive });
    return { id };
  });
}

// ---------- Made / out ----------
export async function createEntry(d, user) {
  assertNotFuture(d.entry_date);
  if (d.request_id) {
    const [dup] = await query('SELECT id, entry_no FROM billet_entries WHERE request_id = ?', [d.request_id]);
    if (dup) return { ...dup, duplicate: true };
  }
  return withTransaction(async (conn) => {
    // Lock the size so two people sending out the last billets at once can't both succeed.
    const [[size]] = await conn.query('SELECT * FROM billet_sizes WHERE id = ? FOR UPDATE', [d.size_id]);
    if (!size?.is_active) throw new HttpError(400, 'Choose a billet size from the list');
    if (d.entry_type === 'OUT') {
      const st = await stockOf(conn, d.size_id);
      if (mt(d.weight_mt) > mt(st.weight_mt) || Number(d.pieces) > Number(st.pieces)) {
        throw new HttpError(400, `Only ${fmtMt(st.weight_mt)} MT (${st.pieces} pcs) of ${size.name} billets are in stock`);
      }
    }
    const entryNo = await nextDocNo(conn, PREFIX[d.entry_type], d.entry_date);
    const [r] = await conn.query(`INSERT INTO billet_entries (entry_no, entry_type, entry_date, size_id, weight_mt, pieces, note, request_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [entryNo, d.entry_type, d.entry_date, d.size_id, d.weight_mt, d.pieces, d.note, d.request_id || null, user.id]);
    await audit(conn, user.id, 'CREATED', 'billet_entry', r.insertId, { entry_no: entryNo, type: d.entry_type, size: size.name, weight_mt: d.weight_mt, pieces: d.pieces });
    return { id: r.insertId, entry_no: entryNo };
  });
}

/** Wrong entries are cancelled with a reason and stay listed. Billets that already went out can't be un-made. */
export async function cancelEntry(id, reason, user) {
  return withTransaction(async (conn) => {
    const [[e]] = await conn.query('SELECT * FROM billet_entries WHERE id = ?', [id]);
    if (!e) throw notFound('Billet entry');
    await conn.query('SELECT id FROM billet_sizes WHERE id = ? FOR UPDATE', [e.size_id]);
    const [[cur]] = await conn.query('SELECT status FROM billet_entries WHERE id = ? FOR UPDATE', [id]);
    if (cur.status === 'CANCELLED') throw new HttpError(400, 'This entry is already cancelled');
    if (e.entry_type !== 'OUT') {
      const st = await stockOf(conn, e.size_id);
      if (mt(e.weight_mt) > mt(st.weight_mt) || Number(e.pieces) > Number(st.pieces)) {
        throw new HttpError(400, 'These billets have already gone out. Cancel the billets-out entries first');
      }
    }
    await conn.query("UPDATE billet_entries SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ? WHERE id = ?", [user.id, reason, id]);
    await audit(conn, user.id, 'CANCELLED', 'billet_entry', id, { entry_no: e.entry_no, type: e.entry_type, reason });
    return { id };
  });
}

export async function listEntries(q) {
  const f = filters([
    ['e.entry_date >= ?', q.from], ['e.entry_date <= ?', q.to], ['e.size_id = ?', q.size_id],
    ['e.entry_type = ?', q.entry_type], ['e.status = ?', q.status],
  ]);
  const res = await queryPage(`
    SELECT e.id, e.entry_no, e.entry_type, e.entry_date, e.size_id, s.name AS size_name, e.weight_mt, e.pieces, e.note,
           e.status, e.cancel_reason, u.name AS entered_by, e.created_at,
           CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'MADE' THEN e.weight_mt ELSE 0 END AS made_weight,
           CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'MADE' THEN e.pieces ELSE 0 END AS made_pieces,
           CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'OUT' THEN e.weight_mt ELSE 0 END AS out_weight,
           CASE WHEN e.status = 'ACTIVE' AND e.entry_type = 'OUT' THEN e.pieces ELSE 0 END AS out_pieces
    FROM billet_entries e JOIN billet_sizes s ON s.id = e.size_id JOIN users u ON u.id = e.created_by
    WHERE 1 = 1 ${f.sql}`, f.params, q, {
    sortable: ['entry_date', 'entry_no', 'size_name', 'weight_mt', 'pieces', 'created_at'],
    search: ['entry_no', 'size_name', 'note'],
    sums: ['made_weight', 'made_pieces', 'out_weight', 'out_pieces'],
    defaultSort: 'created_at',
  });
  return res;
}
