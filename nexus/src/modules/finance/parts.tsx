import { useMemo, useState, type ReactNode } from 'react';
import { LineChart, Seg, Spark, useSize } from '../../ui';
import { num, pct, signed, dirClass, DASH } from '../../core/format';
import { latest, type Candle, type Series, type Point } from '../../sources/finance';

/**
 * Data-timing classes. Every table and tile in this module carries one, so a
 * number is never shown without saying how current it is.
 */
export type Timing = 'rt' | 'dl' | 'eod' | 'na';
const TIMING: Record<Timing, { label: string; cls: string; text: string }> = {
  rt: { label: 'Real-time', cls: 'ok', text: 'Streaming-grade quotes fetched directly from the venue or provider on each refresh (Coinbase spot; Finnhub equities with your key).' },
  dl: { label: 'Delayed', cls: 'blue', text: 'Provider-delayed quotes, typically 15 minutes or more behind the market (Twelve Data free tier).' },
  eod: { label: 'End-of-day', cls: 'vio', text: 'Daily closes and periodic releases as published by FRED, collected by the scheduled snapshot job. Usually one business day behind; each row shows its own as-of date.' },
  na: { label: 'Unavailable', cls: '', text: 'No source is connected or the source returned nothing. NEXUS shows a dash rather than a placeholder price.' },
};

export function TimingTag({ k, label }: { k: Timing; label?: string }) {
  const t = TIMING[k];
  return <span className={`tag ${t.cls}`} title={t.text}>{label ?? t.label}</span>;
}

export function TimingLegend() {
  return (
    <dl className="fin-legend">
      {(Object.keys(TIMING) as Timing[]).map((k) => (
        <div key={k}>
          <dt><TimingTag k={k} /></dt>
          <dd>{TIMING[k].text}</dd>
        </div>
      ))}
    </dl>
  );
}

// ── Series helpers ───────────────────────────────────────────

export const isRate = (s: Series) => s.unit === '%';

export function fmtValue(s: Series | undefined, v: number | null | undefined): string {
  if (!s || v === null || v === undefined || !Number.isFinite(v)) return DASH;
  if (s.unit === '%') return `${v.toFixed(2)}%`;
  if (s.unit.startsWith('$')) return `$${num(v, v < 10 ? 3 : 2)}`;
  if (s.unit === 'thousands' || s.unit === 'claims') return num(v, 0);
  if (s.unit === 'USD' || s.unit === 'FX') return v.toFixed(4);
  if (s.unit === '$M') return `$${num(v / 1e6, 3)} tn`;
  if (s.unit === '$B') return `$${num(v / 1e3, 2)} tn`;
  if (s.unit === 'JPY') return v.toFixed(2);
  return num(v, v >= 1000 ? 2 : 2);
}

/** Change column: basis points for rate series, percent for everything else. */
export function fmtChange(s: Series | undefined, p: Point | null): { text: string; cls: string } {
  if (!s || !p || p.chg === null) return { text: DASH, cls: 'dim' };
  if (isRate(s)) return { text: `${p.chg > 0 ? '+' : ''}${(p.chg * 100).toFixed(0)} bp`, cls: dirClass(p.chg) };
  return { text: pct(p.pct), cls: dirClass(p.pct) };
}

/** Last observation on or before an ISO date. */
export function valueAt(s: Series | undefined, date: string): [string, number] | null {
  if (!s) return null;
  for (let i = s.obs.length - 1; i >= 0; i--) if (s.obs[i][0] <= date) return s.obs[i];
  return null;
}

export const isoDaysAgo = (from: string, days: number) => new Date(Date.parse(from + 'T00:00:00Z') - days * 86400_000).toISOString().slice(0, 10);

/** Year-over-year % change of an index-level series, as a derived series. */
export function yoySeries(s: Series | undefined, name: string): Series | undefined {
  if (!s) return undefined;
  const step = s.freq === 'Q' ? 4 : 12;
  const obs: [string, number][] = [];
  for (let i = step; i < s.obs.length; i++) {
    const base = s.obs[i - step][1];
    if (base) obs.push([s.obs[i][0], ((s.obs[i][1] - base) / base) * 100]);
  }
  return { ...s, id: `${s.id}:yoy`, name, unit: '%', obs };
}

