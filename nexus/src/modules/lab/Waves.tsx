import { useEffect, useRef, useState } from 'react';
import { Seg } from '../../ui';
import { SimFrame, Slider, Presets, Readout, RunBar, useStage, usePersist, startRunning, pal, alpha, label, pointer } from './kit';

/**
 * Ripple tank: the 2-D wave equation on a grid, 1 cm cells.
 * u_tt = c²∇²u, explicit leapfrog (FDTD), Courant number 0.5, absorbing sponge at the edges.
 */
interface P {
  mode: 'one' | 'two' | 'slit2' | 'slit1' | 'corner';
  lambda: number;
  sep: number;
  gap: number;
  phase: number;
  show: 'wave' | 'power';
}
const INIT: P = { mode: 'two', lambda: 12, sep: 40, gap: 6, phase: 0, show: 'wave' };
const MODES: { id: P['mode']; name: string }[] = [
  { id: 'two', name: 'Two sources' },
  { id: 'slit2', name: 'Double slit' },
  { id: 'slit1', name: 'Single slit' },
  { id: 'one', name: 'One source' },
  { id: 'corner', name: 'Around a wall' },
];
const SPEED = 0.25; // m/s, typical for shallow-water ripples
const CELL = 0.01; // m
const COURANT = 0.5;
const DT = (COURANT * CELL) / SPEED; // 0.02 s
const GW = 180;
const SPONGE = 14;
const hexRgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex.trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [128, 128, 128];
};

interface Tank { w: number; h: number; u: Float32Array; v: Float32Array; pw: Float32Array; wall: Uint8Array; damp: Float32Array; src: { i: number; ph: number }[]; line: boolean; t: number; n: number; extra: { x: number; y: number }[] }

function build(p: P, h: number, extra: { x: number; y: number }[]): Tank {
  const w = GW, N = w * h;
  const k: Tank = { w, h, u: new Float32Array(N), v: new Float32Array(N), pw: new Float32Array(N), wall: new Uint8Array(N), damp: new Float32Array(N), src: [], line: false, t: 0, n: 0, extra };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.min(x, y, w - 1 - x, h - 1 - y);
      k.damp[y * w + x] = d < SPONGE ? 0.22 * ((SPONGE - d) / SPONGE) ** 2 : 0;
    }
  const cy = Math.floor(h / 2);
  const bx = Math.floor(w * 0.3);
  if (p.mode === 'one') k.src.push({ i: cy * w + Math.floor(w * 0.3), ph: 0 });
  if (p.mode === 'two') {
    const x = Math.floor(w * 0.25), d = Math.round(p.sep / 2);
    k.src.push({ i: (cy - d) * w + x, ph: 0 }, { i: (cy + d) * w + x, ph: p.phase * (Math.PI / 180) });
  }
  if (p.mode === 'slit1' || p.mode === 'slit2' || p.mode === 'corner') {
    k.line = true;
    for (let y = 0; y < h; y++) {
      let open: boolean;
      const g = p.gap / 2;
      if (p.mode === 'slit1') open = Math.abs(y - cy) < g;
      else if (p.mode === 'slit2') open = Math.abs(y - (cy - p.sep / 2)) < g || Math.abs(y - (cy + p.sep / 2)) < g;
      else open = y < cy;
      if (!open) for (let x = bx; x < bx + 2; x++) k.wall[y * w + x] = 1;
    }
  }
  for (const e of extra) k.src.push({ i: Math.min(h - 2, Math.max(1, e.y)) * w + Math.min(w - 2, Math.max(1, e.x)), ph: 0 });
  return k;
}

