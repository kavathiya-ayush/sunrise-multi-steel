// Adds the evening backup to Windows Task Scheduler for the logged-in user.
//   npm run backup:schedule              every day at 19:00
//   npm run backup:schedule -- 20:30     another time
//   npm run backup:schedule -- --remove  stop the scheduled backup
// If the computer is off at that time, Windows runs the backup as soon as it is next switched on.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const NAME = 'Sunrise Multi Steel backup';
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true });
const q = (s) => `'${String(s).replace(/'/g, "''")}'`; // PowerShell single-quoted string

if (process.platform !== 'win32') { console.log('This sets up Windows Task Scheduler. On other systems add "npm run backup -- --wait" to cron.'); process.exit(1); }

if (process.argv.includes('--remove')) {
  ps(`Unregister-ScheduledTask -TaskName ${q(NAME)} -Confirm:$false -ErrorAction SilentlyContinue`);
  console.log(`Removed "${NAME}". Backups now run only when you press Back up now.`);
  process.exit(0);
}

const time = process.argv.slice(2).find((a) => /^\d{1,2}:\d{2}$/.test(a)) || '19:00';
const script = fileURLToPath(new URL('./backup.js', import.meta.url));
const serverDir = path.dirname(path.dirname(path.dirname(script)));
// conhost --headless runs node without a black window popping up every evening.
const args = `--headless "${process.execPath}" "${script}" --wait`;
ps(`
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ${q(args)} -WorkingDirectory ${q(serverDir)}
$trigger = New-ScheduledTaskTrigger -Daily -At ${q(time)}
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName ${q(NAME)} -Description 'Backs up the Sunrise Multi Steel database and bill files (npm run backup).' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
`);
console.log(`Scheduled "${NAME}" every day at ${time}. If the computer is off then, it runs when it is next switched on.`);
console.log('See the results in the app: Settings > Backups.');
