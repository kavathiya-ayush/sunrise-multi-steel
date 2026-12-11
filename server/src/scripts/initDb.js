// Creates the database, the app's MySQL user, the first admin and the default materials.
// Usage: npm run db:init            (refuses if the database already has users)
//        npm run db:init -- --reset (wipes everything and starts again)
import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';

const root = {
  host: env.db.host, port: env.db.port,
  user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASSWORD || '',
  multipleStatements: true,
};
const { ADMIN_USERNAME = 'admin', ADMIN_PASSWORD, ADMIN_NAME = 'Administrator' } = process.env;
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) throw new Error('Set ADMIN_PASSWORD (8+ characters) in .env for the first admin login');

const db = env.db.database;
if (!/^\w+$/.test(db)) throw new Error('DB_NAME may contain only letters, numbers and _');
const sqlFile = async (name) =>
  (await readFile(new URL(`../../../database/${name}`, import.meta.url), 'utf8')).replaceAll('steel_plant', db);

const conn = await mysql.createConnection(root);
try {
  const [[exists]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', [db, 'users']);
  if (exists.n && !process.argv.includes('--reset')) {
    const [[{ n }]] = await conn.query(`SELECT COUNT(*) AS n FROM \`${db}\`.users`);
    if (n) {
      console.log(`Database "${db}" already has ${n} user(s). Nothing changed. Run "npm run db:init -- --reset" to wipe it.`);
      process.exit(0);
    }
  }

  await conn.query(await sqlFile('schema.sql'));
  console.log(`Schema created in "${db}"`);

  if (env.db.user !== root.user) {
    // The app gets data rights only: it cannot drop or alter tables.
    await conn.query('CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?', [env.db.user, 'localhost', env.db.password]);
    await conn.query('ALTER USER ?@? IDENTIFIED BY ?', [env.db.user, 'localhost', env.db.password]);
    await conn.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON \`${db}\`.* TO ?@?`, [env.db.user, 'localhost']);
    await conn.query('FLUSH PRIVILEGES');
    console.log(`MySQL user "${env.db.user}" ready`);
  }

  await conn.query(`INSERT INTO \`${db}\`.users (name, username, password_hash, role) VALUES (?, ?, ?, 'ADMIN')`,
    [ADMIN_NAME, ADMIN_USERNAME, await bcrypt.hash(ADMIN_PASSWORD, 10)]);
  console.log(`Admin login created: ${ADMIN_USERNAME}`);

  await conn.query(await sqlFile('seed.sql'));
  console.log('Default categories and materials loaded');
} finally {
  await conn.end();
}
