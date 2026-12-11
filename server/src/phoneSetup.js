// The plain-http side (HTTP_PORT). It has exactly two jobs:
//   /phone           a page that walks a phone through trusting the Sunrise certificate
//   /sunrise-ca.crt  the certificate to install (public; it contains no secret)
// Every other address is sent to the secure app on HTTPS_PORT.
import express from 'express';
import { caDer, caFingerprint } from './services/certService.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function phoneSetupApp(httpsPort) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
    next();
  });
  const host = (req) => (req.hostname || 'localhost').replace(/[^\w.-]/g, '');
  const secure = (req) => `https://${host(req)}:${httpsPort}`;

  app.get('/sunrise-ca.crt', async (_req, res) => {
    res.set({ 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="sunrise-ca.crt"' });
    res.send(await caDer());
  });

  app.get('/phone', async (req, res) => {
    const url = secure(req);
    const fp = (await caFingerprint()).split(':').slice(0, 6).join(':');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'");
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Set up this phone · Sunrise Multi Steel</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f3f4f5;color:#262b2d}
header{background:#262b2d;color:#fff;padding:16px 20px;font-weight:600}
main{padding:16px 20px 40px;max-width:560px;margin:auto}
ol{padding-left:22px}li{margin:0 0 18px}
.btn{display:block;text-align:center;background:#f39200;color:#1f2426;font-weight:600;padding:14px;border-radius:10px;text-decoration:none;margin:10px 0}
.box{background:#fff;border:1px solid #e3e5e6;border-radius:10px;padding:14px 16px;margin:14px 0}
code{background:#eceeef;padding:2px 6px;border-radius:4px;word-break:break-all}
small{color:#6b7275}
</style></head><body><header>Sunrise Multi Steel · set up this phone</header><main>
<p>Do this <b>once</b> on each phone. It lets the phone open the plant app securely, so the camera can take bill photos.</p>
<ol>
<li><b>Download the Sunrise certificate.</b>
<a class="btn" href="/sunrise-ca.crt">Download certificate</a>
<small>If Chrome asks, choose <b>Download</b> or <b>Keep</b>.</small></li>
<li><b>Install it.</b> Open <b>Settings</b> and search for <b>CA certificate</b>. Tap it, then <b>Install anyway</b>, and pick <code>sunrise-ca.crt</code> from Downloads.
<div class="box"><small>If search finds nothing: Settings → Security (or Security &amp; privacy) → More security settings → Encryption &amp; credentials → Install a certificate → CA certificate.<br>
The phone may ask you to set a screen lock (PIN or pattern) first. That is normal.<br>
Certificate check: it starts with <code>${esc(fp)}</code></small></div></li>
<li><b>Open the app.</b>
<a class="btn" href="${esc(url)}">Open Sunrise app</a>
<small>Address: <code>${esc(url)}</code></small></li>
<li><b>Put it on the home screen.</b> In Chrome tap <b>⋮</b> (top right) → <b>Add to Home screen</b> (or <b>Install app</b>). From now on, open the Sunrise icon.</li>
</ol>
<div class="box"><small>Chrome says “Your connection is not private”? Step 2 is not finished. Install the certificate as a <b>CA certificate</b> (not “VPN &amp; app user” or “Wi-Fi”).</small></div>
</main></body></html>`);
  });

  app.use((req, res) => res.redirect(302, `${secure(req)}${req.originalUrl}`));
  return app;
}
