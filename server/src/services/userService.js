import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { withTransaction, query, audit } from '../config/db.js';
import { permissionsFor } from '../config/permissions.js';
import { HttpError, notFound } from '../utils/http.js';

// Wrong passwords: after 5 tries in 15 minutes a username waits 10 minutes, so nobody on the
// Wi-Fi can try thousands of passwords. Kept in memory: a restart clears it.
const FAIL_LIMIT = 5, FAIL_WINDOW = 15 * 60_000, LOCK_FOR = 10 * 60_000;
const failures = new Map(); // username -> { count, first, lockedUntil }

export async function login({ username, password }) {
  const key = username.toLowerCase();
  const f = failures.get(key);
  if (f?.lockedUntil > Date.now()) {
    throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil((f.lockedUntil - Date.now()) / 60_000)} minutes, or ask the admin to reset it`);
  }
  const [u] = await query('SELECT * FROM users WHERE username = ?', [username]);
  // Same message for unknown user and wrong password, so usernames cannot be guessed.
  if (!u || !(await bcrypt.compare(password, u.password_hash))) {
    const now = Date.now();
    const cur = f && now - f.first < FAIL_WINDOW ? f : { count: 0, first: now };
    cur.count += 1;
    if (cur.count >= FAIL_LIMIT) { cur.lockedUntil = now + LOCK_FOR; cur.count = 0; cur.first = now; }
    failures.set(key, cur);
    throw new HttpError(401, 'Wrong username or password');
  }
  failures.delete(key);
  if (!u.is_active) throw new HttpError(403, 'This account is not active. Contact the admin');
  const token = jwt.sign({ sub: u.id, role: u.role }, env.jwtSecret, { expiresIn: env.jwtExpires });
  await query("INSERT INTO audit_logs (user_id, action, entity, entity_id) VALUES (?, 'LOGIN', 'user', ?)", [u.id, u.id]);
  return { token, user: profile(u) };
}

export const profile = (u) => ({ id: u.id, name: u.name, username: u.username, role: u.role, permissions: permissionsFor(u.role) });

export const listUsers = () => query('SELECT id, name, username, role, is_active, created_at FROM users ORDER BY name');

export const approverOptions = () =>
  query("SELECT id, name, role FROM users WHERE is_active = 1 AND role IN ('ADMIN','MANAGER') ORDER BY name");

export async function createUser(d, actor) {
  if (!d.password) throw new HttpError(400, 'Set a password for the new user');
  return withTransaction(async (conn) => {
    const [r] = await conn.query('INSERT INTO users SET ?', [{
      name: d.name, username: d.username, role: d.role, password_hash: await bcrypt.hash(d.password, 10),
    }]);
    await audit(conn, actor.id, 'CREATED', 'user', r.insertId, { username: d.username, role: d.role });
    return { id: r.insertId };
  });
}

export async function updateUser(id, d, actor) {
  return withTransaction(async (conn) => {
    const [[u]] = await conn.query('SELECT * FROM users WHERE id = ? FOR UPDATE', [id]);
    if (!u) throw notFound('User');
    const active = d.is_active === false ? 0 : 1;
    if (u.id === actor.id && (d.role !== 'ADMIN' || !active)) throw new HttpError(400, 'You cannot remove your own admin access');
    if (u.role === 'ADMIN' && (d.role !== 'ADMIN' || !active)) {
      const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN' AND is_active = 1 AND id <> ?", [id]);
      if (!n) throw new HttpError(400, 'At least one active admin must remain');
    }
    const fields = { name: d.name, username: d.username, role: d.role, is_active: active };
    if (d.password) fields.password_hash = await bcrypt.hash(d.password, 10);
    await conn.query('UPDATE users SET ? WHERE id = ?', [fields, id]);
    await audit(conn, actor.id, 'UPDATED', 'user', id, { role: d.role, is_active: active, password_reset: Boolean(d.password) });
    return { id };
  });
}

export async function changePassword(user, { current_password, new_password }) {
  const [u] = await query('SELECT password_hash FROM users WHERE id = ?', [user.id]);
  if (!(await bcrypt.compare(current_password, u.password_hash))) throw new HttpError(400, 'Current password is wrong');
  await query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(new_password, 10), user.id]);
  return { ok: true };
}
