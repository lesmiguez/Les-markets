import { useMemo, useRef, useState } from 'react';
import * as O from '../../core/sim-orbit';
import { landRings } from '../../viz/world';
import { Seg, Toggle } from '../../ui';
import { SimFrame, Slider, RunBar, Presets, Readout, useStage, usePersist, pal, alpha, label, pointer, startRunning, fmtDur } from './kit';

interface P {
  alt: number;
  speed: number;
  fpa: number;
  inc: number;
  argp: number;
  warp: number;
  preset: string;
}
const circ = (alt: number) => +O.circularSpeed(O.RE + alt).toFixed(3);
const PRESETS: { id: string; name: string; p: Partial<P>; plan?: boolean }[] = [
  { id: 'iss', name: 'ISS', p: { alt: 420, speed: circ(420), fpa: 0, inc: 51.6, argp: 0, warp: 300 } },
  { id: 'geo', name: 'Geostationary', p: { alt: 35786, speed: circ(35786), fpa: 0, inc: 0, argp: 0, warp: 5000 } },
  { id: 'molniya', name: 'Molniya', p: { alt: 500, speed: +O.visViva(O.RE + 500, 26562).toFixed(3), fpa: 0, inc: 63.4, argp: 270, warp: 3000 } },
  { id: 'hohmann', name: 'Hohmann LEO→GEO', p: { alt: 300, speed: circ(300), fpa: 0, inc: 0, argp: 0, warp: 1500 }, plan: true },
  { id: 'sub', name: 'Sub-orbital', p: { alt: 200, speed: 7.2, fpa: 4, inc: 28.5, argp: 0, warp: 120 } },
  { id: 'escape', name: 'Escape', p: { alt: 300, speed: 11.2, fpa: 0, inc: 28.5, argp: 0, warp: 1500 } },
];
const INIT: P = { ...(PRESETS[0].p as P), preset: 'iss' };
const VSCALE = 9; // px per km/s for the velocity handle

interface Sim {
  s: [number, number, number, number];
  t: number;
  trail: number[];
  dv: number;
  status: 'flying' | 'reentry' | 'impact' | 'away';
  /** Hohmann autopilot stage: 0 waiting for burn 1, 1 coasting to apogee, 2 done. */
  plan: number;
  view: number;
  log: string[];
}
const initial = (p: P): Sim => {
  const r = O.RE + p.alt, g = (p.fpa * Math.PI) / 180;
  return { s: [r, 0, p.speed * Math.sin(g), p.speed * Math.cos(g)], t: 0, trail: [], dv: 0, status: 'flying', plan: 0, view: 0, log: [] };
};

function burn(sim: Sim, dv: number, note: string) {
  const v = Math.hypot(sim.s[2], sim.s[3]);
  sim.s[2] += (sim.s[2] / v) * dv;
  sim.s[3] += (sim.s[3] / v) * dv;
  sim.dv += Math.abs(dv);
  sim.trail.push(NaN, NaN);
  sim.log.push(`T+${fmtDur(sim.t)}  ${note}  ${dv >= 0 ? '+' : '−'}${Math.abs(dv).toFixed(3)} km/s`);
}

function GroundTrack({ a, e, inc, argp }: { a: number; e: number; inc: number; argp: number }) {
  const land = useMemo(() => landRings.map((r) => 'M' + r.map(([lon, lat]) => `${(lon + 180).toFixed(1)},${(90 - lat).toFixed(1)}`).join('L') + 'Z').join(''), []);
  const T = O.periodOf(a);
  const pts = useMemo(() => O.groundTrack(a, e, inc, argp, T * 3, 540, -60), [a, e, inc, argp, T]);
  let d = '';
  pts.forEach((p, i) => {
    const jump = i > 0 && Math.abs(p.lon - pts[i - 1].lon) > 180;
    d += `${i === 0 || jump ? 'M' : 'L'}${(p.lon + 180).toFixed(1)},${(90 - p.lat).toFixed(1)}`;
  });
  return (
    <svg viewBox="0 0 360 180" style={{ width: '100%', display: 'block', background: 'var(--bg0)', border: '1px solid var(--line)' }} role="img" aria-label="Ground track over three orbits">
      <path d={land} fill="var(--bg3)" stroke="var(--line2)" strokeWidth="0.3" />
      <line x1="0" x2="360" y1="90" y2="90" stroke="var(--line2)" strokeWidth="0.4" strokeDasharray="2 3" />
      <path d={d} fill="none" stroke="var(--ac)" strokeWidth="0.9" />
      <circle cx={pts[0].lon + 180} cy={90 - pts[0].lat} r="2.4" fill="var(--warn)" />
    </svg>
  );
}