function step(k: Tank, omega: number) {
  const { w, h, u, v, wall, damp } = k;
  const c2 = COURANT * COURANT;
  // v holds the previous field and is overwritten with the next one.
  for (let y = 1; y < h - 1; y++) {
    let i = y * w + 1;
    for (let x = 1; x < w - 1; x++, i++) {
      if (wall[i]) { v[i] = 0; continue; }
      const g = damp[i];
      v[i] = (2 * u[i] - (1 - g) * v[i] + c2 * (u[i - 1] + u[i + 1] + u[i - w] + u[i + w] - 4 * u[i])) / (1 + g);
    }
  }
  k.t += DT; k.n++;
  const ramp = Math.min(1, k.t / 1.5);
  for (const s of k.src) v[s.i] = ramp * Math.sin(omega * k.t + s.ph);
  if (k.line) for (let y = SPONGE; y < h - SPONGE; y++) v[y * w + SPONGE + 2] = ramp * Math.sin(omega * k.t);
  k.u = v; k.v = u;
  // Running mean of u² (time constant ≈ 3 s) once the waves have crossed the tank.
  const a = 0.007, nu = k.u, pw = k.pw;
  for (let i = 0; i < pw.length; i++) pw[i] += a * (nu[i] * nu[i] - pw[i]);
}

