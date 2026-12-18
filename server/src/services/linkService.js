// The link between the two Sunrise units (Unit 1 melt shop, Unit 2 rolling mill).
// The same file is in both apps. Each app keeps its own database and works alone; the link only
// lets the owner (an Admin) switch units without a second password, and see both units' numbers.
//
//   .env (both apps):  LINK_SECRET  the same long random text in both .env files, nowhere else
//                      LINK_URL     the other unit's address (its Cloudflare address, or https://<its Wi-Fi address>:<port>)
//                      LINK_NAME / LINK_LABEL   what the other unit is called, e.g. "Unit 1" / "Melt shop"
//                      LINK_CA      the other unit's Sunrise CA file, only when LINK_URL is a Wi-Fi address
//                      LINK_CF_ID / LINK_CF_SECRET   a Cloudflare Access service token, if Access protects the other unit
//
//   Switch:   POST /api/link/pass here  ->  a pass valid for 60 seconds, usable once, signed with LINK_SECRET
//             the browser opens <other unit>/switch#pass=...  ->  POST /api/auth/link-login there
//             -> logged in there as the ACTIVE ADMIN with the same username. Nobody else can use a pass.
//   Summary:  GET /api/link/summary answers only a request signed with LINK_SECRET, with totals only
//             (no names, no bill photos). The last answer is kept, so "last seen 10:42" shows when
//             the other unit can't be reached.
import https from 'node:https';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../config/db.js';
import { HttpError } from '../utils/http.js';
import { can } from '../config/permissions.js';
import { profile } from './userService.js';
import { unitSummary } from './unitSummary.js';

const PASS = 'sunrise-link-pass', SUMMARY = 'sunrise-link-summary';
const link = () => env.link;
export const linked = () => Boolean(link().secret && link().url);

/** What the screens need: which unit this is, and the other unit if this user may switch to it. */
export function unitInfo(user) {
  return {
    unit: env.unit,
    other: linked() && can(user.role, 'units.switch') ? { name: link().name, label: link().label } : null,
  };
}

// ---------- Switch ----------
export function makePass(user) {
  if (!linked()) throw new HttpError(400, 'The link to the other unit is not set up. See SERVER-SETUP.md, "Link the two units"');
  const pass = jwt.sign({ sub: user.username }, link().secret, { audience: PASS, issuer: env.unit.name, expiresIn: 60, jwtid: randomUUID() });
  return { url: `${link().url}/switch#pass=${encodeURIComponent(pass)}` };
}

export async function loginWithPass(pass) {
  if (!link().secret) throw new HttpError(400, 'The link to the other unit is not set up here');
  let p;
  try {
    p = jwt.verify(pass, link().secret, { audience: PASS });
  } catch {
    throw new HttpError(401, 'This switch link has expired. Go back and press the unit button again');
  }
  if (p.iss === env.unit.name) throw new HttpError(400, 'This switch link is for the other unit');
  // Used once: a copied link can't be opened a second time.
  await query('DELETE FROM link_passes WHERE used_at < NOW() - INTERVAL 1 DAY');
  try {
    await query('INSERT INTO link_passes (jti) VALUES (?)', [p.jti]);
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(401, 'This switch link was already used. Press the unit button again');
    throw e;
  }
  const [u] = await query('SELECT * FROM users WHERE username = ?', [p.sub]);
  if (!u?.is_active || !can(u.role, 'units.switch')) {
    throw new HttpError(403, `There is no active admin login "${p.sub}" in ${env.unit.name}. Log in with your ${env.unit.name} password`);
  }
  const token = jwt.sign({ sub: u.id, role: u.role }, env.jwtSecret, { expiresIn: env.jwtExpires });
  await query("INSERT INTO audit_logs (user_id, action, entity, entity_id, details) VALUES (?, 'LOGIN', 'user', ?, ?)",
    [u.id, u.id, JSON.stringify({ from: p.iss })]);
  return { token, user: { ...profile(u), ...unitInfo(u) } };
}

// ---------- Summary ----------
/** Express middleware for GET /api/link/summary: only the other unit, signed with LINK_SECRET. */
export function summaryAuth(req, _res, next) {
  const token = req.headers['x-sunrise-link'];
  if (!link().secret || !token) throw new HttpError(401, 'Not linked');
  try {
    jwt.verify(token, link().secret, { audience: SUMMARY });
  } catch {
    throw new HttpError(401, 'Not linked');
  }
  next();
}

export const ownSummary = () => unitSummary();

function fetchOther(path) {
  const l = link();
  const url = new URL(path, `${l.url}/`);
  const headers = { 'X-Sunrise-Link': jwt.sign({}, l.secret, { audience: SUMMARY, issuer: env.unit.name, expiresIn: 60 }), Accept: 'application/json' };
  if (l.cfId && l.cfSecret) Object.assign(headers, { 'CF-Access-Client-Id': l.cfId, 'CF-Access-Client-Secret': l.cfSecret });
  const lib = url.protocol === 'https:' ? https : http;
  let ca;
  if (l.ca) try { ca = readFileSync(l.ca); } catch { /* reported below as a certificate error */ }
  return new Promise((resolve, reject) => {
    const req = lib.request(url, { headers, timeout: 8000, ...(ca && { ca }) }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(new Error('answer too long')); });
      res.on('end', () => {
        if (res.statusCode === 401) return reject(new Error('it refused the link. LINK_SECRET must be the same in both .env files'));
        if (res.statusCode !== 200) return reject(new Error(`it answered ${res.statusCode}. Is ${l.url} the right address?`));
        try { resolve(JSON.parse(body)); } catch { reject(new Error('its answer was not understood. Cloudflare Access may need LINK_CF_ID and LINK_CF_SECRET')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('no answer within 8 seconds')));
    req.on('error', (e) => reject(new Error(/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(e.code || e.message)
      ? 'its certificate is not trusted. Set LINK_CA to the other unit\'s Sunrise CA file' : e.message)));
    req.end();
  });
}

/** Both units' numbers for the owner's dashboard. The other unit's last answer is used when it can't be reached. */
export async function bothUnits() {
  const here = await ownSummary();
  if (!linked()) return { here, other: null };
  let error = null;
  try {
    const s = await fetchOther('api/link/summary');
    await query('UPDATE link_status SET summary = ?, seen_at = NOW(), tried_at = NOW(), error = NULL WHERE id = 1', [JSON.stringify(s)]);
  } catch (e) {
    error = `Can't reach ${link().name}: ${e.message}`;
    await query('UPDATE link_status SET tried_at = NOW(), error = ? WHERE id = 1', [error.slice(0, 300)]);
  }
  const [st] = await query('SELECT summary, seen_at FROM link_status WHERE id = 1');
  return {
    here,
    other: { name: link().name, label: link().label, summary: st?.summary ? JSON.parse(st.summary) : null, seen_at: st?.seen_at || null, error },
  };
}
