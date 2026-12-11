// Brings an existing database up to date without losing data. Safe to run more than once.
// Usage: npm run db:migrate
//   1. Roles: Storekeeper becomes Worker, Accountant becomes Manager.
//   2. Expense tracker: the expenses table and the expense type list in settings.
//   3. Labour salary: the labourers and labour_payments tables.
import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';

const db = env.db.database;
if (!/^\w+$/.test(db)) throw new Error('DB_NAME may contain only letters, numbers and _');
const conn = await mysql.createConnection({
  host: env.db.host, port: env.db.port, database: db,
  user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASSWORD || '',
});
const column = async (table, name) => (await conn.query(
  'SELECT COLUMN_TYPE AS type FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?', [db, table, name]))[0][0];

try {
  const role = await column('users', 'role');
  if (/STOREKEEPER|ACCOUNTANT/.test(role.type)) {
    await conn.query("ALTER TABLE users MODIFY role ENUM('ADMIN','STOREKEEPER','ACCOUNTANT','MANAGER','WORKER') NOT NULL");
    const [w] = await conn.query("UPDATE users SET role = 'WORKER' WHERE role = 'STOREKEEPER'");
    const [m] = await conn.query("UPDATE users SET role = 'MANAGER' WHERE role = 'ACCOUNTANT'");
    await conn.query("ALTER TABLE users MODIFY role ENUM('ADMIN','MANAGER','WORKER') NOT NULL");
    console.log(`Roles merged: ${w.affectedRows} storekeeper(s) now Worker, ${m.affectedRows} accountant(s) now Manager`);
  } else console.log('Roles already up to date');

  if (!(await column('company_settings', 'expense_types'))) {
    await conn.query('ALTER TABLE company_settings ADD COLUMN expense_types TEXT NULL AFTER locations');
    await conn.query('UPDATE company_settings SET expense_types = ? WHERE id = 1', [JSON.stringify(
      ['Electricity', 'Furnace & refractory consumption', 'CCM consumption', 'Maintenance & repair', 'Gas & fuel', 'Water', 'Laboratory'])]);
    await conn.query('ALTER TABLE company_settings MODIFY expense_types TEXT NOT NULL');
    console.log('Expense types added to settings');
  } else console.log('Expense types already in settings');

  // New tables exactly as schema.sql defines them.
  const schema = await readFile(new URL('../../../database/schema.sql', import.meta.url), 'utf8');
  for (const table of ['expenses', 'labourers', 'labour_payments']) {
    const ddl = schema.match(new RegExp(`CREATE TABLE ${table} \\([\\s\\S]*?\\n\\);`))[0].replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS');
    await conn.query(ddl);
    console.log(`Table ${table} ready`);
  }
} finally {
  await conn.end();
}
