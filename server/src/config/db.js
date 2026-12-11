import mysql from 'mysql2/promise';
import { env } from './env.js';

// dateStrings keeps DATE columns as 'YYYY-MM-DD' so no time-zone shift; DECIMAL stays a string.
export const pool = mysql.createPool({
  ...env.db,
  connectionLimit: 10,
  dateStrings: true,
  decimalNumbers: false,
});

export async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

/** Run fn(conn) inside one DB transaction; any thrown error rolls everything back. */
export async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Next document number like PUR-2026-00001; the upsert row-locks the counter until commit. */
export async function nextDocNo(conn, prefix, date, { pad = 5, yearly = true } = {}) {
  const year = yearly ? Number(String(date).slice(0, 4)) : 0;
  await conn.query(
    `INSERT INTO doc_sequences (prefix, year, next_val) VALUES (?, ?, LAST_INSERT_ID(1))
     ON DUPLICATE KEY UPDATE next_val = LAST_INSERT_ID(next_val + 1)`,
    [prefix, year],
  );
  const [[{ n }]] = await conn.query('SELECT LAST_INSERT_ID() AS n');
  return yearly ? `${prefix}-${year}-${String(n).padStart(pad, '0')}` : `${prefix}-${String(n).padStart(pad, '0')}`;
}

export async function audit(conn, userId, action, entity, entityId, details) {
  await conn.query(
    'INSERT INTO audit_logs (user_id, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?)',
    [userId, action, entity, entityId == null ? null : String(entityId), details ? JSON.stringify(details) : null],
  );
}
