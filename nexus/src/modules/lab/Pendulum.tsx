import { useEffect, useRef, useState } from 'react';
import { stepPendulum, pendulumEnergy, simplePeriod, type Pendulum as S, type PendulumParams } from '../../core/sim-physics';
import { Seg } from '../../ui';
import { SimFrame, Slider, Presets, Readout, RunBar, useStage, usePersist, startRunning, pal, alpha, label, plot, axes, path } from './kit';

interface P {
  a1: number;
  a2: number;
  eps: number;
  l2: number;
  m2: number;
  g: string;
  preset: string;
}
const INIT: P = { a1: 120, a2: 120, eps: 0.001, l2: 1, m2: 1, g: 'earth', preset: 'chaos' };
const GRAV: Record<string, number> = { earth: 9.80665, mars: 3.721, moon: 1.62 };
const PRESETS: { id: string; name: string; p: Partial<P> }[] = [
  { id: 'chaos', name: 'Chaotic', p: { a1: 120, a2: 120 } },
  { id: 'calm', name: 'Small swing', p: { a1: 15, a2: 15 } },
  { id: 'edge', name: 'On the edge', p: { a1: 80, a2: 80 } },
  { id: 'flip', name: 'Straight up', p: { a1: 179, a2: 179 } },
  { id: 'whip', name: 'Whip', p: { a1: 90, a2: -90 } },
];
const RAD = Math.PI / 180;
const DT = 1 / 480;
const TRAIL = 420;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

interface World { a: S; b: S; t: number; e0: number; ta: number[]; tb: number[]; sepT: number[]; sep: number[]; split: number | null }

