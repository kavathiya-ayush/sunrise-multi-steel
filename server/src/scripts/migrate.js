// Brings an existing database up to date without losing data. Safe to run more than once.
// Usage: npm run db:migrate
//   1. Roles: Storekeeper becomes Worker, Accountant becomes Manager.
//   2. Expense tracker: the expense types and expenses tables.
//   3. Labour salary: the labourers and labour_payments tables.
//   4. Bill photos and PDFs attached to purchases: the purchase_files table.
//   5. Backups: the backup_runs table.
//   6. Billets: the billet_sizes and billet_entries tables.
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

  // New tables exactly as schema.sql defines them.
  const schema = await readFile(new URL('../../../database/schema.sql', import.meta.url), 'utf8');
  for (const table of ['expense_types', 'expenses', 'labourers', 'labour_payments', 'purchase_files', 'backup_runs', 'billet_sizes', 'billet_entries']) {
    const ddl = schema.match(new RegExp(`CREATE TABLE ${table} \\([\\s\\S]*?\\n\\);`))[0].replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS');
    await conn.query(ddl);
    console.log(`Table ${table} ready`);
  }

  // Expense types used to be a list in settings; copy it into the table once.
  const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM expense_types');
  if (!n) {
    const old = await column('company_settings', 'expense_types');
    const [[row]] = old ? await conn.query('SELECT expense_types FROM company_settings WHERE id = 1') : [[null]];
    const names = row?.expense_types ? JSON.parse(row.expense_types)
      : ['Electricity', 'Furnace & refractory consumption', 'CCM consumption', 'Maintenance & repair', 'Gas & fuel', 'Water', 'Laboratory'];
    for (const name of names) await conn.query('INSERT IGNORE INTO expense_types (name) VALUES (?)', [name]);
    console.log(`Expense types copied: ${names.length}`);
  }
  // The old settings column is no longer used; it may stay, but must not block saving settings.
  if (await column('company_settings', 'expense_types')) await conn.query('ALTER TABLE company_settings MODIFY expense_types TEXT NULL');
} finally {
  await conn.end();
}
