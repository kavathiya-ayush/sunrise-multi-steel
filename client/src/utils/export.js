import { money, qty, date, count, plain } from './format';

const STATUS_TEXT = { PAID: 'Paid', PARTIAL: 'Partially paid', UNPAID: 'Unpaid', CANCELLED: 'Cancelled', ACTIVE: 'Active' };

/** Text for one cell, shared by the table, Excel and PDF so all three agree. */
export function cellText(col, row) {
  const v = row[col.key];
  switch (col.type) {
    case 'money': return money(v);
    case 'qty': return qty(v, col.unitKey ? row[col.unitKey] : undefined);
    case 'date': return date(v);
    case 'count': return count(v);
    case 'status': return STATUS_TEXT[v] || v || '—';
    default: return v == null || v === '' ? '—' : String(v);
  }
}

const isNumeric = (c) => ['money', 'qty', 'count'].includes(c.type);
const XLSX_FORMAT = { money: '#,##0.00', qty: '#,##0.###', count: '#,##0' };
/** A total in the column's own format: MT keeps its decimals, counts have none. */
const totalText = (c, v) => (c.type === 'money' ? plain(v) : c.type === 'qty' ? qty(v) : count(v));
const fileName = (title) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date().toISOString().slice(0, 10)}`;

export async function exportExcel({ title, columns, rows, totals, subtitle }) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const header = columns.map((c) => ({ value: c.label, fontWeight: 'bold' }));
  const body = rows.map((r) => columns.map((c) => {
    const v = r[c.key];
    if (isNumeric(c) && v != null && v !== '') return { type: Number, value: Number(v), format: XLSX_FORMAT[c.type] };
    return { type: String, value: cellText(c, r) };
  }));
  const data = [[{ value: title, fontWeight: 'bold' }], ...(subtitle ? [[{ value: subtitle }]] : []), [], header, ...body];
  if (totals) {
    data.push(columns.map((c, i) => (i === 0 ? { value: 'Total', fontWeight: 'bold' }
      : totals[c.key] != null ? { type: Number, value: Number(totals[c.key]), fontWeight: 'bold', format: XLSX_FORMAT[c.type] || '#,##0.00' } : null)));
  }
  await writeXlsxFile(data, { fileName: `${fileName(title)}.xlsx`, columns: columns.map((c) => ({ width: isNumeric(c) ? 16 : 22 })) });
}

/** The logo as a data URL for the PDF header; a missing logo never stops the download. */
async function loadImage(url) {
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(blob); });
  } catch { return null; }
}

export async function exportPdf({ title, columns, rows, totals, subtitle, company }) {
  const { jsPDF } = await import('jspdf');
  const { autoTable } = await import('jspdf-autotable');
  const doc = new jsPDF({ orientation: columns.length > 6 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const logo = await loadImage('/logo-mark.png');
  const x = logo ? 82 : 40;
  if (logo) doc.addImage(logo, 'PNG', 40, 26, 34, 34);
  doc.setFontSize(13);
  doc.text(company || 'Sunrise Multi Steel Pvt. Ltd.', x, 40);
  doc.setFontSize(11);
  doc.text(title, x, 58);
  if (subtitle) { doc.setFontSize(9); doc.setTextColor(90); doc.text(subtitle, x, 72); doc.setTextColor(0); }
  // jsPDF's built-in font has no rupee sign, so amounts print as plain figures under an "(INR)" heading.
  const pdfText = (c, r) => (c.type === 'money' ? plain(r[c.key]) : cellText(c, r));
  autoTable(doc, {
    startY: 84,
    head: [columns.map((c) => (c.type === 'money' ? `${c.label} (INR)` : c.label))],
    body: rows.map((r) => columns.map((c) => pdfText(c, r))),
    foot: totals ? [columns.map((c, i) => (i === 0 ? 'Total' : totals[c.key] != null ? totalText(c, totals[c.key]) : ''))] : undefined,
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [38, 43, 45] },
    footStyles: { fillColor: [238, 240, 243], textColor: 20, fontStyle: 'bold' },
    columnStyles: Object.fromEntries(columns.map((c, i) => [i, { halign: isNumeric(c) ? 'right' : 'left' }])),
  });
  doc.save(`${fileName(title)}.pdf`);
}
