import { useMemo, useRef, useState, useLayoutEffect, type ReactNode } from 'react';

/** Lightweight SVG charts. No charting dependency; sized by their container. */

const COLORS: Record<string, string> = { ac: 'var(--ac)', ok: 'var(--ok)', warn: 'var(--warn)', crit: 'var(--crit)', vio: 'var(--vio)', blue: 'var(--blue)', dim: 'var(--tx2)', tx: 'var(--tx0)' };
export const tone = (c?: string) => (c ? COLORS[c] ?? c : 'var(--ac)');

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function Spark({ values, color, width = 72, height = 20, fill = false }: { values: number[]; color?: string; width?: number; height?: number; fill?: boolean }) {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const min = Math.min(...v), max = Math.max(...v);
  const span = max - min || 1;
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * (width - 2) + 1).toFixed(1)},${(height - 2 - ((y - min) / span) * (height - 4) + 1).toFixed(1)}`);
  const c = tone(color ?? (v[v.length - 1] >= v[0] ? 'ok' : 'crit'));
  return (
    <svg width={width} height={height} aria-hidden="true" style={{ flex: 'none' }}>
      {fill && <polygon points={`1,${height} ${pts.join(' ')} ${width - 1},${height}`} fill={c} opacity={0.12} />}
      <polyline points={pts.join(' ')} fill="none" stroke={c} strokeWidth={1.2} strokeLinejoin="round" />
    </svg>
  );
}

export interface ChartSeries {
  name: string;
  color?: string;
  points: { x: number; y: number | null }[];
  area?: boolean;
  dashed?: boolean;
  /** Draw as stepped bars instead of a line. */
  bars?: boolean;
  /** Per-point bar colour. */
  barColor?: (y: number) => string;
}

interface LineChartProps {
  series: ChartSeries[];
  height?: number;
  xFormat?: (x: number) => string;
  yFormat?: (y: number) => string;
  yDomain?: [number | 'auto', number | 'auto'];
  /** Vertical marker (e.g. "now"). */
  mark?: number;
  /** Horizontal reference lines. */
  refs?: { y: number; label?: string; color?: string }[];
  xTicks?: number;
  yTicks?: number;
  log?: boolean;
  /** Shaded x-ranges (e.g. night hours). */
  bands?: { from: number; to: number }[];
  ariaLabel?: string;
}

function niceTicks(min: number, max: number, n: number): number[] {
  const span = max - min;
  if (span <= 0 || !Number.isFinite(span)) return [min];
  const step0 = span / Math.max(1, n);
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(+v.toPrecision(12));
  return out;
}

export function LineChart({ series, height = 150, xFormat = String, yFormat = (y) => String(+y.toPrecision(4)), yDomain, mark, refs, xTicks = 4, yTicks = 3, log, bands, ariaLabel }: LineChartProps) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 4, padR = 40, padT = 8, padB = 16;
  const geo = useMemo(() => {
    const all = series.flatMap((s) => s.points).filter((p) => p.y !== null && Number.isFinite(p.y)) as { x: number; y: number }[];
    if (!all.length || w < 40) return null;
    const tf = (y: number) => (log ? Math.log10(Math.max(y, 1e-12)) : y);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of all) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      const ty = tf(p.y);
      if (ty < y0) y0 = ty;
      if (ty > y1) y1 = ty;
    }
    for (const r of refs ?? []) { y0 = Math.min(y0, tf(r.y)); y1 = Math.max(y1, tf(r.y)); }
    if (yDomain?.[0] !== undefined && yDomain[0] !== 'auto') y0 = tf(yDomain[0]);
    if (yDomain?.[1] !== undefined && yDomain[1] !== 'auto') y1 = tf(yDomain[1]);
    if (y0 === y1) { y0 -= 1; y1 += 1; }
    const padY = (y1 - y0) * 0.06;
    if (!yDomain || yDomain[0] === 'auto') y0 -= padY;
    if (!yDomain || yDomain[1] === 'auto') y1 += padY;
    if (x0 === x1) x1 = x0 + 1;
    const sx = (x: number) => padL + ((x - x0) / (x1 - x0)) * (w - padL - padR);
    const sy = (y: number) => padT + (1 - (tf(y) - y0) / (y1 - y0)) * (height - padT - padB);
    return { x0, x1, y0, y1, sx, sy, tf };
  }, [series, w, height, log, yDomain, refs]);

  const xs = useMemo(() => [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b), [series]);

  if (!geo) return <div className="chart" ref={ref} style={{ height }} />;
  const { sx, sy, x0, x1, y0, y1 } = geo;
  const base = height - padB;
  const yt = log ? niceTicks(Math.ceil(y0), Math.floor(y1), yTicks).map((e) => 10 ** e) : niceTicks(y0, y1, yTicks);
  const xt = Array.from({ length: xTicks + 1 }, (_, i) => x0 + ((x1 - x0) * i) / xTicks);
  const hx = hover !== null ? xs[hover] : null;

  const onMove = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const px = e.clientX - rect.left;
    const x = x0 + ((px - padL) / (w - padL - padR)) * (x1 - x0);
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] < x) lo = mid; else hi = mid;
    }
    setHover(Math.abs(xs[lo] - x) < Math.abs(xs[hi] - x) ? lo : hi);
  };

  return (
    <div className="chart" ref={ref} style={{ height }} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={ariaLabel ?? series.map((s) => s.name).join(', ')}>
      <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none">
        {bands?.map((b, i) => {
          const a = Math.max(b.from, x0), z = Math.min(b.to, x1);
          return z > a ? <rect key={i} x={sx(a)} y={padT} width={sx(z) - sx(a)} height={base - padT} fill="var(--bg3)" opacity={0.45} /> : null;
        })}
        <g className="grid">
          {yt.map((t) => <line key={t} x1={padL} x2={w - padR} y1={sy(t)} y2={sy(t)} />)}
          <line x1={padL} x2={w - padR} y1={base} y2={base} style={{ stroke: 'var(--line2)' }} />
        </g>
        {yt.map((t) => <text key={t} x={w - padR + 4} y={sy(t) + 3}>{yFormat(t)}</text>)}
        {xt.map((t, i) => <text key={i} x={sx(t)} y={height - 3} textAnchor={i === 0 ? 'start' : i === xTicks ? 'end' : 'middle'}>{xFormat(t)}</text>)}
        {refs?.map((r, i) => (
          <g key={i}>
            <line x1={padL} x2={w - padR} y1={sy(r.y)} y2={sy(r.y)} stroke={tone(r.color ?? 'dim')} strokeDasharray="3 3" strokeWidth={1} opacity={0.7} />
            {r.label && <text x={padL + 2} y={sy(r.y) - 3} style={{ fill: tone(r.color ?? 'dim') }}>{r.label}</text>}
          </g>
        ))}
        {series.map((s) => {
          const c = tone(s.color);
          const pts = s.points.filter((p) => p.y !== null && Number.isFinite(p.y)) as { x: number; y: number }[];
          if (!pts.length) return null;
          if (s.bars) {
            const bw = Math.max(1, ((w - padL - padR) / Math.max(pts.length, 1)) * 0.72);
            const zero = Math.min(base, Math.max(padT, sy(Math.max(0, log ? 10 ** y0 : y0))));
            return (
              <g key={s.name}>
                {pts.map((p) => {
                  const y = sy(p.y);
                  return <rect key={p.x} x={sx(p.x) - bw / 2} y={Math.min(y, zero)} width={bw} height={Math.max(1, Math.abs(zero - y))} fill={s.barColor ? tone(s.barColor(p.y)) : c} opacity={0.85} />;
                })}
              </g>
            );
          }
          const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
          return (
            <g key={s.name}>
              {s.area && <path d={`${d}L${sx(pts[pts.length - 1].x).toFixed(1)},${base}L${sx(pts[0].x).toFixed(1)},${base}Z`} fill={c} opacity={0.1} />}
              <path d={d} fill="none" stroke={c} strokeWidth={1.4} strokeLinejoin="round" strokeDasharray={s.dashed ? '4 3' : undefined} vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}
        {mark !== undefined && mark >= x0 && mark <= x1 && <line x1={sx(mark)} x2={sx(mark)} y1={padT} y2={base} stroke="var(--tx2)" strokeDasharray="2 3" />}
        {hx !== null && (
          <g>
            <line x1={sx(hx)} x2={sx(hx)} y1={padT} y2={base} stroke="var(--line3)" />
            {series.map((s) => {
              const p = s.points.find((q) => q.x === hx);
              return p && p.y !== null && Number.isFinite(p.y) ? <circle key={s.name} cx={sx(hx)} cy={sy(p.y)} r={2.6} fill="var(--bg0)" stroke={tone(s.color)} strokeWidth={1.4} /> : null;
            })}
          </g>
        )}
      </svg>
      {hx !== null && (
        <div className="tip" style={sx(hx) > w / 2 ? { right: w - sx(hx) + 8 } : { left: sx(hx) + 8 }}>
          <div className="faint">{xFormat(hx)}</div>
          {series.map((s) => {
            const p = s.points.find((q) => q.x === hx);
            return p && p.y !== null ? (
              <div key={s.name}>
                <span style={{ color: tone(s.color) }}>■</span> {series.length > 1 ? `${s.name} ` : ''}{yFormat(p.y)}
              </div>
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { name: string; color?: string }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.name} style={{ color: tone(i.color) }}>
          <i />
          <span style={{ color: 'var(--tx2)' }}>{i.name}</span>
        </span>
      ))}
    </div>
  );
}

/** Radial gauge, 270° sweep. */
export function Gauge({ value, min = 0, max = 100, size = 96, color, children }: { value: number | null; min?: number; max?: number; size?: number; color?: string; children?: ReactNode }) {
  const r = size / 2 - 6;
  const c = size / 2;
  const frac = value === null ? 0 : Math.max(0, Math.min(1, (value - min) / (max - min)));
  const arc = (f: number) => {
    const a0 = (135 * Math.PI) / 180, a1 = ((135 + 270 * f) * Math.PI) / 180;
    return `M${c + r * Math.cos(a0)},${c + r * Math.sin(a0)}A${r},${r} 0 ${f > 2 / 3 ? 1 : 0} 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)}`;
  };
  return (
    <div style={{ position: 'relative', width: size, height: size, flex: 'none' }}>
      <svg width={size} height={size} aria-hidden="true">
        <path d={arc(1)} fill="none" stroke="var(--bg4)" strokeWidth={4} />
        {frac > 0.004 && <path d={arc(frac)} fill="none" stroke={tone(color)} strokeWidth={4} />}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>{children}</div>
    </div>
  );
}
