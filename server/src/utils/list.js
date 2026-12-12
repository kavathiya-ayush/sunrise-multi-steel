import { query } from '../config/db.js';

/**
 * Paginate, search, sort and total any SELECT. The base SQL is wrapped, so sort keys and
 * search columns refer to its output column names. Totals cover all filtered rows, not one page.
 *   sortable: output columns allowed in ?sort=   search: columns matched by ?search=
 *   sums: columns to total
 */
export async function queryPage(baseSql, params, q, { sortable = [], search = [], sums = [], defaultSort, defaultDir = 'desc' } = {}) {
  const all = q.all === '1' || q.all === 'true';
  const pageSize = all ? 100000 : Math.min(Math.max(Number(q.pageSize) || 20, 1), 200);
  const page = all ? 1 : Math.max(Number(q.page) || 1, 1);
  const sort = sortable.includes(q.sort) ? q.sort : defaultSort || sortable[0];
  const dir = (q.dir || defaultDir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  let where = '';
  const whereParams = [];
  const term = String(q.search || '').trim();
  if (term && search.length) {
    where = `WHERE CONCAT_WS(' ', ${search.map((c) => `\`${c}\``).join(', ')}) LIKE ?`;
    whereParams.push(`%${term}%`);
  }

  const sumSql = sums.map((c) => `, COALESCE(SUM(\`${c}\`), 0) AS \`${c}\``).join('');
  const [totals] = await query(`SELECT COUNT(*) AS count${sumSql} FROM (${baseSql}) r ${where}`, [...params, ...whereParams]);
  const order = sort ? `ORDER BY \`${sort}\` ${dir}` : '';
  const rows = await query(`SELECT * FROM (${baseSql}) r ${where} ${order} LIMIT ? OFFSET ?`,
    [...params, ...whereParams, pageSize, (page - 1) * pageSize]);

  const { count, ...sumValues } = totals;
  // truncated: an export asked for every row but there were more than fit in one go.
  return { rows, total: Number(count), page, pageSize, truncated: Number(count) > rows.length && all, totals: sums.length ? sumValues : undefined };
}

/** Build "AND col >= ?" style conditions from optional filters. */
export function filters(pairs) {
  const parts = [], params = [];
  for (const [sql, value] of pairs) {
    if (value === undefined || value === null || value === '') continue;
    parts.push(sql);
    params.push(value);
  }
  return { sql: parts.length ? ` AND ${parts.join(' AND ')}` : '', params };
}