/** Period-over-period change, as a derived series. */
export function diffSeries(s: Series | undefined, name: string, unit: string): Series | undefined {
  if (!s) return undefined;
  const obs: [string, number][] = [];
  for (let i = 1; i < s.obs.length; i++) obs.push([s.obs[i][0], s.obs[i][1] - s.obs[i - 1][1]]);
  return { ...s, id: `${s.id}:chg`, name, unit, obs };
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export function dateTick(t: number, long = false): string {
  const d = new Date(t);
  return long ? `${MONTHS[d.getUTCMonth()]} ’${String(d.getUTCFullYear()).slice(2)}` : `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}`;
}
export function periodLabel(s: Series, date: string): string {
  const d = new Date(date + 'T00:00:00Z');
  if (s.freq === 'M') return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (s.freq === 'Q') return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;
  if (s.freq === 'W') return `wk ${date}`;
  return date;
}

const RANGES_D = [
  { v: '1M', days: 31 }, { v: '3M', days: 92 }, { v: '6M', days: 183 }, { v: '1Y', days: 366 }, { v: '2Y', days: 740 },
] as const;
const RANGES_M = [
  { v: '1Y', days: 400 }, { v: '3Y', days: 1130 }, { v: '6Y', days: 2300 },
] as const;

/** Interactive history chart for one FRED series with range selector. */
export function SeriesChart({ s, height = 190, color = 'ac', bars, zero }: { s: Series | undefined; height?: number; color?: string; bars?: boolean; zero?: boolean }) {
  const periodic = !!s && (s.freq === 'M' || s.freq === 'Q');
  const ranges = periodic ? RANGES_M : RANGES_D;
  const [range, setRange] = useState<string>(periodic ? '3Y' : '6M');
  const active = ranges.find((r) => r.v === range) ?? ranges[ranges.length - 1];
  const points = useMemo(() => {
    if (!s?.obs.length) return [];
    const from = isoDaysAgo(s.obs[s.obs.length - 1][0], active.days);
    return s.obs.filter((o) => o[0] >= from).map((o) => ({ x: Date.parse(o[0] + 'T00:00:00Z'), y: o[1] }));
  }, [s, active.days]);
  if (!s || !points.length) return <div className="state"><b>No history</b>This series is not in the current snapshot.</div>;
  const first = points[0].y, last = points[points.length - 1].y;
  const delta = isRate(s) ? `${last - first >= 0 ? '+' : ''}${((last - first) * 100).toFixed(0)} bp` : first ? pct(((last - first) / Math.abs(first)) * 100) : DASH;
  return (
    <div className="fin-chart">
      <div className="row between wrap">
        <div className="row" style={{ gap: 8 }}>
          <span className="num fin-big">{fmtValue(s, last)}</span>
          <span className={`num ${dirClass(last - first)}`}>{delta}</span>
          <span className="lbl">over {active.v}</span>
        </div>
        <Seg value={active.v as string} options={ranges.map((r) => r.v as string)} onChange={setRange} label="Chart range" />
      </div>
      <LineChart
        series={[{ name: s.name, color, points, area: !bars, bars, barColor: bars ? (y) => (y >= 0 ? 'ok' : 'crit') : undefined }]}
        height={height}
        xFormat={(x) => dateTick(x, active.days > 400)}
        yFormat={(y) => (isRate(s) ? y.toFixed(2) : Math.abs(y) >= 1000 ? num(y, 0) : y.toFixed(2))}
        refs={zero ? [{ y: 0 }] : undefined}
        ariaLabel={`${s.name} history, ${active.v}`}
      />
      <div className="src">{s.name} · FRED series {s.id.split(':')[0]} · {s.unit} · last observation {s.obs[s.obs.length - 1][0]}</div>
    </div>
  );
}

/** Dense table of snapshot series; rows are selectable. */
export function SeriesTable({ rows, selected, onSelect, spark = 60, nameWidth }: { rows: (Series | undefined)[]; selected?: string; onSelect?: (id: string) => void; spark?: number; nameWidth?: number }) {
  const list = rows.filter((r): r is Series => !!r);
  if (!list.length) return <div className="state"><b>No series</b>The snapshot does not contain these series yet.</div>;
  return (
    <div className="scroll-x">
      <table className="tbl fin-tbl">
        <thead>
          <tr>
            <th style={nameWidth ? { minWidth: nameWidth } : undefined}>Series</th>
            <th className="r">Last</th>
            <th className="r">Chg</th>
            <th>{spark} obs</th>
            <th>As of</th>
          </tr>
        </thead>
        <tbody>
          {list.map((s) => {
            const p = latest(s);
            const c = fmtChange(s, p);
            return (
              <tr key={s.id} className={`${onSelect ? 'click' : ''} ${selected === s.id ? 'sel' : ''}`} onClick={() => onSelect?.(s.id)} tabIndex={onSelect ? 0 : undefined} onKeyDown={(e) => e.key === 'Enter' && onSelect?.(s.id)}>
                <td className="fin-name">{s.name}</td>
                <td className="r">{fmtValue(s, p?.value)}</td>
                <td className={`r ${c.cls}`}>{c.text}</td>
                <td><Spark values={s.obs.slice(-spark).map((o) => o[1])} width={64} height={16} color={isRate(s) ? 'blue' : undefined} /></td>
                <td className="faint">{p?.date ?? DASH}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** OHLC candles; falls back to a close line when candles would be under 3 px wide. */
export function CandleChart({ candles, height = 220, fmt }: { candles: Candle[]; height?: number; fmt: (v: number) => string }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padR = 52, padT = 8, padB = 16;
  const geo = useMemo(() => {
    if (!candles.length || w < 60) return null;
    let lo = Infinity, hi = -Infinity;
    for (const c of candles) { if (c.l < lo) lo = c.l; if (c.h > hi) hi = c.h; }
    if (hi === lo) hi = lo + 1;
    const pad = (hi - lo) * 0.05;
    lo -= pad; hi += pad;
    const step = (w - padR) / candles.length;
    return { lo, hi, step, sy: (v: number) => padT + (1 - (v - lo) / (hi - lo)) * (height - padT - padB) };
  }, [candles, w, height]);
  const body: ReactNode = (() => {
    if (!geo) return null;
    const { step, sy, lo, hi } = geo;
    const bw = Math.max(1, Math.min(9, step * 0.68));
    const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * (i + 0.5)) / 4);
    const h = hover !== null ? candles[hover] : null;
    return (
      <>
        <svg viewBox={`0 0 ${w} ${height}`}>
          <g className="grid">{ticks.map((t) => <line key={t} x1={0} x2={w - padR} y1={sy(t)} y2={sy(t)} />)}</g>
          {ticks.map((t) => <text key={t} x={w - padR + 4} y={sy(t) + 3}>{t >= 1000 ? num(t, 0) : fmt(t)}</text>)}
          {[0, 0.5, 1].map((f) => {
            const c = candles[Math.min(candles.length - 1, Math.round(f * (candles.length - 1)))];
            const span = candles[candles.length - 1].t - candles[0].t;
            const lbl = span < 3 * 86400_000 ? new Date(c.t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : dateTick(c.t, span > 200 * 86400_000);
            return <text key={f} x={f * (w - padR)} y={height - 3} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>{lbl}</text>;
          })}
          {step >= 3
            ? candles.map((c, i) => {
                const x = i * step + step / 2;
                const up = c.c >= c.o;
                const col = up ? 'var(--ok)' : 'var(--crit)';
                const y0 = sy(Math.max(c.o, c.c)), y1 = sy(Math.min(c.o, c.c));
                return (
                  <g key={c.t}>
                    <line x1={x} x2={x} y1={sy(c.h)} y2={sy(c.l)} stroke={col} strokeWidth={1} />
                    <rect x={x - bw / 2} y={y0} width={bw} height={Math.max(1, y1 - y0)} fill={col} />
                  </g>
                );
              })
            : <polyline fill="none" stroke="var(--ac)" strokeWidth={1.3} points={candles.map((c, i) => `${(i * step + step / 2).toFixed(1)},${sy(c.c).toFixed(1)}`).join(' ')} />}
          {hover !== null && <line x1={hover * step + step / 2} x2={hover * step + step / 2} y1={padT} y2={height - padB} stroke="var(--line3)" />}
        </svg>
        {h && (
          <div className="tip" style={hover! * step > w / 2 ? { right: w - hover! * step + 6 } : { left: hover! * step + step + 6 }}>
            <div className="faint">{new Date(h.t).toLocaleString('en-US', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}</div>
            <div>O {fmt(h.o)} · H {fmt(h.h)}</div>
            <div>L {fmt(h.l)} · C <span className={h.c >= h.o ? 'up' : 'down'}>{fmt(h.c)}</span></div>
            <div className="faint">vol {num(h.v, h.v < 100 ? 2 : 0)}</div>
          </div>
        )}
      </>
    );
  })();
  const move = (e: React.PointerEvent) => {
    if (!geo) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left) / geo.step);
    setHover(i >= 0 && i < candles.length ? i : null);
  };
  return (
    <div className="chart" ref={ref} style={{ height }} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} role="img" aria-label="Price candles">
      {body}
    </div>
  );
}

export function Tile({ label, value, sub, cls, onClick, on, children }: { label: string; value: ReactNode; sub?: ReactNode; cls?: string; onClick?: () => void; on?: boolean; children?: ReactNode }) {
  const inner = (
    <>
      <div className="lbl trunc">{label}</div>
      <div className={`num fin-tile-v ${cls ?? ''}`}>{value}</div>
      {sub !== undefined && <div className="fin-tile-s trunc">{sub}</div>}
      {children}
    </>
  );
  return onClick ? <button className={`fin-tile ${on ? 'on' : ''}`} onClick={onClick} aria-pressed={on}>{inner}</button> : <div className="fin-tile">{inner}</div>;
}

export { signed };
