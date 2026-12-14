import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { AlertTriangle, CheckCircle2, CircleDashed, Download, KeyRound, RefreshCw, Save } from 'lucide-react';
import { api } from '../services/api';
import { useFeedback } from '../components/feedback';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui';
import { date, dateTime, money } from '../utils/format';

const STATUS = {
  WAITING: ['neutral', 'Waiting'], SENDING: ['accent', 'Sending'], FAILED: ['bad', 'Refused by Tally'], BLOCKED: ['warn', 'On hold'],
  SENT: ['good', 'In Tally'], CANCELLED_IN_TALLY: ['neutral', 'Cancelled in Tally'], BY_HAND: ['neutral', 'Entered by hand'],
};
const DOC = { purchase: 'Purchase bill', payment: 'Supplier payment', expense: 'Expense', labour: 'Labour payment' };
const ago = (iso) => {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : dateTime(iso);
};

function SubNav() {
  const tabs = [['/settings/tally', 'Status and settings', true], ['/settings/tally/names', 'Names'], ['/settings/tally/entries', 'Entries']];
  return (
    <nav aria-label="Tally" className="mb-5 flex gap-1 overflow-x-auto rounded-lg bg-raised p-1 sm:w-fit">
      {tabs.map(([to, label, end]) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => `shrink-0 rounded-md px-3.5 py-2 text-sm pointer-coarse:py-3 ${isActive ? 'bg-card font-[600] text-ink shadow-[0_1px_0_rgb(31_39_43/0.08)]' : 'text-ink-2 hover:text-ink'}`}>
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export function TallyPage() {
  const { pathname } = useLocation();
  return (
    <div className="rise">
      <PageHeader title="Tally" subtitle="Purchase bills, supplier payments, expenses and labour payments go into TallyPrime by themselves, through a small helper on the Tally PC" />
      <SubNav />
      {pathname.endsWith('/names') ? <NamesPart /> : pathname.endsWith('/entries') ? <EntriesPart /> : <StatusPart />}
    </div>
  );
}

// ---------- status and settings ----------

function Step({ ok, title, text }) {
  const Icon = ok === true ? CheckCircle2 : ok === false ? AlertTriangle : CircleDashed;
  return (
    <div className="flex gap-3">
      <Icon size={20} className={`mt-0.5 shrink-0 ${ok === true ? 'text-good' : ok === false ? 'text-bad' : 'text-ink-3'}`} />
      <div className="text-sm"><p className="font-medium">{title}</p><p className="mt-0.5 text-ink-2">{text}</p></div>
    </div>
  );
}

function StatusPart() {
  const { toast, confirm } = useFeedback();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [code, setCode] = useState(null);
  const load = useCallback(() => api.get('/tally').then((x) => { setD(x); setError(null); }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);

  if (!d) return error ? <EmptyState title="Could not load" text={error} /> : <Spinner />;
  const { helper, tally, counts } = d;
  const attention = counts.FAILED + counts.BLOCKED;

  const makeCode = async () => {
    if (helper.connected && !(await confirm({ title: 'Make a new code?', message: 'The helper that is connected now stops working until it is set up again with the new code.', confirmLabel: 'Make a new code', danger: true }))) return;
    try { setCode((await api.post('/tally/helper-code', {})).code); load(); } catch (e) { toast(e.message, 'bad'); }
  };
  const download = async () => {
    try {
      const blob = await api.get('/tally/helper-file', { responseType: 'blob' });
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'sunrise-tally-helper.mjs' });
      a.click(); URL.revokeObjectURL(a.href);
    } catch (e) { toast(e.message, 'bad'); }
  };
  const address = window.location.origin;

  return (
    <div className="space-y-4">
      {error && <p role="status" className="rounded-lg bg-warn-soft px-4 py-2.5 text-sm text-warn">Could not refresh: {error}. Showing what was last loaded.</p>}
      <Card title="Where things stand">
        <div className="grid gap-4 md:grid-cols-3">
          <Step ok={helper.connected ? helper.online : null} title="Helper on the Tally PC"
            text={!helper.connected ? 'Not connected yet. See below.' : helper.online ? `Working, last heard from ${ago(helper.seen_at)}` : `Not heard from since ${ago(helper.seen_at)}. Is the Tally PC on and online?`} />
          <Step ok={helper.online ? Boolean(helper.tally_up) : null} title="TallyPrime"
            text={!helper.online ? 'Unknown until the helper is working' : helper.tally_up ? 'Open, with its server on' : (helper.error || 'Not open on the Tally PC')} />
          <Step ok={helper.online && helper.tally_up ? tally.company_open : null} title="Company"
            text={!d.settings.company_name ? 'Not chosen yet' : tally.company_open ? `${d.settings.company_name} is open` : `${d.settings.company_name} is not open in Tally${tally.companies?.length ? `. Open now: ${tally.companies.join(', ')}` : ''}`} />
        </div>
        <div className="mt-5 flex flex-wrap gap-x-8 gap-y-2 border-t border-line pt-4 text-sm">
          <span><b className="num">{counts.WAITING + counts.SENDING}</b> waiting</span>
          <span><b className="num">{counts.SENT + counts.CANCELLED_IN_TALLY}</b> in Tally</span>
          <Link to="/settings/tally/entries" className={attention ? 'font-medium text-bad hover:underline' : 'text-ink-2 hover:underline'}>
            <b className="num">{attention}</b> need attention
          </Link>
          {!d.settings.enabled && <span className="text-warn">Sending is switched off. Switch it on below.</span>}
        </div>
      </Card>

      <Card title="Connect the Tally PC" actions={<Button icon={Download} onClick={download}>Download helper</Button>}>
        <ol className="list-decimal space-y-3 pl-5 text-sm text-ink-2">
          <li>On the PC where TallyPrime runs, open TallyPrime. Press <b>F1</b> (Help), then <b>Settings</b>, <b>Connectivity</b>, and set TallyPrime to act as <b>Server</b> (or Both), port <b>9000</b>. Open the company.</li>
          <li>Install Node.js on that PC once, in PowerShell: <code className="rounded bg-raised px-1.5 py-0.5 text-[13px]">winget install OpenJS.NodeJS.LTS</code></li>
          <li>Download the helper with the button above and put it in a folder such as <code className="text-[13px]">C:\Sunrise-Tally</code>.</li>
          <li>
            Make a code, then run these two lines in PowerShell in that folder:
            <div className="mt-2"><Button size="sm" icon={KeyRound} onClick={makeCode}>{helper.connected ? 'Make a new code' : 'Make a code'}</Button></div>
            {code && (
              <div className="mt-3 rounded-lg border border-accent/40 bg-accent-soft p-3 text-ink">
                <p className="text-[13px] text-accent-ink">Copy it now: the code is shown only once.</p>
                <pre className="mt-2 overflow-x-auto text-[13px] whitespace-pre-wrap break-all">{`node sunrise-tally-helper.mjs setup ${address} ${code}\nnode sunrise-tally-helper.mjs install`}</pre>
              </div>
            )}
          </li>
          <li>It then starts by itself whenever someone logs in to that PC, and works in the background.</li>
        </ol>
        <p className="mt-3 text-[13px] text-ink-3">The helper only makes outgoing calls to this app. Tally&apos;s port is never opened to the network or the internet. If the app is reached through Cloudflare Access, see TALLY.md for the extra setting.</p>
      </Card>

      <SettingsForm d={d} onSaved={setD} />
    </div>
  );
}

function SettingsForm({ d, onSaved }) {
  const { toast } = useFeedback();
  const [f, setF] = useState(d.settings);
  const [names, setNames] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.get('/tally/names').then((n) => setNames(n.tally)).catch(() => {}); }, []);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setC = (k, v) => setF((x) => ({ ...x, config: { ...x.config, [k]: v } }));
  const setU = (k, v) => setF((x) => ({ ...x, config: { ...x.config, units: { ...x.config.units, [k]: v } } }));

  const save = async (e) => {
    e.preventDefault();
    setSaving(true); setErrors({});
    try {
      const next = await api.put('/tally/settings', { ...f, start_date: f.start_date || null });
      onSaved(next); toast('Tally settings saved');
    } catch (err) { setErrors(err.fields || {}); toast(err.message, 'bad'); } finally { setSaving(false); }
  };

  const ledger = (k, label, hint) => (
    <Field label={label} hint={hint} error={errors[`config.${k}`]}><Input list="tally-ledgers" value={f.config[k] || ''} onChange={(e) => setC(k, e.target.value)} /></Field>
  );
  const list = (id, rows) => <datalist id={id}>{(rows || []).map((r) => <option key={r.name} value={r.name} />)}</datalist>;

  return (
    <form onSubmit={save}>
      {list('tally-ledgers', names?.ledgers)}{list('tally-godowns', names?.godowns)}{list('tally-vchtypes', names?.vchtypes)}{list('tally-units', names?.units)}
      <datalist id="tally-companies">{(d.tally.companies || []).map((c) => <option key={c} value={c} />)}</datalist>
      <Card title="Settings" actions={<Button type="submit" variant="primary" icon={Save} loading={saving}>Save</Button>}>
        <div className="space-y-6">
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-0.5 size-5 accent-[var(--color-accent)]" checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} />
            <span><b>Send entries to Tally</b><br /><span className="text-ink-2">Switch on once the names below match Tally. Switch off to pause; nothing is lost.</span></span>
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Company in Tally" required error={errors.company_name} hint="Exactly as Tally shows it"><Input list="tally-companies" value={f.company_name || ''} onChange={(e) => set('company_name', e.target.value)} /></Field>
            <Field label="Send entries dated from" hint="Older entries are already in Tally" error={errors.start_date}><Input type="date" value={f.start_date || ''} onChange={(e) => set('start_date', e.target.value)} /></Field>
            <Field label="Purchase bills go to Tally as">
              <Select value={f.purchase_mode} onChange={(e) => set('purchase_mode', e.target.value)}>
                <option value="items">Item invoice (stock items and quantities)</option>
                <option value="accounts">Accounting invoice (ledgers only)</option>
              </Select>
            </Field>
          </div>

          <fieldset><legend className="mb-3 font-[600]">Purchases</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              {ledger('purchase_ledger', 'Purchase ledger')}
              {ledger('cgst_ledger', 'CGST ledger', 'Add {rate} for one ledger per rate, e.g. Input CGST {rate}%')}
              {ledger('sgst_ledger', 'SGST ledger')}
              {ledger('igst_ledger', 'IGST ledger', 'For suppliers in another state')}
              {ledger('other_charges_ledger', 'Other charges ledger', 'Freight, loading')}
              <Field label="When a GST number is missing" hint="The two GST numbers decide this when both are known">
                <Select value={f.config.gst_default} onChange={(e) => setC('gst_default', e.target.value)}>
                  <option value="local">Same state (CGST + SGST)</option><option value="interstate">Other state (IGST)</option>
                </Select>
              </Field>
              {f.purchase_mode === 'items' && <Field label="Godown"><Input list="tally-godowns" value={f.config.godown || ''} onChange={(e) => setC('godown', e.target.value)} /></Field>}
            </div>
            <label className="mt-4 flex items-start gap-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-5 accent-[var(--color-accent)]" checked={f.config.bill_wise} onChange={(e) => setC('bill_wise', e.target.checked)} />
              <span>Bill-by-bill references on supplier ledgers<br /><span className="text-ink-2">Each bill is a new reference, and payments are set against the bills they pay. Keep on if suppliers in Tally maintain balances bill-by-bill.</span></span>
            </label>
          </fieldset>

          <fieldset><legend className="mb-3 font-[600]">Payments and labour</legend>
            <div className="grid gap-4 sm:grid-cols-4">
              {ledger('cash_ledger', 'Cash ledger', 'For payment modes with "cash" in the name')}
              {ledger('bank_ledger', 'Bank ledger', 'For all other modes, unless matched under Names')}
              {ledger('salary_ledger', 'Salary ledger')}
              {ledger('advance_ledger', 'Labour advance ledger', 'Can differ per labourer under Names')}
            </div>
          </fieldset>

          <fieldset><legend className="mb-3 font-[600]">Voucher types and units</legend>
            <div className="grid gap-4 sm:grid-cols-4">
              {[['purchase_vch', 'Purchase'], ['payment_vch', 'Payment'], ['journal_vch', 'Journal (salary fully cut from advance)']].map(([k, l]) => (
                <Field key={k} label={l}><Input list="tally-vchtypes" value={f.config[k] || ''} onChange={(e) => setC(k, e.target.value)} /></Field>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {Object.keys(f.config.units).map((u) => (
                <Field key={u} label={`Unit for ${u}`}><Input list="tally-units" value={f.config.units[u] || ''} onChange={(e) => setU(u, e.target.value)} /></Field>
              ))}
            </div>
          </fieldset>
        </div>
      </Card>
    </form>
  );
}

// ---------- names ----------

const KINDS = [
  ['supplier', 'Suppliers', 'Tally ledger', 'tally-ledgers'],
  ['material', 'Materials', 'Tally stock item', 'tally-items'],
  ['expense_type', 'Expense types', 'Tally ledger', 'tally-ledgers'],
  ['payment_mode', 'Payment modes', 'Cash or bank ledger', 'tally-ledgers'],
  ['account', 'Bank and cash accounts', 'Cash or bank ledger', 'tally-ledgers'],
  ['labourer', 'Labourers', 'Advance ledger', 'tally-ledgers'],
];

function NameRow({ row, listId, onSaved }) {
  const { toast } = useFeedback();
  const [value, setValue] = useState(row.mapped ? row.tally_name : '');
  const save = async () => {
    if (value.trim() === (row.mapped ? row.tally_name : '')) return;
    try { await api.put('/tally/names', { kind: row.kind, ref: row.ref, tally_name: value.trim() }); toast(`Saved for ${row.label}`); onSaved(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  return (
    <tr className="border-b border-line last:border-0">
      <td className="py-2 pr-3 pl-5 align-middle"><span className="font-medium">{row.label}</span>{row.note && <span className="block text-[12px] text-ink-3">{row.note}</span>}</td>
      <td className="py-2 pr-3">
        <Input aria-label={`Tally name for ${row.label}`} list={listId} value={value} placeholder={row.default_name || 'Choose a ledger'}
          onChange={(e) => setValue(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      </td>
      <td className="py-2 pr-5 whitespace-nowrap">
        {!row.tally_name ? <Badge tone="warn">Not chosen</Badge> : row.in_tally === null ? null : row.in_tally ? <Badge tone="good">In Tally</Badge> : <Badge tone="bad">Not in Tally</Badge>}
      </td>
    </tr>
  );
}

function NamesPart() {
  const { toast } = useFeedback();
  const [d, setD] = useState(null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const load = useCallback(() => api.get('/tally/names').then(setD).catch((e) => toast(e.message, 'bad')), [toast]);
  useEffect(() => { load(); }, [load]);
  const refresh = async () => { await api.post('/tally/refresh-names', {}); toast('Tally will be asked for its names on the helper\'s next round, within a minute'); };
  if (!d) return <Spinner />;
  const show = (r) => !onlyMissing || !r.tally_name || r.in_tally === false;

  return (
    <div className="space-y-4">
      <datalist id="tally-ledgers">{(d.tally?.ledgers || []).map((r) => <option key={r.name} value={r.name}>{r.parent}</option>)}</datalist>
      <datalist id="tally-items">{(d.tally?.items || []).map((r) => <option key={r.name} value={r.name}>{r.baseunits}</option>)}</datalist>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[70ch] text-sm text-ink-2">
          What each of our names is called in Tally. Leave a box empty to use the name shown in grey.
          {d.tally_known ? ` Tally's lists were read ${ago(d.names_at)}.` : ' Tally\'s lists have not been read yet: the helper reads them once it is connected.'}
        </p>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Only ones to fix</label>
          <Button icon={RefreshCw} onClick={refresh}>Read from Tally again</Button>
        </div>
      </div>
      {KINDS.map(([kind, title, col, listId]) => {
        const rows = d.rows.filter((r) => r.kind === kind && show(r));
        if (!rows.length) return null;
        return (
          <Card key={kind} title={title} pad={false}>
            <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
              <thead><tr className="border-b border-line text-left text-[13px] text-ink-2">
                <th className="h-10 w-[38%] pl-5 font-medium">In this app</th><th className="font-medium">{col}</th><th className="w-36 pr-5 font-medium"><span className="sr-only">Check</span></th>
              </tr></thead>
              <tbody>{rows.map((r) => <NameRow key={`${r.kind}:${r.ref}`} row={r} listId={listId} onSaved={load} />)}</tbody>
            </table></div>
          </Card>
        );
      })}
    </div>
  );
}

// ---------- entries ----------

const FILTERS = [
  ['FAILED,BLOCKED', 'Need attention'], ['WAITING,SENDING', 'Waiting'], ['SENT,CANCELLED_IN_TALLY,BY_HAND', 'Done'], ['all', 'All'],
];

function EntriesPart() {
  const { toast, confirm } = useFeedback();
  const [status, setStatus] = useState('FAILED,BLOCKED');
  const [d, setD] = useState(null);
  const [detail, setDetail] = useState(null);
  const load = useCallback(() => api.get('/tally/entries', { params: { status } }).then(setD).catch((e) => toast(e.message, 'bad')), [status, toast]);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);

  const act = async (path, r, label) => {
    if (path === 'by-hand' && !(await confirm({
      title: r.action === 'cancel' ? 'Cancelled in Tally by hand?' : 'Entered in Tally by hand?',
      message: `${r.doc_no} will not be sent to Tally. Do this only if it is already ${r.action === 'cancel' ? 'cancelled' : 'entered'} in Tally.${
        r.handed ? ' It was sent once and no answer came back, so Tally may already have it: check the Day Book for it first.' : ''}`,
      confirmLabel: 'Yes, done by hand',
    }))) return;
    try { await api.post(`/tally/entries/${path}`, { doc_type: r.doc_type, doc_id: r.doc_id, action: r.action }); toast(label); load(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  const open = async (r) => { try { setDetail({ r, steps: await api.get(`/tally/entries/${r.doc_type}/${r.doc_id}`) }); } catch (e) { toast(e.message, 'bad'); } };

  const rows = useMemo(() => d?.rows || [], [d]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {FILTERS.map(([v, l]) => (
          <button key={v} type="button" onClick={() => setStatus(v)} aria-pressed={status === v}
            className={`h-9 rounded-md border px-3.5 text-sm pointer-coarse:h-11 ${status === v ? 'border-ink bg-ink text-white' : 'border-line-strong bg-card text-ink-2 hover:text-ink'}`}>{l}</button>
        ))}
      </div>
      <Card pad={false}>
        {!d ? <Spinner /> : rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-ink-3">{status === 'FAILED,BLOCKED' ? 'Nothing needs attention.' : 'No entries here.'}</p>
        ) : (
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
            <thead><tr className="border-b border-line text-left text-[13px] text-ink-2">
              <th className="h-10 pl-5 font-medium">Date</th><th className="font-medium">Entry</th><th className="font-medium">For</th>
              <th className="pr-4 text-right font-medium">Amount</th><th className="font-medium">Tally</th><th className="pr-5 font-medium"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>{rows.map((r) => {
              const [tone, label] = STATUS[r.status] || ['neutral', r.status];
              return (
                <tr key={`${r.doc_type}:${r.doc_id}`} className="border-b border-line align-top last:border-0">
                  <td className="py-3 pl-5 whitespace-nowrap">{date(r.doc_date)}</td>
                  <td className="py-3 pr-3"><Link to={r.link} className="font-mono text-[13px] hover:underline">{r.doc_no}</Link><span className="block text-[12px] text-ink-3">{DOC[r.doc_type]}</span></td>
                  <td className="py-3 pr-3">{r.party}</td>
                  <td className="num py-3 pr-4 text-right">{money(r.amount)}</td>
                  <td className="max-w-[340px] py-3 pr-3">
                    <Badge tone={tone}>{r.action === 'cancel' && ['WAITING', 'SENDING', 'FAILED', 'BLOCKED'].includes(r.status) ? `Cancel: ${label.toLowerCase()}` : label}</Badge>
                    {r.error && <p className={`mt-1 text-[13px] ${r.status === 'FAILED' || r.status === 'BLOCKED' ? 'text-bad' : 'text-ink-3'}`}>{r.error}</p>}
                  </td>
                  <td className="py-3 pr-5 text-right whitespace-nowrap">
                    <div className="flex justify-end gap-2">
                      {r.status === 'FAILED' && <Button size="sm" onClick={() => act('retry', r, 'It will be sent on the next round')}>Retry</Button>}
                      {['FAILED', 'BLOCKED', 'WAITING'].includes(r.status) && <Button size="sm" onClick={() => act('by-hand', r, 'Marked as done by hand')}>Done by hand</Button>}
                      {r.status !== 'WAITING' && r.status !== 'BLOCKED' && <Button size="sm" variant="ghost" onClick={() => open(r)}>Details</Button>}
                    </div>
                  </td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Card>
      {d?.total > rows.length && <p className="text-[13px] text-ink-3">Showing the newest {rows.length} of {d.total}.</p>}
      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title={detail ? `${detail.r.doc_no} and Tally` : ''} wide>
        {detail?.steps.map((s) => (
          <div key={s.action} className="mb-5 last:mb-0">
            <p className="font-medium">{s.action === 'create' ? 'Sending the entry' : 'Cancelling it'}: {STATUS[s.state === 'FAILED' ? 'FAILED' : s.state]?.[1] || s.state}</p>
            <p className="text-[13px] text-ink-2">{s.attempts} {s.attempts === 1 ? "try" : "tries"}{s.sent_at ? `, done ${dateTime(s.sent_at)}` : ''}{s.tally_vch_id ? `, Tally voucher id ${s.tally_vch_id}` : ''}</p>
            {s.last_error && <p className="mt-1 text-[13px] text-bad">{s.last_error}</p>}
            {s.request_xml && <details className="mt-2"><summary className="cursor-pointer text-[13px] text-ink-2">What was sent</summary><pre className="mt-1 max-h-60 overflow-auto rounded bg-raised p-2 text-[11px] whitespace-pre-wrap break-all">{s.request_xml}</pre></details>}
            {s.response_xml && <details className="mt-1"><summary className="cursor-pointer text-[13px] text-ink-2">What Tally answered</summary><pre className="mt-1 max-h-60 overflow-auto rounded bg-raised p-2 text-[11px] whitespace-pre-wrap break-all">{s.response_xml}</pre></details>}
          </div>
        ))}
      </Modal>
    </div>
  );
}
