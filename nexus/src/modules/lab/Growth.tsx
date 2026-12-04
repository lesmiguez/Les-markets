import { useEffect, useMemo, useRef, useState } from 'react';
import { futureValue, sequenceDemo, doublingTime, type GrowthInput, type GrowthResult } from '../../core/sim-growth';
import { Seg, Toggle } from '../../ui';
import { SimFrame, Slider, Presets, Readout, useStage, usePersist, pal, alpha, label, plot, axes, path, fmtSI, type Plot } from './kit';

interface P {
  start: number;
  monthly: number;
  years: number;
  mu: number;
  sigma: number;
  inflation: number;
  paths: number;
  seed: number;
  goal: number;
  real: boolean;
  log: boolean;
  view: 'fan' | 'seq';
  wd: number;
  preset: string;
}
const INIT: P = { start: 10000, monthly: 500, years: 30, mu: 7, sigma: 15, inflation: 2.5, paths: 4000, seed: 7, goal: 1000000, real: false, log: false, view: 'fan', wd: 5, preset: 'saver' };
const PRESETS: { id: string; name: string; p: Partial<P> }[] = [
  { id: 'saver', name: 'Monthly saver', p: { start: 10000, monthly: 500, years: 30, mu: 7, sigma: 15, goal: 1000000 } },
  { id: 'lump', name: 'Lump sum', p: { start: 100000, monthly: 0, years: 25, mu: 7, sigma: 15, goal: 500000 } },
  { id: 'draw', name: 'Living off it', p: { start: 1000000, monthly: -4000, years: 30, mu: 5, sigma: 11, goal: 0 } },
  { id: 'cash', name: 'Low risk', p: { start: 10000, monthly: 500, years: 30, mu: 3, sigma: 2, goal: 300000 } },
  { id: 'wild', name: 'High risk', p: { start: 10000, monthly: 500, years: 30, mu: 10, sigma: 30, goal: 1000000 } },
];
/** A made-up run of yearly returns: three bad years, then ordinary ones. Used both ways round. */
const SEQ = [-0.18, -0.22, -0.1, 0.06, 0.12, 0.09, 0.15, 0.07, 0.11, 0.08, 0.1, 0.04, 0.13, 0.09, 0.1, 0.06, 0.12, 0.08, 0.14, 0.07, 0.1, 0.09, 0.11, 0.13, 0.16];
const money = (v: number) => `${v < 0 ? '−' : ''}${fmtSI(Math.abs(v))}`;

function band(ctx: CanvasRenderingContext2D, p: Plot, xs: ArrayLike<number>, lo: ArrayLike<number>, hi: ArrayLike<number>, color: string) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(p.x0, p.y0, p.w, p.h);
  ctx.clip();
  ctx.beginPath();
  for (let i = 0; i < xs.length; i++) (i ? ctx.lineTo(p.x(xs[i]), p.y(hi[i])) : ctx.moveTo(p.x(xs[i]), p.y(hi[i])));
  for (let i = xs.length - 1; i >= 0; i--) ctx.lineTo(p.x(xs[i]), p.y(lo[i]));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

