// Sunrise service worker: lets Chrome install the app, and shows a clear message instead of
// Chrome's dinosaur when the phone can't reach the office computer. It caches nothing, so
// every screen and every number always comes fresh from the computer.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const OFFLINE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sunrise · not connected</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#262b2d;color:#eceeef;text-align:center}
main{padding:24px;max-width:340px}h1{font-size:20px;color:#f39200}button{margin-top:16px;font:inherit;font-weight:600;background:#f39200;color:#1f2426;border:0;border-radius:10px;padding:12px 22px}</style></head>
<body><main><h1>Can't reach the Sunrise computer</h1><p>Check that this phone has internet or is on the plant Wi-Fi, and that the office computer is switched on.</p>
<button onclick="location.reload()">Try again</button></main></body></html>`;

self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return; // API calls and files go straight to the network
  const offline = () => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  // Through the internet address, Cloudflare answers 502-530 itself when the office computer is off or offline.
  e.respondWith(fetch(e.request).then((r) => (r.status >= 502 && r.status <= 530 ? offline() : r)).catch(offline));
});
