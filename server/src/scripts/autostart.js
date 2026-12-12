// Makes MySQL and the Sunrise app start by themselves, hidden, when you log in to this computer.
//   npm run app:autostart              set it up (run once, after: npm --prefix client run build)
//   npm run app:autostart -- --restart after an update, to load the new version
//   npm run app:autostart -- --remove  undo it
// Two tasks appear in Windows Task Scheduler: "Sunrise Multi Steel MySQL" and "Sunrise Multi Steel app".
// If MySQL is already a Windows service (or XAMPP starts it), the MySQL task finds it running and stops.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mysqlTool } from '../services/backupService.js';

const APP = 'Sunrise Multi Steel app';
const DB = 'Sunrise Multi Steel MySQL';
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true });
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

if (process.platform !== 'win32') { console.log('This sets up Windows Task Scheduler only.'); process.exit(1); }

// After an update (git pull + client build): stop the running app and start it again.
if (process.argv.includes('--restart')) {
  const port = Number(process.env.HTTPS_PORT || 5443);
  ps(`Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Stop-ScheduledTask -TaskName ${q(APP)} -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
Start-ScheduledTask -TaskName ${q(APP)}`);
  console.log('The app was restarted. Give it a few seconds.');
  process.exit(0);
}

if (process.argv.includes('--remove')) {
  for (const n of [APP, DB]) ps(`Unregister-ScheduledTask -TaskName ${q(n)} -Confirm:$false -ErrorAction SilentlyContinue`);
  console.log('Removed. The app and MySQL no longer start by themselves.');
  process.exit(0);
}

const serverDir = fileURLToPath(new URL('../../', import.meta.url));
const root = path.dirname(path.resolve(serverDir));
if (!existsSync(path.join(root, 'client', 'dist', 'index.html'))) {
  console.error('Build the screens first: npm --prefix client run build');
  process.exit(1);
}

const register = (name, description, exe, args, cwd) => ps(`
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ${q(`--headless "${exe}" ${args}`)} -WorkingDirectory ${q(cwd)}
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName ${q(name)} -Description ${q(description)} -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
`);

// MySQL from XAMPP (mysqld.exe next to mysqldump.exe, with XAMPP's my.ini).
const mysqld = mysqlTool('mysqld');
const ini = path.join(path.dirname(mysqld), 'my.ini');
if (path.isAbsolute(mysqld) && existsSync(ini)) {
  register(DB, 'Starts XAMPP MySQL for Sunrise Multi Steel.', mysqld, `--defaults-file="${ini}" --standalone`, path.dirname(path.dirname(mysqld)));
  console.log(`"${DB}": starts ${mysqld} at log-on`);
} else {
  console.log('MySQL: XAMPP not found, so it was not added. Make sure MySQL starts as a Windows service.');
}

const log = path.join(serverDir, 'logs', 'app.log');
register(APP, 'Runs the Sunrise Multi Steel app (https for PCs and phones).', process.execPath, `"${path.join(serverDir, 'src', 'index.js')}" --app "--log=${log}"`, serverDir);
console.log(`"${APP}": starts the app at log-on. Messages go to ${log}`);
console.log('\nStart both now without logging off:  npm run app:autostart -- --start');

if (process.argv.includes('--start')) {
  for (const n of [DB, APP]) ps(`Start-ScheduledTask -TaskName ${q(n)} -ErrorAction SilentlyContinue`);
  console.log('Started.');
}