export default function Growth() {
  const [p, set, reset] = usePersist<P>('growth', INIT);
  const [res, setRes] = useState<{ r: GrowthResult; ms: number; key: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const worker = useRef<Worker | null>(null);
  const reqId = useRef(0);
  const input: GrowthInput = useMemo(() => ({ start: p.start, monthly: p.monthly, years: p.years, mu: p.mu / 100, sigma: p.sigma / 100, inflation: p.inflation / 100, paths: p.paths, seed: p.seed, goal: p.goal || undefined }), [p.start, p.monthly, p.years, p.mu, p.sigma, p.inflation, p.paths, p.seed, p.goal]);
  const key = JSON.stringify(input);

  useEffect(() => {
    let w: Worker;
    try {
      w = new Worker(new URL('./growth.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      setFailed(true);
      return;
    }
    worker.current = w;
    w.onmessage = (e: MessageEvent<{ id: number; result: GrowthResult; ms: number; key: string }>) => {
      if (e.data.id === reqId.current) setRes({ r: e.data.result, ms: e.data.ms, key: pending.current });
    };
    w.onerror = () => setFailed(true);
    return () => w.terminate();
  }, []);
  const pending = useRef('');
  useEffect(() => {
    // Small delay so dragging a slider does not queue a run per pixel.
    const t = setTimeout(() => {
      pending.current = key;
      worker.current?.postMessage({ id: ++reqId.current, input });
    }, 60);
    return () => clearTimeout(t);
  }, [key]);

  const busy = !res || res.key !== key;
  const r = res?.r;
  const n = r?.months ?? 0;
  const defl = (v: number, m: number) => (p.real ? v / (1 + p.inflation / 100) ** (m / 12) : v);
  const view = useMemo(() => {
    if (!r) return null;
    const xs = Array.from({ length: n + 1 }, (_, m) => m / 12);
    const adj = (a: Float64Array) => Array.from(a, (v, m) => defl(v, m));
    return { xs, bands: r.bands.map(adj), det: adj(r.deterministic), put: adj(r.contributed), samples: r.samples.slice(0, 10).map(adj) };
  }, [r, p.real, p.inflation]);
  const seq = useMemo(() => sequenceDemo(SEQ, p.start || 1, ((p.start || 1) * p.wd) / 100), [p.start, p.wd]);
  const seqMean = SEQ.reduce((a, b) => a * (1 + b), 1) ** (1 / SEQ.length) - 1;

  const stage = useStage((ctx, w, h) => {
    const c = pal();
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    const padL = 46, padR = 14, top = 26, pw = w - padL - padR, ph = h - top - 30;
    if (p.view === 'seq') {
      const ymax = Math.max(...seq.forward, ...seq.reverse) * 1.08;
      const q = plot(padL, top, pw, ph, [0, SEQ.length], [0, ymax]);
      axes(ctx, q, { xl: 'years', yf: money, yt: 4, xt: 5 });
      // Yearly returns as bars along the bottom (bad-first order)
      const bw = q.w / SEQ.length;
      SEQ.forEach((ret, i) => {
        ctx.fillStyle = alpha(ret < 0 ? c.crit : c.ok, 0.35);
        const bh = Math.abs(ret) * q.h * 0.6;
        ctx.fillRect(q.x(i) + 1, q.y0 + q.h - bh, bw - 2, bh);
      });
      const xs = seq.forward.map((_, i) => i);
      path(ctx, q, xs, seq.reverse, c.ok, 2);
      path(ctx, q, xs, seq.forward, c.crit, 2);
      const end = (ys: number[], color: string, text: string, dy: number) => label(ctx, `${text} ${money(ys[ys.length - 1])}`, q.x0 + q.w - 4, Math.max(q.y0 + 10, Math.min(q.y0 + q.h - 10, q.y(ys[ys.length - 1]) + dy)), color, 'right', 9);
      end(seq.reverse, c.ok, 'BAD YEARS LAST →', -10);
      end(seq.forward, c.crit, 'BAD YEARS FIRST →', -10);
      label(ctx, 'SAME 25 YEARLY RETURNS, TWO ORDERS · bars: the returns, bad years first', padL, 12, c.tx2, 'left', 9);
      return;
    }
    if (!view) {
      label(ctx, failed ? 'Could not start the background worker in this browser.' : 'Running paths…', w / 2, h / 2, c.tx2, 'center', 11);
      return;
    }
    const hi = Math.max(view.bands[4][n], view.det[n], ...view.bands[4]) * 1.06 || 1;
    let yd: [number, number] = [0, hi];
    let tf = (v: number) => v, inv = (v: number) => v;
    if (p.log) {
      const lo = Math.max(100, Math.min(...view.bands[0].filter((v) => v > 0), p.start || 100) * 0.7);
      yd = [Math.log10(lo), Math.log10(hi)];
      tf = (v) => Math.log10(Math.max(lo, v));
      inv = (v) => 10 ** v;
    }
    const q = plot(padL, top, pw, ph, [0, p.years], yd);
    axes(ctx, q, { xl: 'years', yf: (v) => money(inv(v)), yt: 4, xt: Math.min(6, p.years) });
    const T = (a: number[]) => a.map(tf);
    band(ctx, q, view.xs, T(view.bands[0]), T(view.bands[4]), alpha(c.ac, 0.12));
    band(ctx, q, view.xs, T(view.bands[1]), T(view.bands[3]), alpha(c.ac, 0.2));
    view.samples.forEach((s) => path(ctx, q, view.xs, T(s), alpha(c.tx1, 0.22), 1));
    path(ctx, q, view.xs, T(view.put), c.tx2, 1.2, [2, 3]);
    path(ctx, q, view.xs, T(view.det), c.warn, 1.2, [6, 4]);
    path(ctx, q, view.xs, T(view.bands[2]), c.ac, 2);
    if (p.goal > 0) {
      const g = defl(p.goal, 0);
      if (g < hi) {
        const gy = Math.round(q.y(tf(g))) + 0.5;
        ctx.strokeStyle = c.ok; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(q.x0, gy); ctx.lineTo(q.x0 + q.w, gy); ctx.stroke();
        ctx.setLineDash([]);
        label(ctx, `GOAL ${money(g)}`, q.x0 + 6, gy - 8, c.ok, 'left', 9);
      }
    }
    const tag = (v: number, text: string, color: string) => label(ctx, text, q.x0 + q.w - 4, Math.max(q.y0 + 8, Math.min(q.y0 + q.h - 8, q.y(tf(v)) - 8)), color, 'right', 9);
    tag(view.bands[4][n], '1 in 20 does better', c.tx1);
    tag(view.bands[2][n], 'middle outcome', c.ac);
    if (q.y(tf(view.bands[0][n])) - q.y(tf(view.bands[2][n])) > 22) tag(view.bands[0][n], '1 in 20 does worse', c.tx1);
    label(ctx, `${p.paths.toLocaleString()} RANDOM FUTURES · ${p.real ? "today's money" : 'future money, not adjusted for inflation'}${busy ? ' · updating…' : ''}`, padL, 12, c.tx2, 'left', 9);
  }, false);

  const fin = r ? [0, 2, 4].map((i) => defl(r.bands[i][n], n)) : [0, 0, 0];
  const put = r ? defl(r.contributed[n], p.real ? n : 0) : 0;
  const fv = defl(futureValue(p.start, p.monthly, p.years, p.mu / 100), n);
  const paidIn = p.start + Math.max(0, p.monthly) * p.years * 12;

  return (
    <SimFrame
      title="Growth & chance"
      code="SIM-05"
      stage={<canvas ref={stage.ref} role="img" aria-label={p.view === 'fan' ? `Fan chart of ${p.paths} simulated outcomes over ${p.years} years. Middle outcome ${money(fin[1])}.` : 'Two lines showing the same returns in opposite orders with yearly withdrawals.'} />}
      bar={
        <>
          <Seg value={p.view} options={[{ v: 'fan', l: 'Range of outcomes' }, { v: 'seq', l: 'Order of returns' }]} onChange={(view) => set({ view })} label="Chart" />
          <Presets items={PRESETS} value={p.preset} onPick={(id) => set({ ...PRESETS.find((x) => x.id === id)!.p, preset: id, view: 'fan' })} />
        </>
      }
      readout={
        p.view === 'fan' ? (
          <Readout
            items={[
              { k: 'Middle outcome', v: money(fin[1]), tone: 'ac' },
              { k: 'No-chance maths', v: money(fv), tone: 'warn' },
              { k: '1 in 20 worse than', v: money(fin[0]) },
              { k: '1 in 20 better than', v: money(fin[2]) },
              { k: 'You paid in', v: money(p.real ? put : paidIn) },
              { k: 'Money doubles in', v: p.mu > 0 ? doublingTime(p.mu / 100).toFixed(1) : '—', u: p.mu > 0 ? 'yr' : '' },
              ...(p.goal > 0 && r?.goalHit != null ? [{ k: 'Paths reaching goal', v: `${(r.goalHit * 100).toFixed(0)} %`, tone: (r.goalHit > 0.75 ? 'ok' : r.goalHit > 0.4 ? 'warn' : 'crit') as 'ok' | 'warn' | 'crit' }] : []),
              { k: 'Paths that ran out', v: r ? `${(r.ruin * 100).toFixed(1)} %` : '—', tone: r && r.ruin > 0.05 ? 'crit' : undefined },
              { k: 'Computed in', v: res ? res.ms.toFixed(0) : '—', u: 'ms · worker' },
            ]}
          />
        ) : (
          <Readout
            items={[
              { k: 'Bad years first', v: money(seq.forward[SEQ.length]), tone: 'crit' },
              { k: 'Bad years last', v: money(seq.reverse[SEQ.length]), tone: 'ok' },
              { k: 'Average return, both', v: `${(seqMean * 100).toFixed(1)} %`, u: '/yr' },
              { k: 'Taken out per year', v: money((p.start * p.wd) / 100) },
            ]}
          />
        )
      }
      controls={
        p.view === 'fan' ? (
          <>
            <Slider label="Starting amount" value={Math.max(100, p.start)} min={100} max={5e6} log onChange={(start) => set({ start: Math.round(start), preset: '' })} fmt={money} />
            <Slider label="Added each month (negative = taken out)" value={p.monthly} min={-10000} max={10000} step={50} onChange={(monthly) => set({ monthly, preset: '' })} fmt={money} />
            <div className="lab-two">
              <Slider label="Years" value={p.years} min={1} max={50} onChange={(years) => set({ years, preset: '' })} />
              <Slider label="Goal" value={Math.max(1000, p.goal)} min={1000} max={1e7} log onChange={(goal) => set({ goal: Math.round(goal) })} fmt={money} />
            </div>
            <div className="lab-two">
              <Slider label="Average return" value={p.mu} min={-2} max={15} step={0.25} unit="%/yr" onChange={(mu) => set({ mu, preset: '' })} />
              <Slider label="Swing (volatility)" value={p.sigma} min={0} max={40} step={0.5} unit="%/yr" onChange={(sigma) => set({ sigma, preset: '' })} />
            </div>
            <div className="lab-two">
              <Slider label="Inflation" value={p.inflation} min={0} max={8} step={0.25} unit="%/yr" onChange={(inflation) => set({ inflation })} />
              <Slider label="Random futures" value={p.paths} min={200} max={20000} log onChange={(paths) => set({ paths: Math.round(paths / 100) * 100 })} />
            </div>
            <Toggle checked={p.real} onChange={(real) => set({ real })} label="Show in today's money (remove inflation)" />
            <Toggle checked={p.log} onChange={(log) => set({ log })} label="Logarithmic scale" />
            <div className="lab-run">
              <button className="btn" onClick={() => set({ seed: p.seed + 1 })}>Roll new futures</button>
              <button className="btn" onClick={reset}>Reset all</button>
            </div>
          </>
        ) : (
          <>
            <Slider label="Starting amount" value={Math.max(100, p.start)} min={100} max={5e6} log onChange={(start) => set({ start: Math.round(start) })} fmt={money} />
            <Slider label="Taken out each year" value={p.wd} min={0} max={10} step={0.25} unit="% of start" onChange={(wd) => set({ wd })} />
            <p className="lab-hint">Set withdrawals to 0 and the two lines end at exactly the same place: order only matters when money is moving in or out.</p>
          </>
        )
      }
      explain={
        <>
          <p><b>This is a model of uncertainty, not a forecast.</b> No real prices are used. It draws thousands of random futures from the average return and swing you set, then shows where they land.</p>
          <p>The bright line is the middle outcome: half the futures did better, half worse. The dark band holds the middle half; the pale band holds 9 out of 10. The dashed amber line is the tidy textbook answer with no ups and downs — notice the middle outcome usually sits below it.</p>
          <p><b>Order of returns</b> replays one made-up run of yearly returns forwards and backwards. Same average, very different ending when you are withdrawing: losses early do the most damage.</p>
        </>
      }
      model="Monthly steps. Log-normal returns: monthly log return ~ N((ln(1+μ) − σ²/2)/12, σ/√12), so the mean annual return is μ. Contributions at month end; a path that reaches zero stays at zero. Percentiles 5/25/50/75/95 across paths at each month. Seeded mulberry32 + Box–Muller, computed in a Web Worker. Ignores fees, taxes, fat tails, changing regimes and correlation between years. The order-of-returns sequence is invented for illustration."
    />
  );
}
