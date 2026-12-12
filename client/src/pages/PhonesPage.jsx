import { useEffect, useState } from 'react';
import { AlertTriangle, Globe, Smartphone, Wifi } from 'lucide-react';
import QRCode from 'qrcode';
import { api } from '../services/api';
import { Card, EmptyState, PageHeader, Spinner } from '../components/ui';

function Qr({ text }) {
  const [src, setSrc] = useState(null);
  useEffect(() => { QRCode.toDataURL(text, { width: 240, margin: 1, color: { dark: '#262b2d' } }).then(setSrc); }, [text]);
  return src ? <img src={src} alt={`QR code for ${text}`} width={240} height={240} className="rounded-lg border border-line" /> : <div className="h-60 w-60" />;
}

const FIREWALL = 'New-NetFirewallRule -DisplayName "Sunrise Multi Steel app" -Direction Inbound -Protocol TCP -LocalPort 5443,5080 -Action Allow -Profile Private';

export function PhonesPage() {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api.get('/phone-setup').then(setD).catch((e) => setError(e.message)); }, []);
  if (error) return <EmptyState title="Could not load" text={error} />;
  if (!d) return <Spinner />;

  const [ip, ...others] = d.ips;
  const setupUrl = (a) => `http://${a}:${d.httpPort}/phone`;
  const appUrl = (a) => `https://${a}:${d.httpsPort}`;

  return (
    <div className="rise">
      <PageHeader title="Use the app on a phone" subtitle="Workers can enter goods received, stock out and expenses, and photograph bills, from their own phone" />

      {!d.secure && (
        <p className="mb-4 flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          Phones can connect only while the app runs in office mode (it starts by itself when this computer is switched on, or with npm start). You are on the development version now.
        </p>
      )}

      {d.publicUrl && (
        <Card className="mb-4">
          <div className="grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center">
            <Qr text={d.publicUrl} />
            <div className="text-sm">
              <p className="flex items-center gap-2 font-medium"><Globe size={18} className="text-ink-3" /> From anywhere, with mobile data or any Wi-Fi</p>
              <p className="display mt-2 text-[22px] break-all">{d.publicUrl}</p>
              <ol className="mt-3 list-decimal space-y-1 pl-5 text-ink-2">
                <li>Scan the code, or type the address in Chrome.</li>
                <li>Log in with the username and password the admin gave.</li>
                <li>In Chrome&apos;s menu, choose <b>Add to Home screen</b> to open it like an app.</li>
              </ol>
              <p className="mt-2 text-[13px] text-ink-3">No other setup is needed. This computer must stay switched on and online.</p>
            </div>
          </div>
        </Card>
      )}

      {!ip ? (
        <Card><p className="flex items-center gap-2 text-sm"><Wifi size={18} className="text-ink-3" /> This computer is not connected to a Wi-Fi or network cable. Connect it to the plant network first.</p></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[auto_1fr]">
          <Card>
            <div className="flex flex-col items-center gap-3">
              <Qr text={setupUrl(ip)} />
              <p className="text-center text-[13px] text-ink-2">Scan with the phone camera<br />or type in Chrome: <span className="font-mono text-ink">{setupUrl(ip)}</span></p>
            </div>
          </Card>
          <Card title="Set up a phone (once per phone, about 2 minutes)">
            <ol className="list-decimal space-y-3 pl-5 text-sm">
              <li>Connect the phone to the <b>same Wi-Fi</b> as this computer.</li>
              <li>Scan the QR code with the phone camera. It opens the setup page.</li>
              <li>On the phone: <b>Download certificate</b>, then install it as a <b>CA certificate</b> (the page shows how). This is what makes the connection secure, so the camera works.</li>
              <li>Tap <b>Open Sunrise app</b>, log in, then Chrome <b>⋮ → Add to Home screen</b>.</li>
            </ol>
            <div className="mt-4 rounded-lg bg-raised px-4 py-3 text-[13px] text-ink-2">
              <p className="flex items-center gap-2"><Smartphone size={15} /> App address on phones: <span className="font-mono text-ink">{appUrl(ip)}</span></p>
              {others.length > 0 && <p className="mt-1">This computer has other addresses too: {others.map((a) => <span key={a} className="mr-2 font-mono">{appUrl(a)}</span>)}. Use the one on the plant Wi-Fi.</p>}
              {d.fingerprint && <p className="mt-1">Certificate check: starts with <span className="font-mono">{d.fingerprint.split(':').slice(0, 6).join(':')}</span></p>}
            </div>
          </Card>
        </div>
      )}

      <Card title="Phone can't open the page?" className="mt-4">
        <ul className="list-disc space-y-2 pl-5 text-sm text-ink-2">
          <li>Check the phone is on the same Wi-Fi, not mobile data.</li>
          <li>On this computer, Windows must treat the Wi-Fi as <b>Private</b>: Settings → Network &amp; internet → Wi-Fi → (the network) → Private network.</li>
          <li>Windows Firewall must allow the app. Once, on this computer, open PowerShell as administrator and run:
            <code className="mt-1 block rounded bg-raised px-3 py-2 font-mono text-[12px] break-all text-ink">{FIREWALL}</code></li>
          <li>&quot;Your connection is not private&quot; on the phone: the certificate is not installed as a <b>CA certificate</b> yet.</li>
          <li>The address changed? Routers can give the computer a new address. Ask whoever manages the router to give this computer a fixed address (&quot;DHCP reservation&quot;). Phones then never need a new link.</li>
        </ul>
      </Card>
    </div>
  );
}
