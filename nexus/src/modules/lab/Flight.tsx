import { useEffect, useMemo, useRef, useState } from 'react';
import * as F from '../../core/sim-flight';
import { SimFrame, Slider, Presets, Readout, RunBar, useStage, usePersist, startRunning, pal, alpha, label, plot, axes, path, fmtDur } from './kit';

interface P {
  frame: number;
  h0: number;
  trim: number;
  launch: number;
  wind: number;
}
const INIT: P = { frame: 0, h0: 1500, trim: 1, launch: 1, wind: 0 };
const PLAY_SECONDS = 24;

export default function Flight() {
  const [p, set, reset] = usePersist<P>('flight', INIT);
  const [running, setRunning] = useState(startRunning);
  const [, bump] = useState(0);
  const a = F.AIRFRAMES[p.frame] ?? F.AIRFRAMES[0];
  const air = F.isa(p.h0);
  const bg = F.bestGlide(a);
  const vbg = F.speedForCl(a, bg.cl, air.rho);
  const vs = F.stallSpeed(a, air.rho);
  const vTrim = Math.max(vs, vbg * p.trim);
  const cl = Math.min(a.clMax, (2 * a.massKg * F.G0) / (air.rho * a.wingAreaM2 * vTrim * vTrim));
  const stf = useMemo(() => F.speedToFly(a, air.rho, p.wind), [a, air.rho, p.wind]);
  const ms = useMemo(() => F.minSink(a, air.rho), [a, air.rho]);

  // The whole flight is integrated up front; the animation just plays it back.
  const traj = useMemo(() => {
    const dt = 0.2;
    const sink0 = F.sinkRate(a, vTrim, air.rho);
    let s: F.FlightState = { t: 0, x: 0, h: p.h0, v: vTrim * p.launch, gamma: -Math.asin(Math.min(0.9, sink0 / vTrim)) };
    const t = [0], x = [0], h = [p.h0], v = [s.v];
    for (let i = 0; i < 60000 && s.h > 0; i++) {
      s = F.stepFlight(a, s, cl, dt, p.wind);
      if (!Number.isFinite(s.v) || s.v < 1) break;
      t.push(s.t); x.push(s.x / 1000); h.push(Math.max(0, s.h)); v.push(s.v);
    }
    return { t, x, h, v, T: s.t, range: s.x / 1000, landed: s.h <= 0 };
  }, [a, p.h0, vTrim, p.launch, p.wind, cl, air.rho]);
  const clock = useRef(0);
  useEffect(() => { clock.current = 0; }, [traj]);

  const polar = useMemo(() => {
    const vs2: number[] = [], sink: number[] = [];
    for (let v = vs; v <= vs * 2.8; v += vs / 60) { vs2.push(v); sink.push(-F.sinkRate(a, v, air.rho)); }
    return { v: vs2, sink };
  }, [a, air.rho, vs]);

  const stage = useStage((ctx, w, h, dt) => {
    const c = pal();
    clock.current = Math.min(traj.T, clock.current + (dt * traj.T) / PLAY_SECONDS);
    if (dt > 0 && clock.current >= traj.T) queueMicrotask(() => setRunning(false));
    const idx = Math.min(traj.t.length - 1, Math.floor((clock.current / traj.T) * (traj.t.length - 1)));
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    const padL = 42, padR = 12, pw = w - padL - padR;
    // ---------- flight path ----------
    const top = 24, ph = Math.max(80, (h - 54) * 0.55 - 12);
    const xmin = Math.min(0, ...traj.x), xmax = Math.max(0.5, ...traj.x) * 1.04;
    const q = plot(padL, top, pw, ph, [xmin, xmax], [0, p.h0 * 1.12]);
    axes(ctx, q, { xl: 'distance over ground km', yl: 'altitude m', xt: 6, yt: 3 });
    // Still-air best glide reference
    ctx.strokeStyle = alpha(c.tx2, 0.6); ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(q.x(0), q.y(p.h0)); ctx.lineTo(q.x((p.h0 * bg.ld) / 1000), q.y(0)); ctx.stroke();
    ctx.setLineDash([]);
    // Ground
    ctx.fillStyle = c.bg3;
    ctx.fillRect(q.x0, q.y0 + q.h - 2, q.w, 2);
    path(ctx, q, traj.x, traj.h, alpha(c.ac, 0.35), 1.2);
    path(ctx, q, traj.x.slice(0, idx + 1), traj.h.slice(0, idx + 1), c.ac, 2);
    // Aircraft marker pointing along the path
    const ax = q.x(traj.x[idx]), ay = q.y(traj.h[idx]);
    const j = Math.max(1, idx);
    const ang = Math.atan2(q.y(traj.h[j]) - q.y(traj.h[j - 1]), q.x(traj.x[j]) - q.x(traj.x[j - 1]) || 1e-6);
    ctx.save();
    ctx.translate(ax, ay); ctx.rotate(ang);
    ctx.fillStyle = c.tx0;
    ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-6, -4); ctx.lineTo(-3, 0); ctx.lineTo(-6, 4); ctx.closePath(); ctx.fill();
    ctx.restore();
    if (p.wind) {
      const dir = p.wind > 0 ? -1 : 1, wx = q.x0 + q.w - 70, wy = q.y0 + 14;
      label(ctx, `${p.wind > 0 ? 'HEADWIND' : 'TAILWIND'} ${Math.abs(p.wind)} m/s`, wx + 60, wy, c.blue, 'right', 9);
      ctx.strokeStyle = c.blue; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(wx - 34 - 10 * dir, wy); ctx.lineTo(wx - 34 + 10 * dir, wy); ctx.lineTo(wx - 34 + 5 * dir, wy - 4); ctx.moveTo(wx - 34 + 10 * dir, wy); ctx.lineTo(wx - 34 + 5 * dir, wy + 4); ctx.stroke();
    }
    label(ctx, 'FLIGHT PATH · dashed: best glide in still air', padL, 12, c.tx2, 'left', 9);
    // Inset: the first few phugoid cycles, magnified, when the release speed is off trim
    if (Math.abs(p.launch - 1) > 0.02 && pw > 250) {
      const tEnd = Math.min(traj.T, 6 * F.phugoidPeriod(vTrim));
      const nI = Math.max(2, traj.t.findIndex((t) => t >= tEnd) + 1 || traj.t.length);
      const ts = traj.t.slice(0, nI), hs = traj.h.slice(0, nI);
      const iw = Math.min(250, pw * 0.42), ih = Math.min(96, ph * 0.5), ix = q.x0 + q.w - iw - 8, iy = q.y0 + (p.wind ? 26 : 8);
      ctx.fillStyle = alpha(c.bg1, 0.92);
      ctx.fillRect(ix - 30, iy, iw + 34, ih + 16);
      const lo = Math.min(...hs), hiH = Math.max(...hs);
      const z = plot(ix, iy + 12, iw, ih - 12, [0, tEnd], [lo - (hiH - lo) * 0.08, hiH + (hiH - lo) * 0.08 + 1]);
      axes(ctx, z, { xt: 3, yt: 2, yf: (v) => v.toFixed(0), xf: (v) => `${v}s` });
      path(ctx, z, ts, hs, c.ac, 1.5);
      if (traj.t[idx] <= tEnd) { ctx.fillStyle = c.tx0; ctx.beginPath(); ctx.arc(z.x(traj.t[idx]), z.y(traj.h[idx]), 3, 0, 7); ctx.fill(); }
      label(ctx, 'PHUGOID · first cycles, altitude m', ix, iy + 5, c.tx1, 'left', 9);
    }
    // ---------- glide polar ----------
    const t2 = top + ph + 42, h2 = h - t2 - 24;
    if (h2 > 44) {
      const vmax = polar.v[polar.v.length - 1], smin = polar.sink[polar.sink.length - 1];
      const r = plot(padL, t2, pw, h2, [Math.min(0, p.wind), vmax], [smin, 0]);
      axes(ctx, r, { xl: 'airspeed m/s', yl: 'sink m/s', xt: 6, yt: 3, yf: (v) => String(-v) });
      path(ctx, r, polar.v, polar.sink, c.warn, 2);
      // Tangent from the wind point: touches the polar at the speed that goes furthest over the ground
      const sy = -F.sinkRate(a, stf.v, air.rho);
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x0, r.y0, r.w, r.h); ctx.clip();
      ctx.strokeStyle = c.ok; ctx.lineWidth = 1;
      const slope = sy / (stf.v - p.wind);
      ctx.beginPath(); ctx.moveTo(r.x(p.wind), r.y(0)); ctx.lineTo(r.x(vmax), r.y(slope * (vmax - p.wind))); ctx.stroke();
      ctx.restore();
      const dot = (v: number, color: string, text: string, dy: number, left = false) => {
        const y = -F.sinkRate(a, v, air.rho);
        if (v > vmax || y < smin) return;
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(r.x(v), r.y(y), 3.5, 0, 7); ctx.fill();
        label(ctx, text, left ? r.x(v) - 6 : Math.min(r.x0 + r.w - 30, r.x(v) + 6), r.y(y) + dy, color, left ? 'right' : 'left', 9);
      };
      dot(ms.v, c.blue, 'MIN SINK', 12, true);
      dot(stf.v, c.ok, 'GOES FURTHEST', 11);
      dot(vTrim, c.ac, 'YOUR TRIM', -9);
      // Stall boundary
      ctx.fillStyle = alpha(c.crit, 0.12);
      ctx.fillRect(r.x0, r.y0, Math.max(0, r.x(vs) - r.x0), r.h);
      label(ctx, 'STALL', r.x(vs) - 4, r.y0 + r.h - 8, c.crit, 'right', 9);
      label(ctx, 'GLIDE POLAR · how fast it sinks at each airspeed', padL, t2 - 10, c.tx2, 'left', 9);
    }
    if (dt > 0 && idx % 6 === 0) queueMicrotask(() => bump((n) => (n + 1) % 1e6));
  }, running);

  const idx = Math.min(traj.t.length - 1, Math.floor((clock.current / traj.T) * (traj.t.length - 1)));
  const trimLd = vTrim / F.sinkRate(a, vTrim, air.rho);
  const restart = () => { clock.current = 0; setRunning(true); };
  const vmin = Math.min(...traj.v), vmaxT = Math.max(...traj.v);

  return (
    <SimFrame
      title="Glide & flight"
      code="SIM-06"
      stage={<canvas ref={stage.ref} role="img" aria-label={`Glide from ${p.h0} metres. Range ${traj.range.toFixed(1)} kilometres in ${fmtDur(traj.T)}.`} />}
      bar={
        <>
          <RunBar running={running} onRun={(r) => { if (r && clock.current >= traj.T) clock.current = 0; setRunning(r); }} onStep={() => { clock.current = Math.min(traj.T, clock.current + traj.T / 100); bump((n) => n + 1); }} onReset={() => { clock.current = 0; setRunning(false); bump((n) => n + 1); }}>
            <span className="lab-hint num">T+ {fmtDur(clock.current)} · ×{(traj.T / PLAY_SECONDS).toFixed(0)}</span>
          </RunBar>
          <Presets items={F.AIRFRAMES.map((f, i) => ({ id: String(i), name: f.name }))} value={String(p.frame)} onPick={(id) => { set({ frame: +id, h0: [1500, 2500, 10000, 1000, 12000][+id] ?? 1500 }); restart(); }} />
        </>
      }
      readout={
        <Readout
          items={[
            { k: 'Altitude', v: traj.h[idx].toFixed(0), u: 'm', tone: 'ac' },
            { k: 'Airspeed', v: traj.v[idx].toFixed(1), u: `m/s · ${(traj.v[idx] * 1.94384).toFixed(0)} kt` },
            { k: 'Range this flight', v: traj.range.toFixed(1), u: 'km', tone: 'ok' },
            { k: 'Time aloft', v: fmtDur(traj.T) },
            { k: 'Best glide ratio', v: `${bg.ld.toFixed(1)} : 1` },
            { k: 'Your trim glide', v: `${trimLd.toFixed(1)} : 1`, tone: trimLd < bg.ld * 0.9 ? 'warn' : undefined },
            { k: 'Best-glide speed', v: vbg.toFixed(1), u: 'm/s' },
            { k: 'Goes furthest at', v: stf.v.toFixed(1), u: 'm/s', tone: 'ok' },
            { k: 'Min sink', v: ms.sink.toFixed(2), u: `m/s at ${ms.v.toFixed(0)}` },
            { k: 'Stall speed', v: vs.toFixed(1), u: 'm/s', tone: 'crit' },
            { k: 'Phugoid period', v: F.phugoidPeriod(vTrim).toFixed(1), u: 's' },
            { k: 'Speed swing', v: `${vmin.toFixed(0)}–${vmaxT.toFixed(0)}`, u: 'm/s' },
          ]}
        />
      }
      controls={
        <>
          <Slider label="Release altitude" value={p.h0} min={100} max={12000} log unit="m" onChange={(h0) => set({ h0: Math.round(h0) })} />
          <Slider label="Trim speed (× best-glide speed)" value={p.trim} min={0.6} max={2} step={0.01} onChange={(trim) => set({ trim })} fmt={(v) => `${v.toFixed(2)} × · ${vTrim.toFixed(0)} m/s`} />
          <Slider label="Release speed (× trim speed)" value={p.launch} min={0.6} max={1.6} step={0.01} onChange={(launch) => set({ launch })} fmt={(v) => `${v.toFixed(2)} ×`} />
          <Slider label="Wind (+ headwind, − tailwind)" value={p.wind} min={-30} max={30} unit="m/s" onChange={(wind) => set({ wind })} />
          <div className="lab-run">
            <button className="btn" onClick={() => set({ trim: stf.v / vbg })}>Fly the furthest-distance speed</button>
            <button className="btn" onClick={() => { set({ launch: 1.4 }); restart(); }}>Show phugoid</button>
            <button className="btn" onClick={() => { reset(); restart(); }}>Reset all</button>
          </div>
          <p className="lab-hint">Air at release: {air.rho.toFixed(3)} kg/m³, {(air.T - 273.15).toFixed(1)} °C (standard atmosphere). Thinner air means every speed on the polar is faster, but the glide ratio stays the same.</p>
        </>
      }
      explain={
        <>
          <p>An aircraft with no engine trades height for distance. The <b>top chart</b> is its path from the side. The <b>bottom chart</b> is its polar: how fast it sinks at each airspeed.</p>
          <p>Fly too slow and it mushes down; too fast and drag eats the height. The green line from the wind point just touches the polar at the speed that covers the most ground. Add a headwind and that speed moves faster.</p>
          <p>Release it faster or slower than its trim speed and it porpoises: it climbs, slows, dives, speeds up. That slow swap between height and speed is the <b>phugoid</b>.</p>
        </>
      }
      model="Point mass, longitudinal only: dV/dt = −D/m − g·sinγ, dγ/dt = (L/m − g·cosγ)/V, RK4 at 0.2 s. Lift coefficient held fixed (stick still). Drag polar C_D = C_D0 + C_L²/(π·AR·e). ICAO standard atmosphere to 20 km. Steady uniform wind shifts the ground track only. Phugoid period shown is Lanchester's T = π√2·V/g. Airframe numbers are representative round values, not a specific aircraft. No stall break, flaps, ground effect or pilot."
    />
  );
}
