// Put a backup back. This REPLACES the data in the database with the copy.
// Usage (stop the app first):
//   npm run db:restore                      lists the copies you can restore
//   npm run db:restore -- <file.sql.gz> --yes
// Before restoring, the current data is saved as before-restore_<date>.sql.gz, so a wrong restore can be undone.
import path from 'node:path';
import { readdir, stat } from 'node:fs/promises';
import { env } from '../config/env.js';
import { backupConfig, dumpDatabase, findUsb, loadDump, mirrorFiles } from '../services/backupService.js';
import { latestFile } from '../services/liveBackupService.js';

const [file] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const yes = process.argv.includes('--yes');
const dbFolder = path.join(backupConfig.dir, 'database');

if (!file) {
  // The instant copy holds everything up to the last entry: normally the one to restore.
  for (const base of [backupConfig.dir, await findUsb()].filter(Boolean)) {
    const latest = latestFile(base);
    const s = await stat(latest).catch(() => null);
    if (s) console.log(`Instant copy (up to the last entry, ${s.mtime.toLocaleString('en-IN')}):\n  ${latest}\n`);
  }
  const names = (await readdir(dbFolder).catch(() => [])).filter((n) => n.endsWith('.sql.gz')).sort().reverse();
  console.log(names.length ? `Copies in ${dbFolder} (newest first):\n  ${names.slice(0, 15).join('\n  ')}` : `No copies found in ${dbFolder}`);
  console.log('\nTo restore one: npm run db:restore -- <full path of the file> --yes');
  process.exit(0);
}
if (!yes) {
  console.log(`This replaces ALL data in "${env.db.database}" with ${file}.\nStop the app first, then run again with --yes`);
  process.exit(1);
}

const safety = await dumpDatabase(dbFolder, 'before-restore');
console.log(`Current data saved first: ${safety.file}`);
await loadDump(path.resolve(file), env.db.database);
console.log(`Database restored from ${file}`);
// Bill files: copy back any that are missing (the backup folder next to the database folder).
const files = await mirrorFiles(path.join(path.dirname(path.dirname(path.resolve(file))), 'uploads'), env.uploadDir);
console.log(`Bill files: ${files.copied} copied back`);
console.log('Done. Start the app again.');
