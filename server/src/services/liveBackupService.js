// Instant copy. A few seconds after anything is saved (an entry, a bill photo, a cancel, a setting),
// the whole database is copied again and the bill files are brought up to date:
//   <BACKUP_DIR>/latest/<database>_latest.sql.gz           on this computer
//   <USB drive>/Sunrise-Backups/latest/<database>_latest.sql.gz   when the USB drive is plugged in
// Each new copy replaces the previous one. It is written beside it, checked, flushed to the disk and only
// then swapped in, so a power cut during a copy leaves the previous good copy in place.
// The evening backup still keeps one dated copy a day: if a wrong entry or deletion is saved, the instant
// copy holds it too, and an older dated copy is the way back.
import path from 'node:path';
import { copyFile, readFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { env } from '../config/env.js';
import { backupConfig, dumpTo, findUsb, logLine, mirrorFiles, replaceSafely } from './backupService.js';

const WAIT_MS = Number(process.env.LIVE_BACKUP_WAIT_MS || 5000); // quiet time after the last entry
const MAX_WAIT_MS = 60000;                                         // never longer than this during a busy spell
const fileName = () => `${env.db.database}_latest.sql.gz`;
export const latestFile = (base = backupConfig.dir) => path.join(base, 'latest', fileName());

const state = { enabled: false, timer: null, firstChange: 0, running: null, again: false, ok: null, error: null, usb: null, usbCheckedAt: 0 };

/** Only the real app (npm start) makes instant copies: tests and the dev API must never overwrite them. */
export function enableLiveBackup() {
  state.enabled = true;
  changed(); // start with a fresh copy
}

/** Call after something was saved. The copy runs once things go quiet for a few seconds. */
export function changed() {
  if (!state.enabled) return;
  const now = Date.now();
  if (!state.timer) state.firstChange = now;
  clearTimeout(state.timer);
  const wait = Math.max(0, Math.min(WAIT_MS, state.firstChange + MAX_WAIT_MS - now));
  state.timer = setTimeout(() => { state.timer = null; copyNow(); }, wait);
}

/** The USB drive letter, looked up at most once a minute (the lookup takes a moment). */
async function usbFolder() {
  if (Date.now() - state.usbCheckedAt > 60000) {
    state.usb = await findUsb();
    state.usbCheckedAt = Date.now();
  }
  return state.usb;
}

/** A dump is complete only if mysqldump got to its last line. */
async function checkDump(file) {
  const tail = gunzipSync(await readFile(file)).subarray(-300).toString('utf8');
  if (!tail.includes('Dump completed')) throw new Error('The copy was cut short');
}

export async function copyNow() {
  if (state.running) { state.again = true; return state.running; }
  state.running = (async () => {
    const started = Date.now();
    try {
      const local = latestFile();
      const dump = await dumpTo(local);
      await checkDump(local);
      const files = await mirrorFiles(env.uploadDir, path.join(backupConfig.dir, 'uploads'));
      let onUsb = null;
      const usb = await usbFolder();
      if (usb) {
        try {
          await replaceSafely(latestFile(usb), (tmp) => copyFile(local, tmp));
          await mirrorFiles(env.uploadDir, path.join(usb, 'uploads'));
          onUsb = usb.slice(0, 2);
        } catch (e) {
          state.usbCheckedAt = 0; // the drive may have been pulled out: look again next time
          await logLine(`Instant copy: could not write to the USB drive (${e.message})`);
        }
      }
      state.ok = { at: new Date().toISOString(), bytes: dump.bytes, usb: onUsb, newFiles: files.copied, ms: Date.now() - started };
      state.error = null;
    } catch (e) {
      state.error = { at: new Date().toISOString(), message: e.message };
      console.error(`Instant copy failed: ${e.message}`);
      await logLine(`Instant copy FAILED: ${e.message}`);
    } finally {
      state.running = null;
      if (state.again) { state.again = false; changed(); }
    }
  })();
  return state.running;
}

/** For the Backups page: when the instant copy was last made and where. */
export async function liveBackupStatus() {
  let ok = state.ok;
  if (!ok) { // the app was restarted: the file on disk still tells when it was made
    const s = await stat(latestFile()).catch(() => null);
    if (s) ok = { at: s.mtime.toISOString(), bytes: s.size, usb: null };
  }
  return {
    enabled: state.enabled, pending: Boolean(state.timer || state.running), ok, error: state.error,
    file: latestFile(), usbLabel: backupConfig.usbLabel,
  };
}
