// Daily backup of the database and the bill photos/PDFs.
//   1. mysqldump the database to <BACKUP_DIR>/database/<name>_<date>.sql.gz
//   2. Prove the copy works: load it into a scratch database and compare row counts with the live one.
//   3. Copy new bill files to <BACKUP_DIR>/uploads (files are never changed, so only new ones are copied).
//   4. Do the same on the USB / second drive named BACKUP_USB_LABEL, whatever drive letter it has.
//   5. Delete database copies older than BACKUP_KEEP_DAYS (the newest 7 are always kept).
// Each run is written to the backup_runs table (shown in Settings > Backups) and to backup-log.txt.
import { spawn, execFile } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { appendFile, copyFile, mkdir, open, readdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';

export const backupConfig = {
  dir: process.env.BACKUP_DIR || 'C:/Sunrise-Backups',
  usbLabel: process.env.BACKUP_USB_LABEL ?? 'SUNRISE-BKP',
  keepDays: Number(process.env.BACKUP_KEEP_DAYS || 30),
};
const KEEP_AT_LEAST = 7;
const CHECK_DB = `${env.db.database}_backup_check`;

const root = () => ({
  host: env.db.host, port: env.db.port,
  user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASSWORD || '',
});

/** Folder holding mysqldump and mysql: MYSQL_BIN_DIR, else the usual XAMPP places, else PATH. */
export function mysqlTool(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const dirs = [process.env.MYSQL_BIN_DIR, 'C:/xampp/mysql/bin', 'D:/xampp/mysql/bin', 'C:/Program Files/MariaDB 10.4/bin'].filter(Boolean);
  for (const d of dirs) if (existsSync(path.join(d, exe))) return path.join(d, exe);
  return exe;
}

/** Date and time as 2026-12-11_1900, in the plant's time zone. */
export function stamp(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}_${p.hour === '24' ? '00' : p.hour}${p.minute}`;
}

function run(cmd, args, { input, output } = {}) {
  return new Promise((resolve, reject) => {
    const pw = root().password;
    const child = spawn(cmd, args, { env: { ...process.env, ...(pw && { MYSQL_PWD: pw }) }, windowsHide: true });
    let err = '';
    child.stderr.on('data', (b) => { err += b; });
    child.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? `${path.basename(cmd)} not found. Set MYSQL_BIN_DIR in .env` : e.message)));
    const flows = [];
    if (output) flows.push(pipeline(child.stdout, createGzip({ level: 6 }), createWriteStream(output)));
    if (input) flows.push(pipeline(createReadStream(input), createGunzip(), child.stdin));
    const done = new Promise((ok, bad) => child.on('close', (code) => (code === 0 ? ok() : bad(new Error(err.trim().split('\n').pop() || `${path.basename(cmd)} stopped with code ${code}`)))));
    Promise.all([done, ...flows]).then(resolve, (e) => { child.kill(); reject(e); });
  });
}

const connArgs = () => ['-h', env.db.host, '-P', String(env.db.port), '-u', root().user, '--default-character-set=utf8mb4'];

/** Force a written file onto the disk, so a power cut right after cannot leave it empty. */
export async function syncToDisk(file) {
  const fh = await open(file, 'r+');
  try { await fh.sync(); } finally { await fh.close(); }
}

/** Put a finished file in place of `file`: written as .part, flushed to disk, then swapped in.
 *  Until the swap the previous copy stays untouched, so a power cut mid-way never loses it. */
export async function replaceSafely(file, write) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.part`;
  try {
    await write(tmp);
    await syncToDisk(tmp);
    await rename(tmp, file);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
  return { file, bytes: (await stat(file)).size };
}

/** mysqldump the database, compressed, into `file` (replacing it safely). */
export const dumpTo = (file) => replaceSafely(file, (tmp) => run(mysqlTool('mysqldump'),
  [...connArgs(), '--single-transaction', '--routines', '--triggers', '--hex-blob', '--add-drop-table', env.db.database], { output: tmp }));

/** Write a compressed copy of the database. Returns its path and size. */
export const dumpDatabase = (folder, label = env.db.database) => dumpTo(path.join(folder, `${label}_${stamp()}.sql.gz`));

/** Load a .sql.gz copy into a database (the dump replaces each table it contains). */
export const loadDump = (file, database) => run(mysqlTool('mysql'), [...connArgs(), database], { input: file });

async function rowCounts(conn, database) {
  const [tables] = await conn.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'", [database]);
  const counts = {};
  for (const { t } of tables) if (t !== 'backup_runs') [[{ n: counts[t] }]] = await conn.query(`SELECT COUNT(*) AS n FROM \`${database}\`.\`${t}\``);
  return counts;
}

/** Restore the copy into a scratch database and compare every table's rows with the live database. */
export async function verifyDump(file) {
  const conn = await mysql.createConnection(root());
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${CHECK_DB}\``);
    await conn.query(`CREATE DATABASE \`${CHECK_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await loadDump(file, CHECK_DB);
    const [copy, live] = [await rowCounts(conn, CHECK_DB), await rowCounts(conn, env.db.database)];
    const tables = Object.keys(live);
    const missing = tables.filter((t) => !(t in copy));
    if (missing.length) throw new Error(`The backup is missing tables: ${missing.join(', ')}`);
    const changed = tables.filter((t) => copy[t] !== live[t]);
    return { tables: tables.length, rows: Object.values(copy).reduce((a, b) => a + b, 0), changed };
  } finally {
    await conn.query(`DROP DATABASE IF EXISTS \`${CHECK_DB}\``).catch(() => {});
    await conn.end();
  }
}

