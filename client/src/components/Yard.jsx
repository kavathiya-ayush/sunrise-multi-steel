import { count, qty } from '../utils/format';

// One square per billet end. Big stacks are drawn at a scale so a size never fills the screen.
const MAX_SQUARES = 84; // 12 wide, 7 high
const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];

/** How many billets one square stands for, so that the biggest stack fits in MAX_SQUARES. */
export function yardScale(maxPieces) {
  return STEPS.find((s) => Math.ceil(maxPieces / s) <= MAX_SQUARES) || Math.ceil(maxPieces / MAX_SQUARES);
}

/**
 * A stack of billet ends, as seen from the end of the pile in the yard.
 *   hot  billets made today (glow), drawn on top of the pile
 *   cold the rest of the stock
 *   gone billets that went out today (empty outlines)
 */
export function BilletStack({ stock, madeToday, outToday, scale, size = 'md', label, dark, cols = 12 }) {
  const goneTone = dark ? 'text-navy-muted' : 'text-ink-3';
  const total = Math.max(0, Number(stock) || 0);
  const hotN = Math.min(total, Math.max(0, Number(madeToday) || 0));
  const sq = (n) => Math.ceil(n / scale);
  const hot = sq(hotN);
  const cold = Math.max(0, sq(total) - hot);
  const gone = sq(Math.max(0, Number(outToday) || 0));
  const px = { sm: 10, md: 14, lg: 18 }[size];
  const gap = size === 'sm' ? 2 : 3;
  const cell = { width: px };
  // A fixed width makes every pile the same breadth, so its height shows how much is in stock.
  return (
    <div role="img" aria-label={label} style={{ width: cols * px + (cols - 1) * gap }}>
      {/* wrap-reverse stacks from the ground up; billets made today come last, so they sit on top */}
      <div className="flex flex-wrap-reverse content-start" style={{ gap }}>
        {Array.from({ length: cold }, (_, i) => <span key={`c${i}`} className="billet" style={cell} />)}
        {Array.from({ length: hot }, (_, i) => <span key={`h${i}`} className="billet billet-hot" style={{ ...cell, '--i': i }} />)}
        {/* the gaps left on top of the pile by billets that went out today */}
        {Array.from({ length: gone }, (_, i) => <span key={`g${i}`} className={`billet billet-gone ${goneTone}`} style={cell} />)}
      </div>
      <div className={`mt-[3px] h-[3px] rounded-sm ${dark ? 'bg-white/12' : 'bg-ink/15'}`} />
    </div>
  );
}

/** Spoken summary for screen readers. */
export const stackLabel = (s) =>
  `${s.name}: ${qty(s.stock_weight)} MT, ${count(s.stock_pieces)} billets in the yard; ${count(s.made_today_pieces)} made today, ${count(s.out_today_pieces)} went out today`;

export function YardKey({ scale, dark }) {
  const text = dark ? 'text-navy-muted' : 'text-ink-3';
  return (
    <ul className={`flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] ${text}`}>
      <li className="flex items-center gap-2"><span className="billet billet-hot w-3" style={{ animation: 'none' }} />Made today</li>
      <li className="flex items-center gap-2"><span className="billet w-3" />In the yard</li>
      <li className="flex items-center gap-2"><span className={`billet billet-gone w-3 ${dark ? 'text-navy-muted' : 'text-ink-3'}`} />Went out today</li>
      {scale > 1 && <li>Each square is {count(scale)} billets</li>}
    </ul>
  );
}

const sum = (rows, key) => rows.reduce((a, r) => a + Number(r[key] || 0), 0);

function Figure({ value, unit, note }) {
  return (
    <div className="min-w-0">
      <p className="display num text-[34px] leading-none text-white sm:text-[44px]">{value}<span className="ml-1.5 text-[18px] text-navy-muted sm:text-[22px]">{unit}</span></p>
      <p className="mt-1.5 text-[13px] text-navy-muted">{note}</p>
    </div>
  );
}

/** The plant's day at a glance: what was cast, what left, what is in the yard, drawn as billet ends. */
export function YardPanel({ sizes, action }) {
  const active = sizes.filter((s) => s.is_active);
  const scale = yardScale(Math.max(1, ...active.map((s) => Number(s.stock_pieces) + Number(s.out_today_pieces))));
  return (
    <section className="overflow-hidden rounded-xl bg-navy text-navy-text">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 sm:px-6">
        <h2 className="text-[22px] text-white">Today in the yard</h2>
        {action}
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 px-5 pt-5 sm:grid-cols-3 sm:px-6">
        <Figure value={qty(sum(active, 'made_today_weight'))} unit="MT" note={`made today, ${count(sum(active, 'made_today_pieces'))} billets`} />
        <Figure value={qty(sum(active, 'out_today_weight'))} unit="MT" note={`went out today, ${count(sum(active, 'out_today_pieces'))} billets`} />
        <Figure value={qty(sum(active, 'stock_weight'))} unit="MT" note={`in the yard, ${count(sum(active, 'stock_pieces'))} billets`} />
      </div>
      {active.length > 0 && (
        <div className="mt-6 border-t border-white/8 px-5 py-5 sm:px-6">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-6 sm:gap-x-10">
            {active.map((s) => (
              <div key={s.id} className="min-w-0">
                <BilletStack stock={s.stock_pieces} madeToday={s.made_today_pieces} outToday={s.out_today_pieces} scale={scale} size="sm" dark label={stackLabel(s)} />
                <p className="mt-2 text-[14px] text-white">{s.name}</p>
                <p className="num text-[13px] text-navy-muted">{qty(s.stock_weight)} MT, {count(s.stock_pieces)} billets</p>
              </div>
            ))}
          </div>
          <div className="mt-5"><YardKey scale={scale} dark /></div>
        </div>
      )}
    </section>
  );
}