export default function Waves() {
  const [p, set, reset] = usePersist<P>('waves', INIT);
  const [running, setRunning] = useState(startRunning);
  const [, bump] = useState(0);
  const tank = useRef<Tank | null>(null);
  const gh = useRef(120);
  const img = useRef<{ cv: HTMLCanvasElement; data: ImageData } | null>(null);
  const extra = useRef<{ x: number; y: number }[]>([]);
  const acc = useRef(0);
  const key = `${p.mode}|${p.sep}|${p.gap}|${p.phase}`;
  const rebuild = () => { tank.current = build(p, gh.current, extra.current); img.current = null; };
  useEffect(() => { extra.current = []; rebuild(); bump((n) => n + 1); }, [key]);
  // A new wavelength needs the average rebuilt, not the tank.
  useEffect(() => { tank.current?.pw.fill(0); }, [p.lambda]);
  const omega = (2 * Math.PI * SPEED) / (p.lambda * CELL);
  const geo = useRef({ s: 1, ox: 0, oy: 0 });

  const stage = useStage((ctx, w, h, dt) => {
    const c = pal();
    const want = Math.max(70, Math.min(220, Math.round((GW * h) / w)));
    if (!tank.current || Math.abs(want - gh.current) > 2) { gh.current = want; rebuild(); }
    const k = tank.current!;
    if (dt > 0) {
      acc.current += dt * 2.5; // shown 2.5× faster than real ripples
      let n = 0;
      while (acc.current >= DT && n++ < 8) { step(k, omega); acc.current -= DT; }
      if (k.n % 20 < 4) queueMicrotask(() => bump((x) => (x + 1) % 1e6));
    }
    if (!img.current) {
      const cv = document.createElement('canvas');
      cv.width = k.w; cv.height = k.h;
      img.current = { cv, data: cv.getContext('2d')!.createImageData(k.w, k.h) };
    }
    const d = img.current.data.data;
    const bg = hexRgb(c.bg0), hi = hexRgb(c.ac), lo = hexRgb(c.warn), wl = hexRgb(c.tx2);
    let pmax = 1e-6;
    if (p.show === 'power') for (let y = SPONGE; y < k.h - SPONGE; y++) for (let x = Math.floor(k.w * 0.45); x < k.w - SPONGE; x++) pmax = Math.max(pmax, k.pw[y * k.w + x]);
    for (let i = 0, j = 0; i < k.u.length; i++, j += 4) {
      let r = bg[0], g = bg[1], b = bg[2];
      if (k.wall[i]) { r = wl[0]; g = wl[1]; b = wl[2]; }
      else if (p.show === 'wave') {
        const a = Math.max(-1, Math.min(1, k.u[i] * 1.6)), col = a > 0 ? hi : lo, m = Math.abs(a);
        r += (col[0] - r) * m; g += (col[1] - g) * m; b += (col[2] - b) * m;
      } else {
        const m = Math.min(1, Math.sqrt(k.pw[i] / pmax));
        r += (hi[0] - r) * m; g += (hi[1] - g) * m; b += (hi[2] - b) * m;
      }
      d[j] = r; d[j + 1] = g; d[j + 2] = b; d[j + 3] = 255;
    }
    img.current.cv.getContext('2d')!.putImageData(img.current.data, 0, 0);
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    const s = Math.min(w / k.w, h / k.h), ox = (w - k.w * s) / 2, oy = (h - k.h * s) / 2;
    geo.current = { s, ox, oy };
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img.current.cv, ox, oy, k.w * s, k.h * s);
    // Sources
    ctx.strokeStyle = c.tx0; ctx.lineWidth = 1.5;
    for (const sr of k.src) { ctx.beginPath(); ctx.arc(ox + ((sr.i % k.w) + 0.5) * s, oy + (Math.floor(sr.i / k.w) + 0.5) * s, 4, 0, 7); ctx.stroke(); }
    // Strength along the far wall
    const col = k.w - SPONGE - 2, sw = Math.min(56, w * 0.12), sx = ox + k.w * s - sw - 2;
    let m = 1e-6;
    for (let y = SPONGE; y < k.h - SPONGE; y++) m = Math.max(m, k.pw[y * k.w + col]);
    ctx.fillStyle = alpha(c.bg1, 0.82);
    ctx.fillRect(sx - 4, oy, sw + 6, k.h * s);
    ctx.beginPath();
    for (let y = SPONGE; y < k.h - SPONGE; y++) {
      const X = sx + (k.pw[y * k.w + col] / m) * sw, Y = oy + (y + 0.5) * s;
      if (y === SPONGE) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    }
    ctx.strokeStyle = c.ok; ctx.lineWidth = 1.5; ctx.stroke();
    label(ctx, 'STRENGTH', sx + sw, oy + 10, c.ok, 'right', 8);
    // Scale bar: 20 cm
    ctx.strokeStyle = c.tx1; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(ox + 10, oy + k.h * s - 10); ctx.lineTo(ox + 10 + 20 * s, oy + k.h * s - 10); ctx.stroke();
    label(ctx, '20 cm', ox + 10 + 10 * s, oy + k.h * s - 18, c.tx1, 'center', 9);
    label(ctx, p.mode === 'two' || p.mode === 'one' ? 'tap the water to drop in another source' : 'waves enter from the left', ox + 10, oy + 12, c.tx1, 'left', 9);
  }, running);

  const onTap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const k = tank.current;
    if (!k) return;
    const pt = pointer(e), g = geo.current;
    const x = Math.floor((pt.x - g.ox) / g.s), y = Math.floor((pt.y - g.oy) / g.s);
    if (x < SPONGE || y < SPONGE || x > k.w - SPONGE || y > k.h - SPONGE) return;
    if (extra.current.length >= 4) extra.current.shift();
    extra.current.push({ x, y });
    k.src.push({ i: y * k.w + x, ph: 0 });
    k.pw.fill(0);
    bump((n) => n + 1);
  };

  const f = SPEED / (p.lambda * CELL);
  const two = p.mode === 'two' || p.mode === 'slit2';
  const ratio = p.lambda / p.sep;
  const firstNull = two && ratio / 2 <= 1 ? Math.asin(ratio / 2) / (Math.PI / 180) : null;
  const firstBright = two && ratio <= 1 ? Math.asin(ratio) / (Math.PI / 180) : null;
  const beams = two ? 2 * Math.floor(p.sep / p.lambda) + 1 : null;
  const slitSpread = p.mode === 'slit1' && p.lambda / p.gap <= 1 ? Math.asin(p.lambda / p.gap) / (Math.PI / 180) : null;
  const k = tank.current;
  const restart = () => { extra.current = []; rebuild(); bump((n) => n + 1); };

  return (
    <SimFrame
      title="Ripple tank"
      code="SIM-08"
      stage={<canvas ref={stage.ref} onPointerDown={onTap} role="img" aria-label={`Ripple tank, ${MODES.find((m) => m.id === p.mode)?.name}. Wavelength ${p.lambda} centimetres.`} />}
      bar={
        <>
          <RunBar running={running} onRun={setRunning} onStep={() => { if (k) for (let i = 0; i < 5; i++) step(k, omega); bump((n) => n + 1); }} onReset={restart}>
            <span className="lab-hint num">T+ {(k?.t ?? 0).toFixed(1)} s</span>
          </RunBar>
          <Presets items={MODES} value={p.mode} onPick={(mode) => set({ mode, gap: mode === 'slit1' ? 16 : 6 })} />
          <Seg value={p.show} options={[{ v: 'wave', l: 'Wave height' }, { v: 'power', l: 'Average strength' }]} onChange={(show) => set({ show })} label="Show" />
        </>
      }
      readout={
        <Readout
          items={[
            { k: 'Wavelength', v: p.lambda, u: 'cm', tone: 'ac' },
            { k: 'Frequency', v: f.toFixed(2), u: 'Hz' },
            { k: 'Wave speed', v: (SPEED * 100).toFixed(0), u: 'cm/s' },
            ...(two ? [
              { k: 'Spacing d', v: p.sep, u: `cm · ${(p.sep / p.lambda).toFixed(1)} λ` },
              { k: 'First quiet line at', v: firstNull !== null && p.phase === 0 ? `±${firstNull.toFixed(1)}` : '—', u: '°' },
              { k: 'Next strong beam at', v: firstBright !== null && p.phase === 0 ? `±${firstBright.toFixed(1)}` : '—', u: '°' },
              { k: 'Strong beams', v: beams ?? '—' },
            ] : []),
            ...(p.mode === 'slit1' ? [
              { k: 'Slit width', v: p.gap, u: `cm · ${(p.gap / p.lambda).toFixed(1)} λ` },
              { k: 'Beam edge at', v: slitSpread !== null ? `±${slitSpread.toFixed(1)}` : 'all directions', u: slitSpread !== null ? '°' : '' },
            ] : []),
          ]}
        />
      }
      controls={
        <>
          <Slider label="Wavelength" value={p.lambda} min={6} max={30} unit="cm" onChange={(lambda) => set({ lambda })} />
          {two && <Slider label={p.mode === 'two' ? 'Distance between sources' : 'Distance between slits'} value={p.sep} min={8} max={70} step={2} unit="cm" onChange={(sep) => set({ sep })} />}
          {p.mode === 'two' && <Slider label="Second source lags by" value={p.phase} min={0} max={180} step={15} unit="°" onChange={(phase) => set({ phase })} />}
          {(p.mode === 'slit1' || p.mode === 'slit2') && <Slider label="Slit width" value={p.gap} min={2} max={40} step={2} unit="cm" onChange={(gap) => set({ gap })} />}
          <button className="btn" onClick={() => { reset(); restart(); }}>Reset all</button>
          <p className="lab-hint">Radio waves, light and sound follow the same rule. Two antennas or two gaps a few wavelengths apart make the same pattern of strong beams and dead spots.</p>
        </>
      }
      explain={
        <>
          <p>You are looking down on a tray of water. Blue is a crest, amber is a trough. Where crests from two places arrive together the water moves twice as much; where a crest meets a trough they cancel and the water stays still.</p>
          <p>Switch to <b>Average strength</b> to see the result: fixed bright beams with quiet lines between them. The green trace on the right is the strength along the far wall.</p>
          <p>Make a slit narrow and waves fan out in all directions; make it wide and they go mostly straight on. That bending is <b>diffraction</b>, and it is why radio reaches behind hills at long wavelengths.</p>
        </>
      }
      model={`Scalar wave equation u_tt = c²∇²u on a ${GW}-cell-wide grid of 1 cm cells, explicit second-order leapfrog (FDTD), Courant number 0.5 (time step ${DT * 1000} ms). c = 25 cm/s, no dispersion or surface tension. Walls are fixed (u = 0). Edges absorb with a quadratic damping layer, so small reflections remain. Quiet-line and beam angles in the readout are the far-field formulas sin θ = λ/2d and sin θ = λ/d; close to the sources the pattern differs. Playback is 2.5× real time.`}
    />
  );
}