/** Copy files the backup does not have yet, or that changed since (bill files never change; certificates are renewed). */
export async function mirrorFiles(from, to) {
  let names;
  try { names = await readdir(from); } catch { return { copied: 0, total: 0 }; }
  await mkdir(to, { recursive: true });
  let copied = 0;
  for (const name of names) {
    const src = path.join(from, name), dst = path.join(to, name);
    const s = await stat(src);
    if (!s.isFile()) continue;
    const d = await stat(dst).catch(() => null);
    if (!d || d.size !== s.size || s.mtimeMs > d.mtimeMs + 1000) { await copyFile(src, dst); copied++; }
  }
  return { copied, total: names.length };
}

/** Delete database copies older than keepDays, always keeping the newest few. */
export async function pruneOld(folder, keepDays = backupConfig.keepDays) {
  const files = [];
  for (const name of await readdir(folder).catch(() => [])) {
    if (!name.endsWith('.sql.gz') || name.startsWith('before-restore')) continue;
    files.push({ name, time: (await stat(path.join(folder, name))).mtimeMs });
  }
  files.sort((a, b) => b.time - a.time);
  const cutoff = Date.now() - keepDays * 86400000;
  let removed = 0;
  for (const f of files.slice(KEEP_AT_LEAST)) if (f.time < cutoff) { await unlink(path.join(folder, f.name)); removed++; }
  return removed;
}

/** Drive letter of the USB / second drive with this name, or null when it is not plugged in. */
export async function findUsb(label = backupConfig.usbLabel) {
  if (!label || process.platform !== 'win32' || !/^[\w -]+$/.test(label)) return null;
  try {
    const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-Volume -FileSystemLabel '${label}' -ErrorAction SilentlyContinue | Where-Object DriveLetter | Select-Object -First 1).DriveLetter`], { windowsHide: true, timeout: 20000 });
    const letter = stdout.trim();
    return /^[A-Z]$/i.test(letter) ? `${letter.toUpperCase()}:/Sunrise-Backups` : null;
  } catch { return null; }
}

/** Status for the app: recent runs and one plain warning when backups need attention. */
export async function backupStatus(query) {
  const runs = await query('SELECT * FROM backup_runs ORDER BY id DESC LIMIT 15');
  const lastGood = runs.find((r) => r.status === 'OK' || r.status === 'WARNING');
  const last = runs.find((r) => r.status !== 'RUNNING');
  let warning = null;
  if (!lastGood) warning = 'No backup has been made yet.';
  else if (Date.now() - new Date(lastGood.started_at).getTime() > 2 * 86400000) {
    const days = Math.floor((Date.now() - new Date(lastGood.started_at).getTime()) / 86400000);
    warning = `No backup for ${days} days. Check that the computer is on in the evening and MySQL is running.`;
  }
  else if (last?.status === 'FAILED') warning = `The last backup failed: ${last.message}`;
  else if (last && !last.usb_path) warning = `The USB backup drive (${backupConfig.usbLabel}) was not plugged in. The backup is only on this computer.`;
  return { runs, warning, running: runs[0]?.status === 'RUNNING', config: { dir: backupConfig.dir, usbLabel: backupConfig.usbLabel, keepDays: backupConfig.keepDays } };
}

/** "Back up now": run the backup script in its own process; the page polls the status. */
export async function startBackup(query) {
  const [busy] = await query("SELECT id FROM backup_runs WHERE status = 'RUNNING' AND started_at > NOW() - INTERVAL 1 HOUR");
  if (busy) return { started: false };
  const script = fileURLToPath(new URL('../scripts/backup.js', import.meta.url));
  spawn(process.execPath, [script], { cwd: path.dirname(path.dirname(path.dirname(script))), detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return { started: true };
}

export const logLine = (text) => mkdir(backupConfig.dir, { recursive: true })
  .then(() => appendFile(path.join(backupConfig.dir, 'backup-log.txt'), `${new Date().toLocaleString('en-IN', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata' })}  ${text}\n`))
  .catch(() => {});
