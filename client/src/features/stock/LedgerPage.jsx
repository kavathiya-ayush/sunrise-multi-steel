import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { BookOpenText } from 'lucide-react';
import { ExportMenu } from '../../components/ExportMenu';
import { api } from '../../services/api';
import { useOptions, useSettings, materialOptions } from '../../hooks/useSettings';
import { useFeedback } from '../../components/feedback';
import { SearchSelect } from '../../components/SearchSelect';
import { Badge, Card, DocNo, EmptyState, Field, Input, PageHeader, Spinner, Stat, cx } from '../../components/ui';
import { exportExcel, exportPdf } from '../../utils/export';
import { money, qty, date, TXN_LABEL } from '../../utils/format';

const COLUMNS = [
  { key: 'txn_date', label: 'Date', type: 'date' }, { key: 'txn_no', label: 'Txn no' }, { key: 'txn_type_label', label: 'Type' },
  { key: 'reference_no', label: 'Reference' }, { key: 'qty_in', label: 'Inward', type: 'qty' }, { key: 'qty_out', label: 'Outward', type: 'qty' },
  { key: 'running_qty', label: 'Balance', type: 'qty' }, { key: 'entry_rate', label: 'Rate', type: 'money' },
  { key: 'value', label: 'Value', type: 'money' }, { key: 'created_by_name', label: 'Created by' },
];

export function LedgerPage() {
  const [params, setParams] = useSearchParams();
  const { materials } = useOptions();
  const settings = useSettings();
  const { toast } = useFeedback();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const materialId = params.get('material') || '';

  useEffect(() => {
    if (!materialId) { setData(null); return; }
    setLoading(true);
    api.get(`/stock/ledger/${materialId}`, { params: { from: from || undefined, to: to || undefined } })
      .then(setData).catch((e) => toast(e.message, 'bad')).finally(() => setLoading(false));
  }, [materialId, from, to, toast]);

  const m = data?.material;
  const rows = (data?.rows || []).map((r) => ({ ...r, txn_type_label: TXN_LABEL[r.txn_type], value: Number(r.value_in) ? r.value_in : Number(r.value_out) ? r.value_out : null }));
  const period = `${from ? date(from) : 'Start'} to ${to ? date(to) : 'today'}`;
  const doExport = (fn) => fn({ title: `Stock ledger: ${m.name} (${m.base_unit})`, subtitle: `${m.category} · ${period}`, columns: COLUMNS, rows, company: settings?.company_name });

  return (
    <>
      <PageHeader title="Stock ledger" subtitle="Every movement of one material with its running balance"
        actions={m && <ExportMenu onExcel={() => doExport(exportExcel)} onPdf={() => doExport(exportPdf)} />} />
      <div className="mb-4 flex flex-wrap items-end gap-3 no-print">
        <Field label="Material" className="w-72">
          <SearchSelect options={materialOptions(materials, { activeOnly: false })} value={materialId} onChange={(v) => setParams(v ? { material: v } : {})} placeholder="Choose a material" />
        </Field>
        <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
        <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
      </div>

      {!materialId && <Card><EmptyState icon={BookOpenText} title="Choose a material" text="Its full history appears here, from opening stock to the latest entry" /></Card>}
      {loading && <Spinner />}
      {m && !loading && (<>
        <div className="mb-1 hidden print:block"><p className="text-lg font-medium">{settings?.company_name}</p><p>Stock ledger: {m.name} · {m.category} · {period}</p></div>
        <p className="mb-3 text-sm text-ink-2 no-print"><DocNo>{m.code}</DocNo> · {m.name} · Category: <span className="font-medium text-ink">{m.category}</span></p>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Brought forward" value={qty(data.opening.qty, m.base_unit)} note={money(data.opening.value)} />
          <Stat label="Inward in period" value={qty(data.totals.qty_in, m.base_unit)} note={money(data.totals.value_in)} />
          <Stat label="Outward in period" value={qty(data.totals.qty_out, m.base_unit)} note={money(data.totals.value_out)} />
          <Stat label="Current stock" value={qty(m.current_stock, m.base_unit)} note={`${money(m.stock_value)} at ${money(m.avg_cost)} per ${m.base_unit}`} />
        </div>
        <div className="overflow-x-auto rounded-xl border border-line bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-raised/60 text-left text-[13px] text-ink-2">
                {COLUMNS.map((c) => <th key={c.key} className={cx('h-10 px-4 font-medium whitespace-nowrap', ['qty', 'money'].includes(c.type) && 'text-right')}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={COLUMNS.length} className="py-10 text-center text-ink-3">No movements in this period</td></tr>}
              {rows.map((r) => (
                <tr key={r.id} className={cx('border-b border-line last:border-0', r.status === 'CANCELLED' && 'text-ink-3')}>
                  <td className="h-11 px-4 whitespace-nowrap">{date(r.txn_date)}</td>
                  <td className="px-4"><DocNo>{r.txn_no}</DocNo></td>
                  <td className="px-4">{r.txn_type_label}{r.status === 'CANCELLED' && <> <Badge>Cancelled</Badge></>}</td>
                  <td className="px-4">{r.reference_no || '—'}</td>
                  <td className="num px-4 text-right text-good">{Number(r.qty_in) ? qty(r.qty_in) : ''}</td>
                  <td className="num px-4 text-right text-bad">{Number(r.qty_out) ? qty(r.qty_out) : ''}</td>
                  <td className="num px-4 text-right font-medium">{qty(r.running_qty)}</td>
                  <td className="num px-4 text-right">{r.entry_rate ? money(r.entry_rate) : ''}</td>
                  <td className="num px-4 text-right">{r.value ? money(r.value) : ''}</td>
                  <td className="px-4">{r.created_by_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}
    </>
  );
}
