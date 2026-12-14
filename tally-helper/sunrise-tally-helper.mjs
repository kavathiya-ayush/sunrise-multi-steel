#!/usr/bin/env node
// Sunrise Tally helper: runs on the PC where TallyPrime runs.
// Every half minute it asks the Sunrise app what to send, posts that to Tally on this PC
// (http://localhost:9000) and reports Tally's answers back. Tally's port never leaves this PC:
// the helper only makes outgoing calls, so nothing on the router or firewall changes.
// All Tally knowledge (voucher layout, names) lives in the app, so this file rarely needs updating.
//
//   node sunrise-tally-helper.mjs setup <app address> <code>   connect it (Settings > Tally gives the code)
//   node sunrise-tally-helper.mjs check                        test the app and Tally once
//   node sunrise-tally-helper.mjs run                          keep running (what the start-up task does)
//   node sunrise-tally-helper.mjs install                      start it hidden whenever you log in
//   node sunrise-tally-helper.mjs uninstall                    stop starting it
// Options for setup: --tally http://localhost:9000   --ca <Sunrise CA file, for the Wi-Fi address>
//                    --cf-id <id> --cf-secret <secret>  (a Cloudflare Access service token, if Access is on)
import http from 'node:http';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = 1;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = path.join(HERE, 'config.json');
const OUTBOX = path.join(HERE, 'unreported.json'); // Tally's answers not yet delivered to the app
const LOG = path.join(HERE, 'helper.log');
const TASK = 'Sunrise Tally helper';

function log(...parts) {
  const line = `${new Date().toLocaleString('en-IN')}  ${parts.join(' ')}`;
  console.log(line);
  try {
    if (existsSync(LOG) && statSync(LOG).size > 2_000_000) renameSync(LOG, `${LOG}.old`);
    appendFileSync(LOG, `${line}\n`);
  } catch { /* logging must never stop the helper */ }
}

/** One HTTP(S) call. Resolves { status, body } (body as text); rejects on network errors. */
export function call(url, { method = 'GET', headers = {}, body, ca, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const data = body == null ? null : Buffer.from(body, 'utf8');
    const req = lib.request(u, {
      method, ca, timeout,
      headers: { ...headers, ...(data && { 'Content-Length': data.length }) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: decode(Buffer.concat(chunks)) }));
    });
    req.on('timeout', () => req.destroy(new Error(`No answer from ${u.host} in ${Math.round(timeout / 1000)} s`)));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

/** Tally sometimes answers in UTF-16. */
function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length > 3 && buf[1] === 0 && buf[3] === 0) return buf.toString('utf16le');
  return buf.toString('utf8').replace(/^﻿/, '');
}

const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };

export function loadConfig(file = CONFIG) {
  const c = readJson(file, null);
  if (!c?.app || !c?.code) throw new Error('Not set up yet. Run: node sunrise-tally-helper.mjs setup <app address> <code>');
  return { tally: 'http://localhost:9000', ...c, caPem: c.ca ? readFileSync(c.ca) : undefined };
}

function appHeaders(c, json) {
  return {
    Authorization: `Bearer ${c.code}`,
    ...(json && { 'Content-Type': 'application/json' }),
    ...(c.cf_id && { 'CF-Access-Client-Id': c.cf_id, 'CF-Access-Client-Secret': c.cf_secret }),
  };
}

const CERT_ERRORS = ['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID'];

async function app(c, method, route, payload) {
  let res;
  try {
    res = await call(`${c.app.replace(/\/+$/, '')}/api/tally/helper/${route}`, {
      method, headers: appHeaders(c, payload !== undefined), body: payload === undefined ? undefined : JSON.stringify(payload), ca: c.caPem, timeout: 30000,
    });
  } catch (e) {
    if (CERT_ERRORS.includes(e.code)) {
      throw new Error(`Sunrise app: its security certificate is not trusted (${e.code}). For an address on the office Wi-Fi, run setup again with --ca and the Sunrise CA file (server\\certs\\sunrise-ca.crt.pem on the office computer)`);
    }
    throw e;
  }
  let data = null;
  try { data = JSON.parse(res.body); } catch { /* not JSON: Cloudflare or a wrong address */ }
  if (res.status >= 400 || !data) {
    const why = data?.message || (res.status === 401 ? 'The code was refused' : res.status >= 500 ? 'The office computer may be off' : `Answer ${res.status}`);
    throw new Error(`Sunrise app: ${why}`);
  }
  return data;
}

/** Is TallyPrime running with its server on? */
export async function tallyUp(c) {
  try { await call(c.tally, { timeout: 5000 }); return { up: true }; }
  catch (e) { return { up: false, error: `Tally not reachable at ${c.tally} (${e.code || e.message}). Is TallyPrime open, with its HTTP server on?` }; }
}

/** One round at a time on this PC (the background helper and a `check` must not share the saved answers at once). */
function takeLock(file) {
  for (let i = 0; i < 2; i++) {
    try { closeSync(openSync(file, 'wx')); return; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (Date.now() - statSync(file).mtimeMs < 30 * 60000) throw new Error('The helper is busy with Tally right now. Try again in a minute');
      unlinkSync(file); // left behind by a helper that was stopped mid-way
    }
  }
  throw new Error('Could not start a round');
}

/** One round: deliver old answers, ask for work, send it to Tally, report back. */
export async function cycle(c, { outbox = OUTBOX } = {}) {
  const lock = `${outbox}.lock`;
  takeLock(lock);
  try { return await round(c, outbox); } finally { try { unlinkSync(lock); } catch { /* already gone */ } }
}