export default function Pendulum() {
  const [p, set, reset] = usePersist<P>('pendulum', INIT);
  const [running, setRunning] = useState(startRunning);
  const [, bump] = useState(0);
  const prm: PendulumParams = { m1: 1, m2: p.m2, l1: 1, l2: p.l2, g: GRAV[p.g] ?? GRAV.earth };
  const make = (): World => {
    const a: S = { a1: p.a1 * RAD, a2: p.a2 * RAD, w1: 0, w2: 0 };
    return { a, b: { ...a, a2: a.a2 + p.eps * RAD }, t: 0, e0: pendulumEnergy(a, prm), ta: [], tb: [], sepT: [0], sep: [Math.log10(Math.max(1e-12, p.eps * RAD))], split: null };
  };
  const world = useRef<World>(null as unknown as World);
  if (!world.current) world.current = make();
  const key = `${p.a1}|${p.a2}|${p.eps}|${p.l2}|${p.m2}|${p.g}`;
  useEffect(() => { world.current = make(); bump((n) => n + 1); }, [key]);

  const advance = (seconds: number) => {
    const wd = world.current;
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
      wd.a = stepPendulum(wd.a, prm, DT);
      wd.b = stepPendulum(wd.b, prm, DT);
      wd.t += DT;
    }
    const tip = (s: S) => [Math.sin(s.a1) + p.l2 * Math.sin(s.a2), Math.cos(s.a1) + p.l2 * Math.cos(s.a2)];
    const [ax, ay] = tip(wd.a), [bx, by] = tip(wd.b);
    wd.ta.push(ax, ay); wd.tb.push(bx, by);
    if (wd.ta.length > TRAIL * 2) { wd.ta.splice(0, 2); wd.tb.splice(0, 2); }
    const d = Math.hypot(wrap(wd.a.a1 - wd.b.a1), wrap(wd.a.a2 - wd.b.a2));
    wd.sepT.push(wd.t); wd.sep.push(Math.log10(Math.max(1e-12, d)));
    if (wd.sepT.length > 3000) { wd.sepT = wd.sepT.filter((_, i) => i % 2 === 0); wd.sep = wd.sep.filter((_, i) => i % 2 === 0); }
    if (wd.split === null && d > 0.5) wd.split = wd.t;
  };

  const frame = useRef(0);
  const stage = useStage((ctx, w, h, dt) => {
    const c = pal(), wd = world.current;
    if (dt > 0) {
      advance(Math.min(dt, 1 / 30));
      if (++frame.current % 8 === 0) queueMicrotask(() => bump((n) => (n + 1) % 1e6));
    }
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    const side = w > h * 1.5; // wide stage: pendulum left, chart right
    const chartH = side ? h - 50 : Math.max(70, h * 0.24);
    const aw = side ? Math.min(h, w * 0.55) : w, ah = side ? h : h - chartH - 40;
    const cx = aw / 2, cy = ah * 0.46, sc = (Math.min(aw, ah) * 0.44) / (1 + p.l2);
    // Reach circle
    ctx.strokeStyle = c.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, sc * (1 + p.l2), 0, 7); ctx.stroke();
    const trail = (pts: number[], color: string) => {
      for (let i = 2; i < pts.length; i += 2) {
        ctx.strokeStyle = alpha(color, (i / pts.length) * 0.75);
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.moveTo(cx + pts[i - 2] * sc, cy + pts[i - 1] * sc); ctx.lineTo(cx + pts[i] * sc, cy + pts[i + 1] * sc); ctx.stroke();
      }
    };
    trail(wd.tb, c.warn);
    trail(wd.ta, c.ac);
    const arm = (s: S, color: string) => {
      const x1 = cx + Math.sin(s.a1) * sc, y1 = cy + Math.cos(s.a1) * sc;
      const x2 = x1 + p.l2 * Math.sin(s.a2) * sc, y2 = y1 + p.l2 * Math.cos(s.a2) * sc;
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(x1, y1, 5, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(x2, y2, 4 + 2 * Math.sqrt(p.m2), 0, 7); ctx.fill();
    };
    arm(wd.b, c.warn);
    arm(wd.a, c.ac);
    ctx.fillStyle = c.tx0;
    ctx.beginPath(); ctx.arc(cx, cy, 3, 0, 7); ctx.fill();
    label(ctx, `A (blue) and B (amber) start ${p.eps}° apart`, 10, 12, c.tx2, 'left', 9);
    // Separation chart
    const qx = side ? aw + 40 : 40, qy = side ? 30 : h - chartH - 18, qw = side ? w - aw - 54 : w - 54;
    const tmax = Math.max(20, wd.t);
    const q = plot(qx, qy, qw, chartH, [0, tmax], [-9, 1]);
    axes(ctx, q, { xl: 'seconds', xt: 4, yt: 5, yf: (v) => (v === 0 ? '1 rad' : `1e${v}`) });
    path(ctx, q, wd.sepT, wd.sep, c.crit, 1.6);
    if (wd.split !== null) {
      const x = Math.round(q.x(wd.split)) + 0.5;
      ctx.strokeStyle = alpha(c.tx1, 0.7); ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x, q.y0); ctx.lineTo(x, q.y0 + q.h); ctx.stroke();
      ctx.setLineDash([]);
    }
    label(ctx, 'HOW FAR APART A AND B ARE (log scale)', qx, qy - 9, c.tx2, 'left', 9);
  }, running);

  const wd = world.current;
  const e = pendulumEnergy(wd.a, prm);
  const drift = wd.e0 !== 0 ? Math.abs((e - wd.e0) / wd.e0) : 0;
  const sepNow = 10 ** wd.sep[wd.sep.length - 1];
  // Growth rate of the gap from a straight-line fit of log separation before it saturates.
  let lyap: number | null = null;
  {
    const end = wd.split ?? wd.t, xs: number[] = [], ys: number[] = [];
    wd.sepT.forEach((t, i) => { if (t <= end && t > 0.5) { xs.push(t); ys.push(wd.sep[i] * Math.LN10); } });
    if (xs.length > 30) {
      const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
      let num = 0, den = 0;
      xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
      lyap = num / den;
    }
  }
  const restart = () => { world.current = make(); bump((n) => n + 1); };

  return (
    <SimFrame
      title="Double pendulum"
      code="SIM-07"
      stage={<canvas ref={stage.ref} role="img" aria-label={`Two double pendulums started ${p.eps} degrees apart. After ${wd.t.toFixed(1)} seconds they are ${sepNow.toFixed(3)} radians apart.`} />}
      bar={
        <>
          <RunBar running={running} onRun={setRunning} onStep={() => { advance(1 / 30); bump((n) => n + 1); }} onReset={restart}>
            <span className="lab-hint num">T+ {wd.t.toFixed(1)} s</span>
          </RunBar>
          <Presets items={PRESETS} value={p.preset} onPick={(id) => set({ ...PRESETS.find((x) => x.id === id)!.p, preset: id })} />
        </>
      }
      readout={
        <Readout
          items={[
            { k: 'Gap now', v: sepNow < 0.01 ? sepNow.toExponential(1) : sepNow.toFixed(2), u: 'rad', tone: sepNow > 0.5 ? 'crit' : 'ok' },
            { k: 'Paths split at', v: wd.split !== null ? wd.split.toFixed(1) : 'not yet', u: wd.split !== null ? 's' : '', tone: wd.split !== null ? 'warn' : undefined },
            { k: 'Gap grows ×10 every', v: lyap && lyap > 0.05 ? (Math.LN10 / lyap).toFixed(1) : '—', u: lyap && lyap > 0.05 ? 's' : '' },
            { k: 'Growth rate λ', v: lyap !== null ? lyap.toFixed(2) : '—', u: '/s' },
            { k: 'Energy drift', v: drift.toExponential(1), tone: drift > 1e-4 ? 'warn' : 'ok' },
            { k: 'Small-swing period', v: simplePeriod(1, prm.g).toFixed(2), u: 's' },
          ]}
        />
      }
      controls={
        <>
          <div className="lab-two">
            <Slider label="Upper arm angle" value={p.a1} min={-180} max={180} unit="°" onChange={(a1) => set({ a1, preset: '' })} />
            <Slider label="Lower arm angle" value={p.a2} min={-180} max={180} unit="°" onChange={(a2) => set({ a2, preset: '' })} />
          </div>
          <Slider label="Head start for B" value={p.eps} min={0.000001} max={1} log unit="°" onChange={(eps) => set({ eps })} fmt={(v) => (v < 0.001 ? v.toExponential(0) : String(v))} />
          <div className="lab-two">
            <Slider label="Lower arm length" value={p.l2} min={0.3} max={2} step={0.05} unit="m" onChange={(l2) => set({ l2 })} />
            <Slider label="Lower mass" value={p.m2} min={0.2} max={5} step={0.1} unit="kg" onChange={(m2) => set({ m2 })} />
          </div>
          <Seg value={p.g} options={[{ v: 'earth', l: 'Earth' }, { v: 'mars', l: 'Mars' }, { v: 'moon', l: 'Moon' }]} onChange={(g) => set({ g })} label="Gravity" />
          <button className="btn" onClick={() => { reset(); restart(); }}>Reset all</button>
        </>
      }
      explain={
        <>
          <p>Two identical double pendulums are let go at the same moment. The only difference: B's lower arm starts a hair further round. At first you cannot tell them apart.</p>
          <p>The red line shows the gap between them. On this scale a straight upward line means the gap is <b>multiplying</b>, not adding. Within seconds they are doing completely different things. That is chaos: the rules are exact, but any tiny error in the start grows until prediction fails.</p>
          <p>Try <b>Small swing</b>: gentle motion is not chaotic, and the gap stays small.</p>
        </>
      }
      model="Ideal double pendulum: point masses on rigid massless rods, upper arm 1 m and 1 kg, no friction or air. Exact Lagrangian equations of motion integrated with RK4 at 1/480 s; total energy is monitored as an error check. Gap = distance in (θ₁, θ₂) angle space. Growth rate λ is a least-squares fit to ln(gap) before the paths split (gap > 0.5 rad); it is an estimate of the largest Lyapunov exponent for this start only."
    />
  );
}
