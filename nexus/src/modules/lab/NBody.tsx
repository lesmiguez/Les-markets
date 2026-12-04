import { useEffect, useRef, useState } from 'react';
import { PRESETS, type Body, type System } from '../../core/sim-nbody';
import { Toggle, Icon } from '../../ui';
import { SimFrame, Slider, RunBar, Presets, Readout, useStage, usePersist, pal, alpha, label, pointer, seriesColors, startRunning, grid } from './kit';

interface P {
  preset: string;
  speed: number;
  rotating: boolean;
  trails: boolean;
  follow: number; // -1 = centre of mass
  addMass: number;
  adding: boolean;
}
const INIT: P = { preset: 'figure8', speed: 20, rotating: false, trails: true, follow: -1, addMass: 0.1, adding: false };
const TRAIL = 700;

interface Live {
  meta: Body[];
  buf: Float64Array;
  t: number;
  e: number;
  e0: number;
  /** Per-sample snapshots: positions for every body, plus the rotating frame's angle and origin. */
  trail: { xy: Float32Array; ang: number; ox: number; oy: number }[];
  pending: boolean;
  id: number;
  rate: number;
  zoom: number;
  G: number;
}

export default function NBody() {
  const [p, set] = usePersist<P>('nbody', INIT);
  const preset = PRESETS.find((x) => x.id === p.preset) ?? PRESETS[0];
  const [running, setRunning] = useState(startRunning);
  const [, tick] = useState(0);
  const [failed, setFailed] = useState('');
  const worker = useRef<Worker | null>(null);
  const live = useRef<Live>({ meta: [], buf: new Float64Array(0), t: 0, e: 0, e0: 0, trail: [], pending: false, id: 0, rate: 0, zoom: 1, G: 1 });
  const aim = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const lastUi = useRef(0);

  const load = () => {
    const sys: System = preset.make();
    const L = live.current;
    L.meta = sys.bodies.map((b) => ({ ...b }));
    L.trail = [];
    L.t = 0;
    L.e0 = NaN;
    L.zoom = 1;
    L.G = sys.G;
    L.pending = true;
    L.id++;
    worker.current?.postMessage({ type: 'init', sys, id: L.id });
  };

  useEffect(() => {
    let w: Worker;
    try {
      w = new Worker(new URL('./nbody.worker.ts', import.meta.url), { type: 'module' });
    } catch (e: any) {
      setFailed(String(e?.message ?? e));
      return;
    }
    worker.current = w;
    w.onerror = (e) => setFailed(e.message || 'The background worker failed to start');
    w.onmessage = (e) => {
      const m = e.data, L = live.current;
      if (m.id !== L.id) return;
      L.buf = m.buf;
      L.t = m.t;
      L.e = m.energy;
      if (Number.isNaN(L.e0)) L.e0 = m.energy;
      if (m.ms > 0) L.rate = L.rate * 0.9 + ((m.steps / m.ms) * 1000) * 0.1;
      L.pending = false;
      const n = L.meta.length;
      if (m.steps > 0 && m.buf.length === n * 4) {
        const xy = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) { xy[i * 2] = m.buf[i * 4]; xy[i * 2 + 1] = m.buf[i * 4 + 1]; }
        const r = preset.rotating;
        const ang = r ? Math.atan2(m.buf[r[1] * 4 + 1] - m.buf[r[0] * 4 + 1], m.buf[r[1] * 4] - m.buf[r[0] * 4]) : 0;
        L.trail.push({ xy, ang, ox: r ? m.buf[r[0] * 4] : 0, oy: r ? m.buf[r[0] * 4 + 1] : 0 });
        if (L.trail.length > TRAIL) L.trail.shift();
      }
    };
    load();
    return () => w.terminate();
  }, []);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    load();
    set({ follow: -1, rotating: false });
  }, [p.preset]);

  const request = (steps: number) => {
    const L = live.current;
    if (L.pending || !worker.current) return;
    L.pending = true;
    worker.current.postMessage({ type: 'advance', steps, dt: preset.dt, id: L.id });
  };

  /** World → screen transform for the current camera. */
  const camera = (w: number, h: number) => {
    const L = live.current, n = L.meta.length, b = L.buf;
    const rot = p.rotating && preset.rotating;
    const ang = rot ? Math.atan2(b[rot[1] * 4 + 1] - b[rot[0] * 4 + 1], b[rot[1] * 4] - b[rot[0] * 4]) : 0;
    const ox = rot ? b[rot[0] * 4] : 0, oy = rot ? b[rot[0] * 4 + 1] : 0;
    const tr = (x: number, y: number, a = ang, cx0 = ox, cy0 = oy): [number, number] => {
      if (!rot) return [x, y];
      const dx = x - cx0, dy = y - cy0, c = Math.cos(-a), s = Math.sin(-a);
      return [dx * c - dy * s, dx * s + dy * c];
    };
    let fx = 0, fy = 0;
    if (p.follow >= 0 && p.follow < n && b.length >= n * 4) [fx, fy] = tr(b[p.follow * 4], b[p.follow * 4 + 1]);
    const sc = (Math.min(w, h) / 2 / preset.view) * L.zoom;
    return { tr, fx, fy, sc, rot, X: (x: number) => w / 2 + (x - fx) * sc, Y: (y: number) => h / 2 - (y - fy) * sc };
  };

  const stage = useStage((ctx, w, h, dt) => {
    const c = pal(), L = live.current, n = L.meta.length, b = L.buf, cols = seriesColors(c);
    if (dt > 0) request(Math.round(p.speed));
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    grid(ctx, w, h, 48, alpha(c.line, 0.6));
    if (b.length < n * 4 || !n) return;
    const cam = camera(w, h);
    // Trails
    if (p.trails && L.trail.length > 1) {
      const fol = p.follow >= 0 && p.follow < n ? p.follow : -1;
      for (let i = 0; i < n; i++) {
        const col = L.meta[i].test ? alpha(cols[(L.meta[i].color ?? 0) % 6], 0.35) : cols[(L.meta[i].color ?? i) % 6];
        ctx.strokeStyle = col;
        ctx.lineWidth = L.meta[i].test ? 1 : 1.2;
        ctx.globalAlpha = L.meta[i].test ? 0.5 : 0.75;
        ctx.beginPath();
        for (let k = 0; k < L.trail.length; k++) {
          const s = L.trail[k];
          if (s.xy.length < (i + 1) * 2) continue;
          let [x, y] = cam.tr(s.xy[i * 2], s.xy[i * 2 + 1], s.ang, s.ox, s.oy);
          if (fol >= 0 && s.xy.length >= (fol + 1) * 2) {
            // Trail relative to the followed body, so its neighbours draw their true relative paths.
            const [qx, qy] = cam.tr(s.xy[fol * 2], s.xy[fol * 2 + 1], s.ang, s.ox, s.oy);
            x += cam.fx - qx; y += cam.fy - qy;
          }
          if (k === 0) ctx.moveTo(cam.X(x), cam.Y(y)); else ctx.lineTo(cam.X(x), cam.Y(y));
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // Bodies
    const mMax = Math.max(...L.meta.map((x) => x.m), 1e-12);
    for (let i = 0; i < n; i++) {
      const [x, y] = cam.tr(b[i * 4], b[i * 4 + 1]);
      const px = cam.X(x), py = cam.Y(y), m = L.meta[i];
      const r = m.test ? 1.8 : 2.5 + 5.5 * Math.cbrt(m.m / mMax);
      ctx.fillStyle = cols[(m.color ?? i) % 6];
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
      if (i === p.follow) {
        ctx.strokeStyle = c.tx0;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(px, py, r + 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (m.name && px > -20 && px < w + 20) label(ctx, m.name.toUpperCase(), px + r + 5, py - r - 3, c.tx2, 'left', 9);
    }
    // Aim arrow while placing a body
    const a = aim.current;
    if (a) {
      ctx.strokeStyle = c.warn;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(a.x0, a.y0);
      ctx.lineTo(a.x1, a.y1);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(a.x0, a.y0, 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Scale bar
    const unit = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].find((v) => v * cam.sc > 46) ?? 50;
    ctx.strokeStyle = c.tx2;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(10, h - 12.5); ctx.lineTo(10 + unit * cam.sc, h - 12.5);
    ctx.stroke();
    label(ctx, `${unit} ${preset.units.len}`, 16 + unit * cam.sc, h - 12, c.tx2, 'left', 9);
    if (cam.rot) label(ctx, 'ROTATING FRAME', w - 10, h - 12, c.warn, 'right', 9);
    const t = performance.now();
    if (dt > 0 && t - lastUi.current > 250) { lastUi.current = t; tick((k) => k + 1); }
  }, running);

  const L = live.current, n = L.meta.length, b = L.buf;
  const drift = Number.isFinite(L.e0) && L.e0 !== 0 ? (L.e - L.e0) / Math.abs(L.e0) : 0;
  const massive = L.meta.filter((x) => !x.test).length;
  const fi = p.follow >= 0 && p.follow < n ? p.follow : -1;
  const stat = (i: number) => (b.length >= n * 4 && i < n ? { v: Math.hypot(b[i * 4 + 2], b[i * 4 + 3]), d: Math.hypot(b[i * 4] - b[0], b[i * 4 + 1] - b[1]) } : null);
  const special = p.preset === 'slingshot' ? stat(2) : p.preset === 'sem' && b.length >= 12 ? { v: 0, d: Math.hypot(b[8] - b[4], b[9] - b[5]) } : null;

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!p.adding) return;
    const { x, y } = pointer(e);
    aim.current = { x0: x, y0: y, x1: x, y1: y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!aim.current) return;
    const { x, y } = pointer(e);
    aim.current.x1 = x;
    aim.current.y1 = y;
    if (!running) stage.redraw();
  };
  const onUp = () => {
    const a = aim.current;
    aim.current = null;
    if (!a || !worker.current) return;
    const { w, h } = stage.size.current, cam = camera(w, h);
    if (cam.rot) return;
    const wx = cam.fx + (a.x0 - w / 2) / cam.sc, wy = cam.fy - (a.y0 - h / 2) / cam.sc;
    // Drag length sets speed: one view-radius of drag ≈ circular speed at a third of the view.
    const M = L.meta.reduce((s, x) => s + x.m, 0), R = preset.view / 3;
    const k = Math.sqrt((L.G * M) / R) / (preset.view * cam.sc / L.zoom);
    const fvx = fi >= 0 ? b[fi * 4 + 2] : 0, fvy = fi >= 0 ? b[fi * 4 + 3] : 0;
    const body: Body = { m: p.addMass, x: wx, y: wy, vx: fvx + (a.x1 - a.x0) * k, vy: fvy - (a.y1 - a.y0) * k, color: n % 6, test: p.addMass === 0 };
    L.meta.push(body);
    L.e0 = NaN;
    L.pending = true;
    worker.current.postMessage({ type: 'add', body, id: L.id });
  };
  const zoom = (f: number) => { L.zoom = Math.min(2000, Math.max(0.05, L.zoom * f)); tick((k) => k + 1); if (!running) stage.redraw(); };

  return (
    <SimFrame
      title="N-body gravity"
      code="SIM-02"
      stage={<>
        <canvas ref={stage.ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (aim.current = null)} onWheel={(e) => zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15)} aria-label="Bodies moving under mutual gravity" style={{ cursor: p.adding ? 'crosshair' : 'default' }} />
        <div className="hud"><span>T <b>{L.t.toFixed(L.t < 10 ? 3 : 2)} {preset.units.time}</b></span><span>ZOOM <b>×{+L.zoom.toPrecision(3)}</b></span></div>
        <div className="tools">
          <button className="ibtn" onClick={() => zoom(1.6)} aria-label="Zoom in"><Icon name="plus" /></button>
          <button className="ibtn" onClick={() => zoom(1 / 1.6)} aria-label="Zoom out"><Icon name="minus" /></button>
        </div>
        {failed && <div className="state err" style={{ position: 'absolute', inset: 0 }}><b>Simulation worker unavailable</b><span>{failed}</span></div>}
      </>}
      bar={<>
        <Presets items={PRESETS} value={p.preset} onPick={(id) => { set({ preset: id }); setRunning(true); }} />
        <RunBar running={running} onRun={setRunning} onStep={() => request(Math.round(p.speed))} onReset={load} />
      </>}
      readout={<Readout items={[
        { k: 'Bodies', v: `${massive}${n - massive ? ` + ${n - massive} tracers` : ''}` },
        { k: 'Energy drift', v: `${(drift * 1e6).toFixed(Math.abs(drift) < 1e-4 ? 2 : 0)}`, u: 'ppm', tone: Math.abs(drift) < 1e-4 ? 'ok' : Math.abs(drift) < 1e-2 ? 'warn' : 'crit' },
        { k: 'Time step', v: preset.dt, u: preset.units.time },
        { k: 'Worker speed', v: L.rate > 0 ? Math.round(L.rate).toLocaleString() : '—', u: 'steps/s' },
        ...(p.preset === 'slingshot' && special ? [{ k: 'Probe speed', v: special.v.toFixed(2), u: 'AU/yr', tone: 'ac' as const }, { k: 'Probe from star', v: special.d.toFixed(2), u: 'AU' }] : []),
        ...(p.preset === 'sem' && special ? [{ k: 'Earth–Moon', v: Math.round(special.d * 149597870.7).toLocaleString(), u: 'km', tone: 'ac' as const }] : []),
        ...(fi >= 0 && stat(fi) ? [{ k: `${L.meta[fi].name ?? `Body ${fi + 1}`} speed`, v: stat(fi)!.v.toFixed(3), u: `${preset.units.len}/${preset.units.time}` }] : []),
      ]} />}
      controls={<>
        <p className="lab-hint">{preset.about}</p>
        <Slider label="Steps per frame" value={p.speed} min={1} max={400} log fmt={(v) => String(Math.round(v))} onChange={(v) => set({ speed: Math.round(v) })} />
        <div className="lbl">Camera follows</div>
        <div className="chips">
          <button className={`chip ${fi < 0 ? 'on' : ''}`} onClick={() => set({ follow: -1 })}>Centre</button>
          {L.meta.map((m, i) => (m.test && !m.name ? null : <button key={i} className={`chip ${fi === i ? 'on' : ''}`} onClick={() => set({ follow: i })}>{m.name ?? `Body ${i + 1}`}</button>))}
        </div>
        {p.preset === 'sem' && <button className="btn sm" onClick={() => { set({ follow: 1 }); L.zoom = 180; }}>Follow Earth and zoom to the Moon</button>}
        <Toggle checked={p.trails} onChange={(v) => set({ trails: v })} label="Draw trails" />
        {preset.rotating && <Toggle checked={p.rotating} onChange={(v) => set({ rotating: v })} label="Rotating frame (turn with the planet)" />}
        <div className="lbl">Add a body</div>
        <Toggle checked={p.adding} onChange={(v) => set({ adding: v })} label="Tap the view to place · drag to throw" />
        <Slider label="Mass of new body" value={p.addMass} min={0} max={preset.id === 'figure8' || preset.id === 'cluster' ? 2 : 0.01} step={preset.id === 'figure8' || preset.id === 'cluster' ? 0.05 : 0.0001} fmt={(v) => (v === 0 ? 'tracer' : String(+v.toPrecision(3)))} onChange={(v) => set({ addMass: v })} />
        <p className="lab-hint">Masses are in {preset.units.len === 'AU' ? 'solar masses (Earth ≈ 0.000003, Jupiter ≈ 0.001)' : 'model units'}. A mass of zero is a tracer that feels gravity but does not pull back.</p>
      </>}
      explain={<>
        <p>Every dot pulls on every other dot. With two bodies the paths are simple ellipses; with three or more there is usually no formula — the only way to know is to step forward in time, which is what this does.</p>
        <p><b>Energy drift</b> is the honesty check: total energy should never change, so the readout shows how far the arithmetic has wandered, in parts per million. Close passes are the hard part.</p>
        <p>Try the <b>Lagrange points</b> preset with the rotating frame on, the <b>gravity assist</b> with the camera on the probe, or turn on “add a body” and throw a heavy one through the figure-eight.</p>
      </>}
      model={`Newtonian point masses in a plane. Kick-drift-kick leapfrog (symplectic, 2nd order), fixed step, computed in a Web Worker; pairwise forces O(n²). Small Plummer softening on presets with close passes; no collisions or relativity. Units: ${preset.units.len === 'AU' ? 'AU, years, solar masses (G = 4π²)' : 'dimensionless, G = 1'}.`}
    />
  );
}