async function round(c, outbox) {
  const pending = readJson(outbox, []);
  if (pending.length) { await app(c, 'POST', 'results', { results: pending }); writeFileSync(outbox, '[]'); }

  const t = await tallyUp(c);
  const q = new URLSearchParams({ tally: t.up ? 'up' : 'down', v: String(VERSION), ...(t.error && { error: t.error }) });
  const work = await app(c, 'GET', `work?${q}`);
  const results = [];
  let sent = 0, failed = 0;
  for (const r of work.requests || []) {
    try {
      const res = await call(c.tally, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8' }, body: r.xml, timeout: 120000 });
      results.push({ id: r.id, status: res.status, body: res.body });
    } catch (e) {
      results.push({ id: r.id, error: `Tally did not answer (${e.code || e.message})` });
    }
    if (r.id.startsWith('vch:')) {
      // Keep each voucher's answer on disk at once: if this PC or the internet drops now, it is reported next time.
      writeFileSync(outbox, JSON.stringify(results.filter((x) => x.id.startsWith('vch:'))));
      const b = results.at(-1).body || '';
      if (/SVCurrentCompany/.test(b)) continue; // company closed: waits, not refused
      if (results.at(-1).error || /<LINEERROR>|<(ERRORS|EXCEPTIONS)>\s*[1-9]/.test(b)) failed++; else sent++;
    }
  }
  if (results.length) { await app(c, 'POST', 'results', { results }); writeFileSync(outbox, '[]'); }
  if (sent || failed) log(`Sent ${sent} to Tally${failed ? `, ${failed} refused (see the app: Settings, Tally)` : ''}`);
  if (work.helperVersion > VERSION) log('A newer helper is available: download it again from the app (Settings, Tally)');
  return { tally: t, sent, failed, pollSeconds: work.pollSeconds || 30 };
}

async function runForever() {
  const first = loadConfig();
  log(`Sunrise Tally helper ${VERSION} started. App: ${first.app}  Tally: ${first.tally}`);
  let lastProblem = '';
  for (;;) {
    let wait = 30;
    try {
      const c = loadConfig(); // read every round, so running setup again (a new code) takes effect at once
      const r = await cycle(c);
      wait = r.pollSeconds;
      const problem = r.tally.up ? '' : r.tally.error;
      if (problem !== lastProblem) log(problem || 'Tally is reachable again');
      lastProblem = problem;
    } catch (e) {
      if (e.message !== lastProblem) log(e.message);
      lastProblem = e.message;
      wait = 60;
    }
    await new Promise((res) => setTimeout(res, wait * 1000));
  }
}

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; }

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'setup') {
    const [, , , appUrl, code] = process.argv;
    if (!/^https?:\/\//.test(appUrl || '') || !code) {
      console.log('Use: node sunrise-tally-helper.mjs setup https://app.your-domain.com <code from Settings, Tally>');
      process.exit(1);
    }
    const c = { app: appUrl.replace(/\/+$/, ''), code, tally: arg('--tally') || 'http://localhost:9000', ...(arg('--ca') && { ca: path.resolve(arg('--ca')) }),
      ...(arg('--cf-id') && { cf_id: arg('--cf-id'), cf_secret: arg('--cf-secret') }) };
    writeFileSync(CONFIG, JSON.stringify(c, null, 2));
    console.log(`Saved ${CONFIG}`);
    process.argv[2] = 'check';
    return main();
  }
  if (cmd === 'check') {
    const c = loadConfig();
    const t = await tallyUp(c);
    console.log(t.up ? `Tally: reachable at ${c.tally}` : `Tally: ${t.error}`);
    const r = await cycle(c);
    console.log(`Sunrise app: connected (${c.app})`);
    if (r.sent || r.failed) console.log(`Sent ${r.sent}, refused ${r.failed}`);
    console.log('All good. Now run:  node sunrise-tally-helper.mjs install');
    return;
  }
  if (cmd === 'run') return runForever();
  if (cmd === 'install' || cmd === 'uninstall') {
    if (process.platform !== 'win32') { console.log('install works on Windows only. Run it with: node sunrise-tally-helper.mjs run'); process.exit(1); }
    const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const ps = (s) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', s], { encoding: 'utf8', windowsHide: true });
    const script = fileURLToPath(import.meta.url);
    // Stopping the task closes its hidden console but not the Node process in it, so stop that by its command line.
    const stopRunning = `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ProcessId -ne ${process.pid} -and $_.CommandLine -like ${q(`*${script}*`)} -and $_.CommandLine -like '* run*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
    if (cmd === 'uninstall') {
      ps(`Stop-ScheduledTask -TaskName ${q(TASK)} -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName ${q(TASK)} -Confirm:$false -ErrorAction SilentlyContinue; ${stopRunning}`);
      console.log('Removed. The helper no longer starts by itself.');
      return;
    }
    loadConfig(); // must be set up first
    ps(`Stop-ScheduledTask -TaskName ${q(TASK)} -ErrorAction SilentlyContinue; ${stopRunning}
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ${q(`--headless "${process.execPath}" "${script}" run`)} -WorkingDirectory ${q(HERE)}
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName ${q(TASK)} -Description 'Sends Sunrise app entries to TallyPrime on this PC.' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName ${q(TASK)}`);
    console.log(`Installed and started. It starts by itself when you log in. Messages: ${LOG}`);
    return;
  }
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 17).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { log(e.message); process.exit(1); });
}
