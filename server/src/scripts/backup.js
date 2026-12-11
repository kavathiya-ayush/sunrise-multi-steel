// Back up the database and the bill files. Run by Windows Task Scheduler every evening,
// by "Back up now" in Settings > Backups, or by hand: npm run backup
import path from 'node:path';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';
import {
  backupConfig, dumpDatabase, findUsb, logLine, mirrorFiles, pruneOld, verifyDump,
} from '../services/backupService.js';
import { copyFile, mkdir } from 'node:fs/promises';

const mb = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const started = new Date();
let conn, runId;
// When started by the schedule (--wait), give MySQL up to 15 minutes to start: after a morning
// switch-on, the missed evening backup can run before XAMPP is up.
const tries = process.argv.includes('--wait') ? 16 : 1;
const connect = () => mysql.createConnection({ host: env.db.host, port: env.db.port, user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASSWORD || '', database: env.db.database });
try {
  for (let i = 1; ; i++) {
    try { conn = await connect(); break; } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 60000));
    }
  }
  // One backup at a time (a run older than an hour is treated as crashed).
  const [[busy]] = await conn.query("SELECT id FROM backup_runs WHERE status = 'RUNNING' AND started_at > NOW() - INTERVAL 1 HOUR");
  if (busy) { console.log('A backup is already running'); process.exit(0); }
  [{ insertId: runId }] = await conn.query("INSERT INTO backup_runs (status, message) VALUES ('RUNNING', 'Backing up')");
} catch (e) {
  const msg = `Backup FAILED: cannot reach the database (${e.message}). Is MySQL running?`;
  console.error(msg);
  await logLine(msg);
  process.exit(1);
}

const result = { status: 'OK', notes: [] };
try {
  // 1-2. Database copy on this computer, then prove it restores.
  const dbFolder = path.join(backupConfig.dir, 'database');
  const dump = await dumpDatabase(dbFolder);
  Object.assign(result, { db_file: dump.file, db_bytes: dump.bytes });
  const check = await verifyDump(dump.file);
  result.notes.push(`Database ${mb(dump.bytes)}, ${check.tables} tables, ${check.rows} rows, checked by a test restore`);
  if (check.changed.length) {
    result.status = 'WARNING';
    result.notes.push(`Entries were saved during the backup (${check.changed.join(', ')}); run it again later`);
  }

  // 3. Bill files.
  const files = await mirrorFiles(env.uploadDir, path.join(backupConfig.dir, 'uploads'));
  result.files_copied = files.copied;
  result.notes.push(`${files.total} bill files (${files.copied} new)`);

  // Phone certificates: without them every phone must be set up again after a reinstall.
  const { certDir } = await import('../services/certService.js');
  await mirrorFiles(certDir, path.join(backupConfig.dir, 'certs'));

  // 4. USB / second drive.
  const usb = await findUsb();
  if (usb) {
    await mkdir(path.join(usb, 'database'), { recursive: true });
    await copyFile(dump.file, path.join(usb, 'database', path.basename(dump.file)));
    await mirrorFiles(env.uploadDir, path.join(usb, 'uploads'));
    await mirrorFiles(certDir, path.join(usb, 'certs'));
    await pruneOld(path.join(usb, 'database'));
    result.usb_path = usb;
    result.notes.push(`Copied to the USB drive ${usb.slice(0, 2)}`);
  } else {
    result.status = 'WARNING';
    result.notes.push(`USB drive "${backupConfig.usbLabel}" not plugged in: backup kept on this computer only`);
  }

  // 5. Old copies.
  const removed = await pruneOld(dbFolder);
  if (removed) result.notes.push(`${removed} copies older than ${backupConfig.keepDays} days removed`);
} catch (e) {
  result.status = 'FAILED';
  result.notes.push(e.message);
}

const message = result.notes.join('. ').slice(0, 500);
await conn.query(
  'UPDATE backup_runs SET status = ?, finished_at = NOW(), db_file = ?, db_bytes = ?, files_copied = ?, usb_path = ?, message = ? WHERE id = ?',
  [result.status, result.db_file ?? null, result.db_bytes ?? null, result.files_copied ?? 0, result.usb_path ?? null, message, runId],
).catch(() => {});
await conn.end();
const line = `Backup ${result.status} in ${Math.round((Date.now() - started) / 1000)} s. ${message}`;
console.log(line);
await logLine(line);
process.exit(result.status === 'FAILED' ? 1 : 0);
