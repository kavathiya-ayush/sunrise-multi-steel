// npm run dev  -> API only on PORT (the Vite dev server shows the screens).
// npm start    -> the finished app for daily use:
//                   https://<this computer>:HTTPS_PORT   the app and API, for PCs and phones
//                   http://<this computer>:HTTP_PORT     phone setup page; anything else goes to https
import http from 'node:http';
import https from 'node:https';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { app } from './app.js';
import { env } from './config/env.js';
import { pool } from './config/db.js';

const appMode = process.argv.includes('--app');

// Started hidden at switch-on (npm run app:autostart): keep what it says in a log file.
const logArg = process.argv.find((a) => a.startsWith('--log='));
if (logArg) {
  const { mkdirSync, createWriteStream } = await import('node:fs');
  const path = await import('node:path');
  const file = logArg.slice(6);
  mkdirSync(path.dirname(file), { recursive: true });
  const out = createWriteStream(file, { flags: 'a' });
  for (const level of ['log', 'error']) {
    const original = console[level];
    console[level] = (...args) => { out.write(`${new Date().toISOString()} ${args.join(' ')}\n`); original(...args); };
  }
}

// MySQL may still be starting when the computer has just been switched on: wait up to 5 minutes.
for (let i = 1; ; i++) {
  try { await pool.query('SELECT 1'); break; } catch (err) {
    if (!appMode || i >= 30) {
      console.error(`Cannot reach MySQL at ${env.db.host}:${env.db.port} (${err.code}). Is it running and is .env correct?`);
      process.exit(1);
    }
    if (i === 1) console.log('Waiting for MySQL to start…');
    await new Promise((r) => setTimeout(r, 10000));
  }
}

if (!appMode) {
  app.listen(env.port, () => console.log(`API ready on http://localhost:${env.port}/api`));
} else {
  const dist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (!existsSync(`${dist}/index.html`)) {
    console.error('The app screens are not built yet. Run: npm --prefix client run build');
    process.exit(1);
  }
  // Screens: files with a hash in the name never change, so phones may keep them; index.html is always fresh.
  app.use('/assets', express.static(`${dist}/assets`, { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(dist, { index: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  app.use((req, res, next) => (req.method === 'GET' && !req.path.startsWith('/api')
    ? res.set('Cache-Control', 'no-cache').sendFile(`${dist}/index.html`) : next()));

  const { ensureCertificates } = await import('./services/certService.js');
  const { phoneSetupApp } = await import('./phoneSetup.js');
  const tls = await ensureCertificates();
  if (tls.renewed) console.log('Made a new security certificate for this computer\'s addresses');

  const server = https.createServer({ key: tls.key, cert: tls.cert }, app);
  server.listen(env.httpsPort, () => {
    console.log(`Sunrise app ready:`);
    console.log(`  on this computer:  https://localhost:${env.httpsPort}`);
    for (const ip of tls.ips) console.log(`  on phones (Wi-Fi): https://${ip}:${env.httpsPort}   set up a phone: http://${ip}:${env.httpPort}/phone`);
  });
  http.createServer(phoneSetupApp(env.httpsPort)).listen(env.httpPort);

  // A fresh backup copy a few seconds after every entry (see services/liveBackupService.js).
  const { enableLiveBackup } = await import('./services/liveBackupService.js');
  enableLiveBackup();

  // Wi-Fi address changed (e.g. the laptop moved from the office to the plant)? Reissue the
  // certificate and switch to it without stopping. Phones keep working: they trust the Sunrise CA.
  setInterval(async () => {
    const next = await ensureCertificates().catch(() => null);
    if (next?.renewed) {
      server.setSecureContext({ key: next.key, cert: next.cert });
      console.log(`New network address: ${next.ips.join(', ')}. Certificate updated`);
    }
  }, 60000).unref();
}
