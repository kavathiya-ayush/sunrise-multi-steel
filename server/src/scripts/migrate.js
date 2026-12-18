// Brings an existing database up to date without losing data. Safe to run more than once.
// Usage: npm run db:migrate
//   1. Roles: Storekeeper becomes Worker, Accountant becomes Manager.
//   2. Expense tracker: the expense types and expenses tables.
//   3. Labour salary: the labourers and labour_payments tables.
//   4. Bill photos and PDFs attached to purchases: the purchase_files table.
//   5. Backups: the backup_runs table.
//   6. Billets: the billet_sizes and billet_entries tables.
//   7. A cancelled purchase no longer blocks entering the same supplier invoice again.
//   8. The link to Unit 2: the link_passes and link_status tables.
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
  for (const table of ['expense_types', 'expenses', 'labourers', 'labour_payments', 'purchase_files', 'backup_runs', 'billet_sizes', 'billet_entries', 'tally_settings', 'tally_names', 'tally_sync', 'link_passes', 'link_status']) {
    const ddl = schema.match(new RegExp(`CREATE TABLE ${table} \\([\\s\\S]*?\\n\\);`))[0].replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS');
    await conn.query(ddl);
    console.log(`Table ${table} ready`);
  }

  await conn.query("INSERT IGNORE INTO tally_settings (id, config) VALUES (1, '{}')");
  await conn.query('INSERT IGNORE INTO link_status (id) VALUES (1)');
  // Columns added to tally_sync after it first shipped.
  for (const [col, ddl] of [['unsure', 'TINYINT(1) NOT NULL DEFAULT 0'], ['tally_no', 'VARCHAR(60) NULL'], ['tally_type', 'VARCHAR(100) NULL'], ['tally_date', 'DATE NULL']]) {
    if (!(await column('tally_sync', col))) { await conn.query(`ALTER TABLE tally_sync ADD COLUMN ${col} ${ddl} AFTER tally_vch_id`); console.log(`tally_sync: added ${col}`); }
  }

  // A cancelled purchase must not block re-entering its invoice number: unique only while it counts.
  // Each step checks first, so a run that stopped half way finishes cleanly next time.
  const indexCols = async (name) => (await conn.query(`SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) AS cols
    FROM information_schema.statistics WHERE table_schema = ? AND table_name = 'purchases' AND index_name = ?`, [db, name]))[0][0].cols;
  if ((await indexCols('uq_supplier_invoice')) !== 'supplier_id,active_invoice_no') {
    if (!(await column('purchases', 'active_invoice_no'))) {
      await conn.query(`ALTER TABLE purchases ADD COLUMN active_invoice_no VARCHAR(50)
        AS (CASE WHEN status <> 'CANCELLED' THEN supplier_invoice_no END) PERSISTENT AFTER cancel_reason`);
    }
    // The supplier foreign key needs an index on supplier_id at every moment, so a stand-in key comes first.
    if (!(await indexCols('uq_supplier_active_invoice'))) await conn.query('ALTER TABLE purchases ADD UNIQUE KEY uq_supplier_active_invoice (supplier_id, active_invoice_no)');
    if (await indexCols('uq_supplier_invoice')) await conn.query('ALTER TABLE purchases DROP INDEX uq_supplier_invoice');
    await conn.query('ALTER TABLE purchases ADD UNIQUE KEY uq_supplier_invoice (supplier_id, active_invoice_no)');
    await conn.query('ALTER TABLE purchases DROP INDEX uq_supplier_active_invoice');
    console.log('Purchases: a cancelled invoice number can now be entered again');
  } else console.log('Purchase invoice rule already up to date');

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
