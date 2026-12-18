// This unit's numbers for the owner's "Both units" dashboard, here and at the other unit.
// Sent as a plain list of figures, so each app can show the other's without knowing its tables.
// Totals only: no names of suppliers or people, no photos.
import { query } from '../config/db.js';
import { env } from '../config/env.js';
import { today } from '../utils/http.js';
import { OUTSTANDING_SQL } from './supplierService.js';

const figure = (key, label, value, unit, note) => ({ key, label, value: value == null ? null : String(value), unit, ...(note && { note }) });

export async function unitSummary() {
  const t = today();
  const month = `${t.slice(0, 7)}-01`;
  const [b] = await query(`
    SELECT COALESCE(SUM(CASE WHEN entry_type = 'OUT' THEN -weight_mt ELSE weight_mt END), 0) AS stock_mt,
           COALESCE(SUM(CASE WHEN entry_type = 'OUT' THEN -pieces ELSE pieces END), 0) AS stock_pcs,
           COALESCE(SUM(CASE WHEN entry_type = 'MADE' AND entry_date = ? THEN weight_mt END), 0) AS made_today,
           COALESCE(SUM(CASE WHEN entry_type = 'MADE' AND entry_date >= ? THEN weight_mt END), 0) AS made_month,
           COALESCE(SUM(CASE WHEN entry_type = 'OUT' AND entry_date = ? THEN weight_mt END), 0) AS out_today,
           COALESCE(SUM(CASE WHEN entry_type = 'OUT' AND entry_date >= ? THEN weight_mt END), 0) AS out_month
    FROM billet_entries WHERE status = 'ACTIVE'`, [t, month, t, month]);
  const [exp] = await query("SELECT COALESCE(SUM(amount), 0) AS today FROM expenses WHERE status = 'ACTIVE' AND expense_date = ?", [t]);
  const [due] = await query(`SELECT COALESCE(SUM(outstanding), 0) AS v FROM (${OUTSTANDING_SQL}) o`);
  const [low] = await query('SELECT COUNT(*) AS n FROM materials WHERE is_active = 1 AND current_stock <= min_stock AND min_stock > 0');
  const [backup] = await query("SELECT status, started_at FROM backup_runs WHERE status <> 'RUNNING' ORDER BY id DESC LIMIT 1");

  return {
    unit: env.unit.name, label: env.unit.label, date: t, at: new Date().toISOString(),
    figures: [
      figure('made_today', 'Billets made today', b.made_today, 'MT'),
      figure('made_month', 'Billets made this month', b.made_month, 'MT'),
      figure('billet_stock', 'Billets in the yard', b.stock_mt, 'MT', `${b.stock_pcs} pcs`),
      figure('out_today', 'Billets out today', b.out_today, 'MT'),
      figure('out_month', 'Billets out this month', b.out_month, 'MT'),
      figure('expenses_today', 'Expenses today', exp.today, '₹'),
      figure('supplier_dues', 'Owed to suppliers', due.v, '₹'),
      figure('low_store', 'Stock items low', low.n, 'items'),
    ],
    backup: backup ? { status: backup.status, at: backup.started_at } : null,
  };
}
