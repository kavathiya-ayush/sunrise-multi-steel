import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, DatabaseBackup, HardDrive, Usb, Zap } from 'lucide-react';
import { api } from '../services/api';
import { useFeedback } from '../components/feedback';
import { Badge, Button, Card, EmptyState, PageHeader, Spinner } from '../components/ui';
import { dateTime } from '../utils/format';

const RESULT = {
  OK: ['good', 'Done'], WARNING: ['warn', 'Done, see note'], FAILED: ['bad', 'Failed'], RUNNING: ['accent', 'Running…'],
};
const size = (b) => (b == null ? '—' : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function BackupsPage() {
  const { toast } = useFeedback();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get('/backups').then(setData).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  // While a backup runs, check every 2 seconds.
  useEffect(() => {
    if (!data?.running) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [data?.running, load]);

  const runNow = async () => {
    try {
      const r = await api.post('/backups/run', {});
      toast(r.started ? 'Backup started. It takes a few seconds' : 'A backup is already running');
      setTimeout(load, 700);
    } catch (e) { toast(e.message, 'bad'); }
  };

  if (error) return <EmptyState title="Could not load backups" text={error} />;
  if (!data) return <Spinner />;
  const { runs, warning, running, config, live } = data;
  const ago = (iso) => {
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    return s < 60 ? 'a few seconds ago' : s < 3600 ? `${Math.round(s / 60)} min ago` : dateTime(iso);
  };

  return (
    <div className="rise">
      <PageHeader title="Backups" subtitle="A copy of all entries and bill photos, updated after every entry, plus one dated copy every evening"
        actions={<Button variant="primary" icon={DatabaseBackup} loading={running} onClick={runNow}>{running ? 'Backing up' : 'Back up now'}</Button>} />

      {warning && !running && (
        <p className="mb-4 flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {warning}
        </p>
      )}

      <Card className="mb-4">
        <div className="flex gap-3">
          <Zap size={20} className={`mt-0.5 shrink-0 ${live?.error ? 'text-bad' : 'text-accent-ink'}`} />
          <div className="text-sm">
            <p className="font-medium">Instant copy, updated after every entry</p>
            {!live?.enabled ? (
              <p className="mt-1 text-ink-2">Runs when the app is started for daily use (the office app). Not running in this test copy.</p>
            ) : live.error ? (
              <p className="mt-1 text-bad">The last instant copy failed at {dateTime(live.error.at)}: {live.error.message}</p>
            ) : live.ok ? (
              <p className="mt-1 text-ink-2">
                {live.pending ? 'Updating now. ' : ''}Last updated {ago(live.ok.at)}, {size(live.ok.bytes)},
                {live.ok.usb ? ` on this computer and the USB drive (${live.ok.usb}).` : ` on this computer only: plug in the USB drive named ${live.usbLabel}.`}
              </p>
            ) : <p className="mt-1 text-ink-2">Making the first copy…</p>}
            <p className="mt-1 text-[13px] text-ink-3">Each new copy replaces the last one, and only after it is complete, so a power cut never leaves you without a copy. <code>{live?.file}</code></p>
          </div>
        </div>
      </Card>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <div className="flex gap-3">
            <HardDrive size={20} className="mt-0.5 shrink-0 text-ink-3" />
            <div className="text-sm">
              <p className="font-medium">Evening copies on this computer</p>
              <p className="mt-1 text-ink-2"><code className="text-[13px]">{config.dir}</code>. One dated copy a day, kept for {config.keepDays} days, so you can go back to before a wrong entry or deletion.</p>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex gap-3">
            <Usb size={20} className="mt-0.5 shrink-0 text-ink-3" />
            <div className="text-sm">
              <p className="font-medium">On the USB drive named <span className="font-mono">{config.usbLabel}</span></p>
              <p className="mt-1 text-ink-2">Keep it plugged in. If this computer&apos;s disk fails, this copy is the one that saves your data. To use a new drive, rename it to <span className="font-mono">{config.usbLabel}</span> in File Explorer.</p>
            </div>
          </div>
        </Card>
      </div>

      <Card title="Recent backups" pad={false}>
        {runs.length === 0 ? <p className="px-5 py-6 text-sm text-ink-3">No backup yet. Press Back up now.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-line text-left text-[12px] text-ink-3">
                <th className="px-5 py-2.5 font-medium">When</th><th className="px-3 font-medium">Result</th>
                <th className="px-3 text-right font-medium">Size</th><th className="px-3 font-medium">USB</th><th className="px-5 font-medium">Details</th>
              </tr></thead>
              <tbody>{runs.map((r) => {
                const [tone, label] = RESULT[r.status];
                return (
                  <tr key={r.id} className="border-b border-line last:border-0 align-top">
                    <td className="px-5 py-3 whitespace-nowrap">{dateTime(r.started_at)}</td>
                    <td className="px-3 py-3"><Badge tone={tone}>{label}</Badge></td>
                    <td className="num px-3 py-3 text-right whitespace-nowrap">{size(r.db_bytes)}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{r.status === 'RUNNING' ? '' : r.usb_path ? `Yes (${r.usb_path.slice(0, 2)})` : 'No'}</td>
                    <td className="px-5 py-3 text-ink-2">{r.message}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-[13px] text-ink-3">To bring data back from a copy, see &quot;Backups&quot; in the README. Restoring replaces today&apos;s data, so it is done from the computer, not from this page.</p>
    </div>
  );
}
