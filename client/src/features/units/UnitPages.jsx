import { useEffect, useState } from 'react';
import { Navigate } from 'react-router';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { api, tokenStore } from '../../services/api';
import { Button, Card, EmptyState, PageHeader, Spinner } from '../../components/ui';
import { count, dateTime, money, qty } from '../../utils/format';

/** One figure from a unit summary, formatted by its unit. Both apps send the same shape. */
function value(f) {
  if (f.value == null || f.value === '') return '—';
  if (f.unit === '₹') return money(f.value);
  if (f.unit === '%') return `${Number(f.value).toFixed(2)} %`;
  if (f.unit === 'MT') return `${qty(f.value)} MT`;
  return f.unit ? `${count(f.value)} ${f.unit}` : count(f.value);
}

function UnitCard({ title, summary, seen, error, here }) {
  return (
    <Card title={title} actions={here ? <span className="text-[13px] text-ink-3">This app</span> : seen && <span className="text-[13px] text-ink-3">As of {dateTime(seen)}</span>}>
      {error && (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{error}.{summary ? ' The figures below are from the last time it answered.' : ''}</span>
        </p>
      )}
      {!summary ? <p className="py-6 text-center text-sm text-ink-3">No figures yet</p> : (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
          {summary.figures.map((f) => (
            <div key={f.key} className="min-w-0">
              <dt className="text-[13px] text-ink-2">{f.label}</dt>
              <dd className="display num mt-0.5 text-[22px] leading-tight break-words">{value(f)}</dd>
              {f.note && <dd className="text-[12px] text-ink-3">{f.note}</dd>}
            </div>
          ))}
        </dl>
      )}
      {summary?.backup && (
        <p className="mt-5 border-t border-line pt-3 text-[13px] text-ink-3">
          Last backup {{ OK: 'done', WARNING: 'done with a warning' }[summary.backup.status] || 'failed'}, {dateTime(summary.backup.at)}
        </p>
      )}
    </Card>
  );
}

/** The owner's view of both plants side by side. Each unit keeps working on its own if the link is down. */
export function UnitsPage() {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => { setBusy(true); api.get('/link/both').then(setD).catch((e) => setD({ error: e.message })).finally(() => setBusy(false)); };
  useEffect(load, []);
  if (!d) return <Spinner label="Asking the other unit" />;
  if (d.error) return <EmptyState title="Could not load both units" text={d.error} />;
  return (
    <div className="rise">
      <PageHeader title="Both units" subtitle="Today's main figures from each plant. Each app keeps its own data; this page only reads them"
        actions={<Button icon={RefreshCw} loading={busy} onClick={load}>Ask again</Button>} />
      <div className="grid gap-4 xl:grid-cols-2">
        {d.other && <UnitCard title={`${d.other.name}, ${d.other.label.toLowerCase()}`} summary={d.other.summary} seen={d.other.seen_at} error={d.other.error} />}
        <UnitCard here title={`${d.here.unit}, ${d.here.label.toLowerCase()}`} summary={d.here} />
      </div>
    </div>
  );
}

/**
 * Landing page for the owner coming from the other unit's app: /switch#pass=...
 * The pass is in the # part, so it never reaches a server log; it works once, for 60 seconds.
 */
export function SwitchPage() {
  const [state, setState] = useState({ error: null, done: false });
  useEffect(() => {
    const pass = new URLSearchParams(window.location.hash.slice(1)).get('pass');
    window.history.replaceState(null, '', '/switch');
    if (!pass) { setState({ error: 'This link has no pass in it. Log in with your username and password.' }); return; }
    api.post('/auth/link-login', { pass })
      .then(({ token }) => { tokenStore.set(token); window.location.replace('/'); setState({ done: true }); })
      .catch((e) => setState({ error: e.message }));
  }, []);
  if (state.error) {
    return (
      <div className="grid min-h-screen place-items-center bg-page p-6">
        <Card className="max-w-md">
          <EmptyState icon={AlertTriangle} title="Could not open this unit" text={state.error}
            action={<Button variant="primary" to="/login">Log in</Button>} />
        </Card>
      </div>
    );
  }
  return state.done ? <Navigate to="/" replace /> : <div className="grid min-h-screen place-items-center"><Spinner label="Opening" /></div>;
}
