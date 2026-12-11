// Creates one login with a strong random password. The password is written to the root .env
// (as <USERNAME>_PASSWORD) and never printed, so it does not end up in a terminal log.
// Usage: npm run user:add -- WORKER store.worker "Store Worker"
// The person can change it after signing in; an admin can reset it in Settings → Users.
import { appendFile, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pool, query } from '../config/db.js';
import { ROLES } from '../config/permissions.js';

const [role, username, name] = process.argv.slice(2);
const fail = (msg) => { console.error(msg); process.exit(1); };
if (!ROLES.includes(role) || !username || !name) fail(`Usage: npm run user:add -- <${ROLES.join('|')}> <username> "<Full name>"`);
if (!/^[a-zA-Z0-9._-]{3,50}$/.test(username)) fail('Username: 3 to 50 letters, numbers, dot, dash or underscore');

const envFile = new URL('../../../.env', import.meta.url);
const key = `${username.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_PASSWORD`;
const envText = await readFile(envFile, 'utf8');
if (new RegExp(`^${key}=`, 'm').test(envText)) fail(`${key} is already in .env. Nothing changed`);
const [taken] = await query('SELECT id FROM users WHERE username = ?', [username]);
if (taken) fail(`Username "${username}" already exists. Nothing changed`);

const password = randomBytes(12).toString('base64url'); // 16 characters
await query('INSERT INTO users (name, username, password_hash, role) VALUES (?, ?, ?, ?)', [name, username, await bcrypt.hash(password, 10), role]);
await appendFile(envFile, `${envText.endsWith('\n') ? '' : '\n'}# Login "${username}" (${role}), created ${new Date().toISOString().slice(0, 10)}\n${key}=${password}\n`);
console.log(`Login "${username}" (${role}) created. Its password is ${key} in .env`);
await pool.end();
