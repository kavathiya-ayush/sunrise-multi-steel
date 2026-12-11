import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../config/db.js';
import { can } from '../config/permissions.js';
import { HttpError } from '../utils/http.js';

export async function authenticate(req, _res, next) {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  if (!token) throw new HttpError(401, 'Please log in');
  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret);
  } catch {
    throw new HttpError(401, 'Your session has expired. Please log in again');
  }
  // Re-read the user so a deactivated user or a changed role takes effect at once.
  const [user] = await query('SELECT id, name, username, role, is_active FROM users WHERE id = ?', [payload.sub]);
  if (!user?.is_active) throw new HttpError(401, 'This account is not active');
  req.user = user;
  next();
}

export const allow = (perm) => (req, _res, next) => {
  if (!can(req.user.role, perm)) throw new HttpError(403, 'You do not have permission for this action');
  next();
};
