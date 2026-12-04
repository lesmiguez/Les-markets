import { useEffect, useRef, useState } from 'react';
import { stepLorenz, type Vec3, type LorenzParams } from '../../core/sim-physics';
import { Toggle } from '../../ui';
import { SimFrame, Slider, Presets, Readout, RunBar, useStage, usePersist, startRunning, pal, alpha, label, plot, axes, path, pointer } from './kit';

interface P {
  sigma: number;
  rho: number;
  beta: number;
  eps: number;
  spin: boolean;
  preset: string;
}
const INIT: P = { sigma: 10, rho: 28, beta: 8 / 3, eps: 1e-5, spin: true, preset: 'classic' };
const PRESETS: { id: string; name: string; p: Partial<P> }[] = [
  { id: 'classic', name: 'Butterfly (ρ 28)', p: { sigma: 10, rho: 28, beta: 8 / 3 } },
  { id: 'settle', name: 'Settles (ρ 14)', p: { sigma: 10, rho: 14, beta: 8 / 3 } },
  { id: 'still', name: 'Dies out (ρ 0.5)', p: { sigma: 10, rho: 0.5, beta: 8 / 3 } },
  { id: 'onset', name: 'Near the edge (ρ 24.5)', p: { sigma: 10, rho: 24.5, beta: 8 / 3 } },
  { id: 'loop', name: 'Repeating loop (ρ 160)', p: { sigma: 10, rho: 160, beta: 8 / 3 } },
];
const DT = 0.004;
const TRAIL = 2600;

interface World { a: Vec3; b: Vec3; t: number; ta: Float32Array; tb: Float32Array; n: number; head: number; xt: number[]; xa: number[]; xb: number[]; split: number | null }

