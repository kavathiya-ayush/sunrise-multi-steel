import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, Inbox } from 'lucide-react';
import { ExportMenu } from './ExportMenu';
import { Button, EmptyState, Input, Spinner, StatusBadge, cx } from './ui';
import { cellText, exportExcel, exportPdf } from '../utils/export';
import { useFeedback } from './feedback';
import { useSettings } from '../hooks/useSettings';
import { count } from '../utils/format';

const RIGHT = ['money', 'qty', 'count'];

/**
 * Table for a useList() result. columns: [{ key, label, type, render, sortable, unitKey }]
 * Pass `title` to enable Excel / PDF / print of every filtered row.
 */
export function DataTable({ list, columns, filters, title, subtitle, emptyText = 'No records yet', onRowClick, searchPlaceholder = 'Search' }) {
  const { data, loading, error, query, setQuery, fetchAll } = list;
  const { toast } = useFeedback();
  const settings = useSettings();
  const [exporting, setExporting] = useState(null);
  const rows = data?.rows || [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const exportCols = columns.filter((c) => !c.key.startsWith('_')); // buttons are not data

  const sortBy = (key) => setQuery({ sort: key, dir: query.sort === key && query.dir !== 'asc' ? 'asc' : 'desc' });

  const doExport = async (kind) => {
    setExporting(kind);
    try {
      const all = await fetchAll();
      if (all.truncated) toast(`Only the first ${count(all.rows.length)} of ${count(all.total)} rows fit in one file. Narrow the dates to get the rest`, 'bad');
      const args = { title, subtitle, columns: exportCols, rows: all.rows, totals: all.totals, company: settings?.company_name };
      await (kind === 'xlsx' ? exportExcel(args) : exportPdf(args));
    } catch (e) {
      toast(e.message || 'Export failed', 'bad');
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="rounded-xl border border-line bg-card">
      <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 no-print">
        <div className="relative min-w-52 flex-1 sm:max-w-72">
          <Search size={16} className="absolute top-3 left-3 text-ink-3" />
          <Input value={query.search || ''} onChange={(e) => setQuery({ search: e.target.value })} placeholder={searchPlaceholder} className="pl-9" aria-label="Search" />
        </div>
        {filters}
        {title && (
          <div className="ml-auto">
            <ExportMenu onExcel={() => doExport('xlsx')} onPdf={() => doExport('pdf')} disabled={!rows.length} busy={Boolean(exporting)} />
          </div>
        )}
      </div>

      {title && <div className="hidden px-1 pb-3 print:block"><p className="text-lg font-medium">{settings?.company_name}</p><p>{title}{subtitle ? `, ${subtitle}` : ''}</p></div>}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line bg-raised/60 text-left">
              {columns.map((c) => {
                const sortable = c.sortable !== false && !c.key.startsWith('_');
                const active = query.sort === c.key;
                return (
                  <th key={c.key} className={cx('h-10 px-4 text-[13px] font-medium whitespace-nowrap text-ink-2', RIGHT.includes(c.type) && 'text-right')}>
                    {sortable ? (
                      <button type="button" onClick={() => sortBy(c.key)} className={cx('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')}>
                        {c.label}
                        {active && (query.dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
                      </button>
                    ) : c.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {!loading && rows.map((r, i) => (
              <tr key={r.id ?? i} onClick={onRowClick ? () => onRowClick(r) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(r); } : undefined}
                className={cx('border-b border-line last:border-0', onRowClick && 'cursor-pointer hover:bg-raised/60 focus-visible:bg-accent-soft focus-visible:outline-offset-[-2px]')}>
                {columns.map((c) => (
                  <td key={c.key} className={cx('h-11 px-4 py-2', RIGHT.includes(c.type) && 'num text-right whitespace-nowrap', c.type === 'date' && 'whitespace-nowrap', c.className)}>
                    {c.render ? c.render(r) : c.type === 'status' ? <StatusBadge value={r[c.key]} /> : cellText(c, r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {!loading && data?.totals && rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-line-strong bg-raised/60 font-medium">
                {columns.map((c, i) => (
                  <td key={c.key} className={cx('h-11 px-4', RIGHT.includes(c.type) && 'num text-right whitespace-nowrap')}>
                    {i === 0 ? `Total (${count(data.total)})` : data.totals[c.key] != null ? cellText(c, data.totals) : ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {loading && <Spinner />}
      {!loading && error && <EmptyState title="Could not load this list" text={error} />}
      {!loading && !error && rows.length === 0 && <EmptyState icon={Inbox} title={query.search ? 'No match for your search' : emptyText} />}

      {data && data.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-[13px] text-ink-2 no-print">
          <span className="num">{count((data.page - 1) * data.pageSize + 1)}–{count(Math.min(data.page * data.pageSize, data.total))} of {count(data.total)}</span>
          <div className="flex items-center gap-2">
            <select value={query.pageSize} onChange={(e) => setQuery({ pageSize: Number(e.target.value) })} className="h-8 rounded-md border border-line-strong bg-card px-2" aria-label="Rows per page">
              {[20, 50, 100].map((n) => <option key={n} value={n}>{n} per page</option>)}
            </select>
            <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={query.page <= 1} onClick={() => list.setQuery({ page: query.page - 1 })} aria-label="Previous page" />
            <span className="num">Page {query.page} of {pages}</span>
            <Button size="sm" variant="ghost" icon={ChevronRight} disabled={query.page >= pages} onClick={() => list.setQuery({ page: query.page + 1 })} aria-label="Next page" />
          </div>
        </div>
      )}
    </div>
  );
}
