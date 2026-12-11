import { withTransaction, query, audit } from '../config/db.js';

const LISTS = ['payment_modes', 'payment_accounts', 'departments', 'locations', 'expense_types'];

export async function getSettings() {
  const [s] = await query('SELECT * FROM company_settings WHERE id = 1');
  for (const k of LISTS) s[k] = JSON.parse(s[k]);
  s.allow_negative_stock = Boolean(s.allow_negative_stock);
  return s;
}

export async function updateSettings(d, user) {
  return withTransaction(async (conn) => {
    const row = { ...d, allow_negative_stock: d.allow_negative_stock ? 1 : 0 };
    for (const k of LISTS) row[k] = JSON.stringify([...new Set(d[k])]);
    await conn.query('UPDATE company_settings SET ? WHERE id = 1', [row]);
    await audit(conn, user.id, 'UPDATED', 'settings', 1, { allow_negative_stock: d.allow_negative_stock });
    return getSettings();
  });
}