export default function Lorenz() {
  const [p, set, reset] = usePersist<P>('lorenz', INIT);
  const [running, setRunning] = useState(startRunning);
  const [, bump] = useState(0);
  const prm: LorenzParams = { sigma: p.sigma, rho: p.rho, beta: p.beta };
  const make = (): World => ({ a: [1, 1, 1], b: [1 + p.eps, 1, 1], t: 0, ta: new Float32Array(TRAIL * 3), tb: new Float32Array(TRAIL * 3), n: 0, head: 0, xt: [], xa: [], xb: [], split: null });
  const world = useRef<World>(null as unknown as World);
  if (!world.current) world.current = make();
  const key = `${p.sigma}|${p.rho}|${p.beta}|${p.eps}`;
  useEffect(() => { world.current = make(); bump((n) => n + 1); }, [key]);
  const yaw = useRef(0.6);
  const drag = useRef<number | null>(null);

  const advance = (steps: number) => {
    const wd = world.current;
    for (let i = 0; i < steps; i++) {
      wd.a = stepLorenz(wd.a, prm, DT);
      wd.b = stepLorenz(wd.b, prm, DT);
      wd.t += DT;
      if (i % 2 === 0) {
        wd.ta.set(wd.a, wd.head * 3); wd.tb.set(wd.b, wd.head * 3);
        wd.head = (wd.head + 1) % TRAIL; wd.n = Math.min(TRAIL, wd.n + 1);
      }
    }
    wd.xt.push(wd.t); wd.xa.push(wd.a[0]); wd.xb.push(wd.b[0]);
    if (wd.xt.length > 900) { wd.xt.shift(); wd.xa.shift(); wd.xb.shift(); }
    if (wd.split === null && Math.hypot(wd.a[0] - wd.b[0], wd.a[1] - wd.b[1], wd.a[2] - wd.b[2]) > 5) wd.split = wd.t;
  };

  const frame = useRef(0);
  const stage = useStage((ctx, w, h, dt) => {
    const c = pal(), wd = world.current;
    if (dt > 0) {
      advance(Math.max(1, Math.round((dt * 1.2) / DT)));
      if (p.spin && drag.current === null) yaw.current += dt * 0.12;
      if (++frame.current % 8 === 0) queueMicrotask(() => bump((n) => (n + 1) % 1e6));
    }
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    const chartH = Math.max(60, h * 0.2), ah = h - chartH - 48;
    const zc = Math.max(1, p.rho - 1), ext = Math.max(12, 1.15 * Math.sqrt(p.beta * Math.max(1, p.rho)) * 2.2, zc * 1.05);
    const sc = Math.min(w, ah) / (2.3 * ext);
    const cs = Math.cos(yaw.current), sn = Math.sin(yaw.current);
    const proj = (x: number, y: number, z: number): [number, number] => [w / 2 + (x * cs - y * sn) * sc, ah / 2 + 14 - (z - zc) * sc * 0.95 + (x * sn + y * cs) * sc * 0.18];
    // Axes through the centre of the attractor
    ctx.strokeStyle = c.line; ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [x, y, z] of [[ext, 0, zc], [0, ext, zc]] as Vec3[]) { const a = proj(-x, -y, z), b = proj(x, y, z); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    const z0 = proj(0, 0, 0), z1 = proj(0, 0, zc * 2);
    ctx.moveTo(z0[0], z0[1]); ctx.lineTo(z1[0], z1[1]);
    ctx.stroke();
    const trail = (buf: Float32Array, color: string) => {
      const start = wd.n < TRAIL ? 0 : wd.head, seg = 130;
      for (let s = 0; s < wd.n - 1; s += seg) {
        ctx.beginPath();
        for (let i = s; i <= Math.min(wd.n - 1, s + seg); i++) {
          const j = ((start + i) % TRAIL) * 3, pt = proj(buf[j], buf[j + 1], buf[j + 2]);
          if (i === s) ctx.moveTo(pt[0], pt[1]); else ctx.lineTo(pt[0], pt[1]);
        }
        ctx.strokeStyle = alpha(color, 0.12 + 0.75 * (s / wd.n));
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    };
    trail(wd.tb, c.warn);
    trail(wd.ta, c.ac);
    for (const [s, color] of [[wd.b, c.warn], [wd.a, c.ac]] as [Vec3, string][]) {
      const pt = proj(s[0], s[1], s[2]);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(pt[0], pt[1], 4, 0, 7); ctx.fill();
    }
    // Fixed points
    if (p.rho > 1) {
      const r = Math.sqrt(p.beta * (p.rho - 1));
      for (const sgn of [1, -1]) {
        const pt = proj(sgn * r, sgn * r, p.rho - 1);
        ctx.strokeStyle = c.tx1; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(pt[0] - 4, pt[1] - 4); ctx.lineTo(pt[0] + 4, pt[1] + 4); ctx.moveTo(pt[0] + 4, pt[1] - 4); ctx.lineTo(pt[0] - 4, pt[1] + 4); ctx.stroke();
      }
    }
    label(ctx, w < 520 ? `A and B start ${p.eps.toExponential(0)} apart · drag to turn` : `A (blue) and B (amber) start ${p.eps.toExponential(0)} apart · × marks the two balance points · drag to turn`, 10, 12, c.tx2, 'left', 9);
    // x(t) strip
    const t1 = Math.max(12, wd.t), t0 = t1 - 12;
    const xr = Math.max(5, ...wd.xa.map(Math.abs), ...wd.xb.map(Math.abs)) * 1.1;
    const q = plot(40, h - chartH - 28, w - 54, chartH, [t0, t1], [-xr, xr]);
    axes(ctx, q, { xl: 'time', yt: 2, xt: 6, yf: (v) => v.toFixed(0) });
    path(ctx, q, wd.xt, wd.xb, c.warn, 1.4);
    path(ctx, q, wd.xt, wd.xa, c.ac, 1.4);
    label(ctx, 'X OVER TIME · each flip of sign is a jump to the other wing', 40, h - chartH - 37, c.tx2, 'left', 9);
  }, running);

  const wd = world.current;
  const sep = Math.hypot(wd.a[0] - wd.b[0], wd.a[1] - wd.b[1], wd.a[2] - wd.b[2]);
  const rhoH = (p.sigma * (p.sigma + p.beta + 3)) / (p.sigma - p.beta - 1);
  const regime = p.rho < 1 ? 'Dies out' : p.sigma > p.beta + 1 && p.rho > rhoH ? 'Balance points unstable' : 'Balance points stable';
  const restart = () => { world.current = make(); bump((n) => n + 1); };

  return (
    <SimFrame
      title="Lorenz attractor"
      code="SIM-09"
      stage={
        <canvas
          ref={stage.ref}
          role="img"
          aria-label={`Lorenz system with rho ${p.rho}. Two paths are ${sep.toFixed(2)} apart after ${wd.t.toFixed(1)} time units.`}
          onPointerDown={(e) => { drag.current = pointer(e).x; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (drag.current === null) return; const x = pointer(e).x; yaw.current += (x - drag.current) * 0.01; drag.current = x; if (!running) bump((n) => n + 1); }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        />
      }
      bar={
        <>
          <RunBar running={running} onRun={setRunning} onStep={() => { advance(10); bump((n) => n + 1); }} onReset={restart}>
            <span className="lab-hint num">t = {wd.t.toFixed(1)}</span>
          </RunBar>
          <Presets items={PRESETS} value={p.preset} onPick={(id) => set({ ...PRESETS.find((x) => x.id === id)!.p, preset: id })} />
        </>
      }
      readout={
        <Readout
          items={[
            { k: 'Gap between A and B', v: sep < 0.01 ? sep.toExponential(1) : sep.toFixed(2), tone: sep > 5 ? 'crit' : 'ok' },
            { k: 'Paths split at', v: wd.split !== null ? `t = ${wd.split.toFixed(1)}` : 'not yet', tone: wd.split !== null ? 'warn' : undefined },
            { k: 'x, y, z', v: wd.a.map((v) => v.toFixed(1)).join('  '), span: true },
            { k: 'Behaviour', v: regime, span: true, tone: regime.includes('unstable') ? 'warn' : 'ok' },
            { k: 'Instability starts at ρ', v: p.sigma > p.beta + 1 ? rhoH.toFixed(2) : '—' },
            { k: 'Balance points', v: p.rho > 1 ? `±${Math.sqrt(p.beta * (p.rho - 1)).toFixed(2)}` : '0', u: p.rho > 1 ? `z ${(p.rho - 1).toFixed(1)}` : '' },
          ]}
        />
      }
      controls={
        <>
          <Slider label="ρ · how hard it is driven" value={p.rho} min={0} max={200} step={0.5} onChange={(rho) => set({ rho, preset: '' })} />
          <div className="lab-two">
            <Slider label="σ" value={p.sigma} min={1} max={20} step={0.5} onChange={(sigma) => set({ sigma, preset: '' })} />
            <Slider label="β" value={p.beta} min={0.5} max={5} step={0.01} onChange={(beta) => set({ beta, preset: '' })} fmt={(v) => v.toFixed(2)} />
          </div>
          <Slider label="Head start for B" value={p.eps} min={1e-9} max={1} log onChange={(eps) => set({ eps })} fmt={(v) => v.toExponential(0)} />
          <Toggle checked={p.spin} onChange={(spin) => set({ spin })} label="Turn the view slowly" />
          <button className="btn" onClick={() => { reset(); restart(); }}>Reset all</button>
        </>
      }
      explain={
        <>
          <p>Three simple equations, written in 1963 as a toy model of air rising and falling in a warmed layer. The dot never settles and never repeats, yet it stays on the same butterfly-shaped surface for ever.</p>
          <p>Two dots start almost on top of each other. They stay together for a while, then one goes round the left wing while the other goes right, and after that they have nothing to do with each other. This is why weather can be forecast for days but not months.</p>
          <p>Lower <b>ρ</b> and the motion calms into a spiral onto one balance point. Not every setting is chaotic.</p>
        </>
      }
      model="Lorenz (1963): dx/dt = σ(y − x), dy/dt = x(ρ − z) − y, dz/dt = xy − βz. Dimensionless. RK4 with step 0.004. Both paths start near (1, 1, 1); B is offset in x. Balance points C± = (±√(β(ρ−1)), ±√(β(ρ−1)), ρ−1) lose stability at ρ = σ(σ+β+3)/(σ−β−1) (24.74 for the classic values). 'Split' means the gap exceeded 5 units. The picture is a rotated side-on projection, not perspective."
    />
  );
}