export default function Orbit() {
  const [p, set, reset] = usePersist<P>('orbit', INIT);
  const [running, setRunning] = useState(startRunning);
  const [burnDv, setBurnDv] = useState(0.1);
  const [frame, setFrame] = useState<'fit' | 'leo'>('fit');
  const [showVec, setShowVec] = useState(true);
  const sim = useRef<Sim>(initial(p));
  const key = useRef('');
  const [, tick] = useState(0);
  const drag = useRef(false);
  const lastUi = useRef(0);
  const k = `${p.alt}|${p.speed}|${p.fpa}|${p.preset}`;
  if (key.current !== k) {
    key.current = k;
    sim.current = initial(p);
  }
  const planned = PRESETS.find((x) => x.id === p.preset)?.plan;
  const el0 = O.elements(O.RE + p.alt, p.speed, (p.fpa * Math.PI) / 180);

  const advance = (simDt: number) => {
    const m = sim.current;
    if (m.status !== 'flying') return;
    let left = simDt, guard = 0;
    while (left > 1e-9 && guard++ < 600) {
      const r = Math.hypot(m.s[0], m.s[1]);
      const h = Math.min(left, 0.004 * Math.sqrt((r * r * r) / O.MU) * 2 * Math.PI);
      const prevVr = m.s[0] * m.s[2] + m.s[1] * m.s[3];
      m.s = O.rk4(m.s, h);
      m.t += h;
      left -= h;
      const r2 = Math.hypot(m.s[0], m.s[1]);
      if (planned && m.plan === 1 && prevVr > 0 && m.s[0] * m.s[2] + m.s[1] * m.s[3] <= 0) {
        // Apogee of the transfer ellipse: circularise.
        burn(m, O.circularSpeed(r2) - Math.hypot(m.s[2], m.s[3]), 'Burn 2 · circularise');
        m.plan = 2;
      }
      if (r2 <= O.RE) { m.status = 'impact'; break; }
      if (r2 <= O.RE + O.REENTRY_ALT && m.s[0] * m.s[2] + m.s[1] * m.s[3] < 0) { m.status = 'reentry'; break; }
      if (r2 > 2.5e6) { m.status = 'away'; break; }
    }
    const tr = m.trail;
    const n = tr.length;
    if (n < 2 || Number.isNaN(tr[n - 2]) || Math.hypot(tr[n - 2] - m.s[0], tr[n - 1] - m.s[1]) > Math.hypot(m.s[0], m.s[1]) * 0.012) {
      tr.push(m.s[0], m.s[1]);
      if (tr.length > 6000) tr.splice(0, 2);
    }
  };

  const stage = useStage((ctx, w, h, dt) => {
    const c = pal(), m = sim.current;
    if (dt > 0) advance(dt * p.warp);
    const now = O.fromState(m.s[0], m.s[1], m.s[2], m.s[3]);
    const rNow = Math.hypot(m.s[0], m.s[1]);
    // View: fit the whole orbit, or stay close to Earth.
    const extent = frame === 'leo' ? O.RE * 1.45 : Math.min(Math.max(now.bound ? now.ra : rNow * 2.2, rNow, O.RE + p.alt) * 1.18, 450000);
    m.view = m.view ? m.view + (extent - m.view) * (dt > 0 ? Math.min(1, dt * 3) : 1) : extent;
    const cx = w / 2, cy = h / 2, sc = Math.min(w, h) / 2 / m.view;
    const X = (x: number) => cx + x * sc, Y = (y: number) => cy - y * sc;
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);

    // Distance rings
    ctx.lineWidth = 1;
    for (const [rr, name] of [[O.RE + 2000, 'LEO limit 2,000 km'], [42164, 'GEO 35,786 km'], [384400, 'Moon distance']] as [number, string][]) {
      if (rr * sc < 24 || rr * sc > Math.hypot(w, h)) continue;
      ctx.strokeStyle = c.line2;
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, rr * sc, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      label(ctx, name, cx + rr * sc * 0.7071 + 4, cy + rr * sc * 0.7071 + 4, c.tx3, 'left', 9);
    }
    // Predicted conic from the current state (dashed)
    if (m.status === 'flying') {
      ctx.strokeStyle = alpha(c.ac, 0.45);
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      const dir = m.s[0] * m.s[3] - m.s[1] * m.s[2] >= 0 ? 1 : -1;
      const lim = now.e >= 1 ? Math.acos(-1 / now.e) - 0.02 : Math.PI;
      let pen = false;
      for (let i = 0; i <= 360; i++) {
        const nu = -lim + (2 * lim * i) / 360;
        const r = now.p / (1 + now.e * Math.cos(nu));
        if (r < 0 || r > m.view * 3) { pen = false; continue; }
        const th = now.argp + dir * nu;
        const px = X(r * Math.cos(th)), py = Y(r * Math.sin(th));
        if (pen) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        pen = true;
      }
      ctx.stroke();
      ctx.setLineDash([]);
      // Apsides
      if (now.e > 0.002) {
        const mark = (r: number, th: number, text: string) => {
          if (!Number.isFinite(r) || r > m.view * 3) return;
          const px = X(r * Math.cos(th)), py = Y(r * Math.sin(th));
          ctx.fillStyle = c.tx1;
          ctx.fillRect(px - 2, py - 2, 4, 4);
          label(ctx, text, px + 6, py - 8, c.tx2, 'left', 9);
        };
        mark(now.rp, now.argp, `Pe ${Math.round(now.rp - O.RE).toLocaleString()} km`);
        if (now.bound) mark(now.ra, now.argp + Math.PI, `Ap ${Math.round(now.ra - O.RE).toLocaleString()} km`);
      }
    }
    // Earth, to scale
    const er = O.RE * sc;
    ctx.fillStyle = alpha(c.blue, 0.1);
    ctx.beginPath();
    ctx.arc(cx, cy, (O.RE + O.REENTRY_ALT) * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c.bg3;
    ctx.strokeStyle = c.blue;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, er, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Rotating meridian so the planet visibly turns at the right rate
    if (er > 14) {
      const th = (2 * Math.PI * m.t) / O.SIDEREAL_DAY;
      ctx.strokeStyle = alpha(c.blue, 0.5);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let q = 0; q < 4; q++) {
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + er * Math.cos(th + (q * Math.PI) / 2), cy - er * Math.sin(th + (q * Math.PI) / 2));
      }
      ctx.stroke();
      label(ctx, 'EARTH', cx, cy + er + 10, c.tx3, 'center', 9);
    }
    // Trail
    ctx.strokeStyle = c.ac;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < m.trail.length; i += 2) {
      if (Number.isNaN(m.trail[i])) { pen = false; continue; }
      if (pen) ctx.lineTo(X(m.trail[i]), Y(m.trail[i + 1])); else ctx.moveTo(X(m.trail[i]), Y(m.trail[i + 1]));
      pen = true;
    }
    if (pen) ctx.lineTo(X(m.s[0]), Y(m.s[1]));
    ctx.stroke();
    // Launch point and velocity handle
    const lx = X(O.RE + p.alt), ly = Y(0);
    if (showVec && m.t === 0) {
      const g = (p.fpa * Math.PI) / 180;
      const tx = lx + p.speed * Math.sin(g) * VSCALE, ty = ly - p.speed * Math.cos(g) * VSCALE;
      ctx.strokeStyle = c.warn;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.fillStyle = c.bg0;
      ctx.beginPath();
      ctx.arc(tx, ty, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      label(ctx, `${p.speed.toFixed(2)} km/s`, tx + 11, ty, c.warn, 'left', 10);
    }
    // Satellite
    const sx = X(m.s[0]), sy = Y(m.s[1]);
    ctx.fillStyle = m.status === 'flying' ? c.tx0 : c.crit;
    ctx.beginPath();
    ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = alpha(c.ac, 0.6);
    ctx.beginPath();
    ctx.arc(sx, sy, 8, 0, Math.PI * 2);
    ctx.stroke();
    // Scale bar
    const nice = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000].find((v) => v * sc > 50) ?? 200000;
    ctx.strokeStyle = c.tx2;
    ctx.beginPath();
    ctx.moveTo(10, h - 12.5); ctx.lineTo(10 + nice * sc, h - 12.5);
    ctx.moveTo(10.5, h - 16); ctx.lineTo(10.5, h - 9);
    ctx.moveTo(10.5 + Math.round(nice * sc), h - 16); ctx.lineTo(10.5 + Math.round(nice * sc), h - 9);
    ctx.stroke();
    label(ctx, `${nice.toLocaleString()} km`, 16 + nice * sc, h - 12, c.tx2, 'left', 9);
    if (m.status !== 'flying') label(ctx, m.status === 'away' ? 'LEFT THE EARTH SYSTEM' : m.status === 'impact' ? 'IMPACT' : 'RE-ENTRY — ATMOSPHERE', w / 2, 20, c.crit, 'center', 11);

    const t = performance.now();
    if (dt > 0 && t - lastUi.current > 200) { lastUi.current = t; tick((n) => n + 1); }
  }, running);

  const m = sim.current;
  const now = O.fromState(m.s[0], m.s[1], m.s[2], m.s[3]);
  const rNow = Math.hypot(m.s[0], m.s[1]);
  const hoh = O.hohmann(O.RE + 300, 42164);
  const kind = !now.bound ? { t: 'Escape trajectory', tone: 'warn' as const } : now.reenters ? { t: 'Sub-orbital — re-enters', tone: 'crit' as const } : { t: now.e < 0.01 ? 'Circular orbit' : 'Elliptical orbit', tone: 'ok' as const };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!showVec || m.t !== 0) return;
    const { x, y } = pointer(e), { w, h } = stage.size.current;
    const sc = Math.min(w, h) / 2 / (m.view || 1), g = (p.fpa * Math.PI) / 180;
    const lx = w / 2 + (O.RE + p.alt) * sc, ly = h / 2;
    if (Math.hypot(x - (lx + p.speed * Math.sin(g) * VSCALE), y - (ly - p.speed * Math.cos(g) * VSCALE)) < 26) {
      drag.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drag.current) return;
    const { x, y } = pointer(e), { w, h } = stage.size.current;
    const sc = Math.min(w, h) / 2 / (m.view || 1);
    const dx = (x - (w / 2 + (O.RE + p.alt) * sc)) / VSCALE, dy = (h / 2 - y) / VSCALE;
    const speed = Math.min(13, Math.max(0.5, Math.hypot(dx, dy)));
    set({ speed: +speed.toFixed(2), fpa: Math.round(Math.max(-60, Math.min(60, (Math.atan2(dx, dy) * 180) / Math.PI))), preset: 'custom' });
  };

  return (
    <SimFrame
      title="Orbital mechanics"
      code="SIM-01"
      stage={<>
        <canvas ref={stage.ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag.current = false)} onPointerCancel={() => (drag.current = false)} aria-label="Orbit view: Earth to scale with the spacecraft path" />
        <div className="hud"><span>T+ <b>{fmtDur(m.t)}</b></span><span>WARP <b>×{p.warp.toLocaleString()}</b></span></div>
      </>}
      bar={<>
        <Presets items={PRESETS} value={p.preset} onPick={(id) => { const pr = PRESETS.find((x) => x.id === id)!; set({ ...pr.p, preset: id }); setFrame('fit'); setRunning(true); }} />
        <RunBar running={running} onRun={setRunning} onStep={() => { advance(p.warp / 30); tick((n) => n + 1); }} onReset={() => { sim.current = initial(p); tick((n) => n + 1); }}>
          {planned && m.plan === 0 && <button className="btn pri" onClick={() => { burn(m, hoh.dv1, 'Burn 1 · raise apogee'); m.plan = 1; setRunning(true); }}>Burn 1 · +{hoh.dv1.toFixed(2)} km/s</button>}
          {planned && m.plan === 1 && <span className="tag ac">Coasting to apogee — burn 2 fires automatically</span>}
          {planned && m.plan === 2 && <span className="tag ok">Transfer complete</span>}
        </RunBar>
      </>}
      readout={<>
        <Readout items={[
          { k: 'Trajectory', v: kind.t, tone: kind.tone, span: true },
          { k: 'Altitude now', v: Math.round(rNow - O.RE).toLocaleString(), u: 'km' },
          { k: 'Speed now', v: Math.hypot(m.s[2], m.s[3]).toFixed(3), u: 'km/s' },
          { k: 'Period', v: fmtDur(now.period) },
          { k: 'Apogee alt', v: now.bound ? Math.round(now.ra - O.RE).toLocaleString() : '∞', u: now.bound ? 'km' : '' },
          { k: 'Perigee alt', v: Math.round(now.rp - O.RE).toLocaleString(), u: 'km', tone: now.reenters ? 'crit' : undefined },
          { k: 'Eccentricity', v: now.e.toFixed(4) },
          { k: 'Δv spent', v: m.dv.toFixed(3), u: 'km/s' },
        ]} />
        {m.log.length > 0 && <pre className="src" style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>{m.log.join('\n')}</pre>}
        {now.bound && !now.reenters && (
          <div style={{ marginTop: 10 }}>
            <div className="lbl" style={{ marginBottom: 4 }}>Ground track · next 3 orbits · inclination {p.inc}°</div>
            <GroundTrack a={now.a} e={Math.min(now.e, 0.95)} inc={p.inc} argp={p.argp} />
          </div>
        )}
      </>}
      controls={<>
        <Slider label="Starting altitude" value={p.alt} min={150} max={40000} log unit="km" fmt={(v) => Math.round(v).toLocaleString()} onChange={(v) => set({ alt: Math.round(v), preset: 'custom' })} />
        <Slider label="Starting speed" value={p.speed} min={0.5} max={13} step={0.01} unit="km/s" onChange={(v) => set({ speed: +v.toFixed(2), preset: 'custom' })} />
        <p className="lab-hint">At this altitude: circular {O.circularSpeed(O.RE + p.alt).toFixed(2)} km/s · escape {O.escapeSpeed(O.RE + p.alt).toFixed(2)} km/s. {el0.bound ? '' : 'This start is faster than escape speed.'}</p>
        <div className="row wrap">
          <button className="btn sm" onClick={() => set({ speed: circ(p.alt), fpa: 0, preset: 'custom' })}>Set circular speed</button>
          <button className="btn sm" onClick={() => set({ speed: +O.escapeSpeed(O.RE + p.alt).toFixed(2), fpa: 0, preset: 'custom' })}>Set escape speed</button>
        </div>
        <Slider label="Flight-path angle" value={p.fpa} min={-60} max={60} unit="°" onChange={(v) => set({ fpa: v, preset: 'custom' })} />
        <Slider label="Time warp" value={p.warp} min={1} max={20000} log unit="×" fmt={(v) => Math.round(v).toLocaleString()} onChange={(v) => set({ warp: Math.round(v) })} />
        <div className="lbl">Engine burn (along the direction of travel)</div>
        <Slider label="Burn size" value={burnDv} min={0.01} max={3} log unit="km/s" fmt={(v) => v.toFixed(2)} onChange={setBurnDv} />
        <div className="row wrap">
          <button className="btn" onClick={() => { burn(m, burnDv, 'Prograde burn'); tick((n) => n + 1); }} disabled={m.status !== 'flying'}>Speed up</button>
          <button className="btn" onClick={() => { burn(m, -burnDv, 'Retrograde burn'); tick((n) => n + 1); }} disabled={m.status !== 'flying'}>Slow down</button>
        </div>
        <div className="lbl">Ground track</div>
        <Slider label="Inclination" value={p.inc} min={0} max={180} step={0.1} unit="°" onChange={(v) => set({ inc: +v.toFixed(1) })} />
        <Slider label="Argument of perigee" value={p.argp} min={0} max={359} unit="°" onChange={(v) => set({ argp: v })} />
        <div className="lbl">View</div>
        <Seg value={frame} onChange={setFrame} options={[{ v: 'fit', l: 'Fit orbit' }, { v: 'leo', l: 'Near Earth' }]} label="View" />
        <Toggle checked={showVec} onChange={setShowVec} label="Show launch velocity handle" />
        <button className="btn sm" onClick={reset}>Restore defaults</button>
      </>}
      explain={<>
        <p><b>Earth is drawn to scale.</b> The white dot is a spacecraft; the solid line is where it has been and the dashed line is where gravity will take it if nothing changes.</p>
        <p>An orbit is falling around the planet and missing. Too slow and the path dips into the atmosphere; fast enough and it closes into an ellipse; above escape speed it never comes back.</p>
        <p>Press Reset, then <b>drag the orange handle</b> to aim and size the starting velocity. While flying, use the burn buttons: speeding up at the low point raises the high point on the far side — that is how the Hohmann preset climbs from low orbit to geostationary in two burns ({hoh.dv1.toFixed(2)} + {hoh.dv2.toFixed(2)} = {hoh.total.toFixed(2)} km/s, {(hoh.tof / 3600).toFixed(1)} h coast).</p>
      </>}
      model={`Two-body Newtonian gravity, point-mass Earth (μ = 398,600.4418 km³/s², R = 6,378.137 km). RK4 integration with step ≤ 0.4 % of the local orbital period. No atmosphere, oblateness (J2), Moon or Sun; "re-entry" is flagged when a descending path crosses ${O.REENTRY_ALT} km. Ground track assumes perigee at t = 0 and a sidereal day of 86,164 s.`}
    />
  );
}
