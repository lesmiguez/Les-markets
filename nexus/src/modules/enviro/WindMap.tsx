import { useEffect, useMemo, useRef, useState } from 'react';
import { useSource } from '../../core/data';
import { palette, useSettings } from '../../core/settings';
import { compassPoint } from '../../core/geo';
import * as F from '../../core/format';
import { windField, WIND_LEVELS, type WindField, type WindLevel } from '../../sources/enviro-extra';
import { landRings, borderLines, type Ring } from '../../viz/world';
import { Gate, Icon, Panel, Seg, Src, reducedMotion, useBp, useSize } from '../../ui';
import { stateLines, useFineLand } from './basemap';

/**
 * Regional wind flow. Particles are advected through a bilinear interpolation of real
 * model wind vectors on a small grid — the motion shows direction and relative speed,
 * it is not an observation of individual air parcels.
 */

interface UV {
  u: Float32Array; // eastward, km/h
  v: Float32Array; // northward, km/h
  max: number;
  mean: number;
}

function toUV(f: WindField, level: WindLevel): UV | null {
  const L = f.levels[level];
  if (!L) return null;
  const n = f.n * f.n;
  const u = new Float32Array(n), v = new Float32Array(n);
  let max = 0, sum = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    const s = L.speed[i], d = L.dir[i];
    if (s === null || d === null) continue;
    const r = (d * Math.PI) / 180;
    u[i] = -s * Math.sin(r);
    v[i] = -s * Math.cos(r);
    max = Math.max(max, s);
    sum += s;
    cnt++;
  }
  return cnt ? { u, v, max, mean: sum / cnt } : null;
}

/** Bilinear sample at fractional grid coordinates; null outside the grid. */
function sample(uv: UV, n: number, gx: number, gy: number): [number, number] | null {
  if (gx < 0 || gy < 0 || gx > n - 1 || gy > n - 1) return null;
  const x0 = Math.min(n - 2, Math.floor(gx)), y0 = Math.min(n - 2, Math.floor(gy));
  const fx = gx - x0, fy = gy - y0;
  const i = y0 * n + x0;
  const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, d = fx * fy;
  return [uv.u[i] * a + uv.u[i + 1] * b + uv.u[i + n] * c + uv.u[i + n + 1] * d, uv.v[i] * a + uv.v[i + 1] * b + uv.v[i + n] * c + uv.v[i + n + 1] * d];
}

// Speed classes in km/h (roughly Beaufort 3 / 5 / 7 / 9 boundaries).
const CLASSES = [12, 30, 50, 75];
const classOf = (s: number) => (s < CLASSES[0] ? 0 : s < CLASSES[1] ? 1 : s < CLASSES[2] ? 2 : s < CLASSES[3] ? 3 : 4);

export function WindMap({ lat, lon, className }: { lat: number; lon: number; className?: string }) {
  const wf = useSource(windField);
  const s = useSettings();
  const bp = useBp();
  const [wrap, size] = useSize<HTMLDivElement>();
  const base = useRef<HTMLCanvasElement>(null);
  const flow = useRef<HTMLCanvasElement>(null);
  const [level, setLevel] = useState<WindLevel>('10m');
  const [paused, setPaused] = useState(false);
  const [probe, setProbe] = useState<{ x: number; y: number } | null>(null);
  const fineLand = useFineLand();
  const still = reducedMotion() || !s.motion;

  const f = wf.data;
  const uv = useMemo(() => (f ? toUV(f, level) : null), [f, level]);

  // Local equirectangular projection that covers the canvas with the grid.
  const proj = useMemo(() => {
    if (!f || !size.w || !size.h) return null;
    const la0 = f.lats[0], la1 = f.lats[f.n - 1], lo0 = f.lons[0], lo1 = f.lons[f.n - 1];
    const clat = (la0 + la1) / 2, clon = (lo0 + lo1) / 2;
    const k = Math.cos((clat * Math.PI) / 180);
    const scale = Math.max(size.w / ((lo1 - lo0) * k), size.h / (la1 - la0));
    const X = (lo: number) => (lo - clon) * k * scale + size.w / 2;
    const Y = (la: number) => -(la - clat) * scale + size.h / 2;
    const gx = (x: number) => (((x - size.w / 2) / (k * scale) + clon - lo0) / (lo1 - lo0)) * (f.n - 1);
    const gy = (y: number) => ((-(y - size.h / 2) / scale + clat - la0) / (la1 - la0)) * (f.n - 1);
    const inv = (x: number, y: number) => ({ lon: (x - size.w / 2) / (k * scale) + clon, lat: -(y - size.h / 2) / scale + clat });
    return { X, Y, gx, gy, inv, kmPerPx: 111.19 / scale, lo0, lo1, la0, la1 };
  }, [f, size.w, size.h]);

  // Base map
  useEffect(() => {
    const cv = base.current;
    if (!cv || !proj || !size.w) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = size.w * dpr;
    cv.height = size.h * dpr;
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p = palette();
    ctx.fillStyle = p.bg0;
    ctx.fillRect(0, 0, size.w, size.h);
    const near = (r: Ring) => {
      for (let i = 0; i < r.length; i += 4) if (r[i][0] > proj.lo0 - 20 && r[i][0] < proj.lo1 + 20 && r[i][1] > proj.la0 - 15 && r[i][1] < proj.la1 + 15) return true;
      return false;
    };
    const path = (rings: Ring[], close: boolean) => {
      ctx.beginPath();
      for (const r of rings) {
        if (!near(r)) continue;
        for (let i = 0; i < r.length; i++) {
          const x = proj.X(r[i][0]), y = proj.Y(r[i][1]);
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        if (close) ctx.closePath();
      }
    };
    path(fineLand ?? landRings, true);
    ctx.fillStyle = p.bg2;
    ctx.fill();
    ctx.strokeStyle = p.line3;
    ctx.lineWidth = 1;
    ctx.stroke();
    path(borderLines, false);
    ctx.strokeStyle = p.line3;
    ctx.stroke();
    path(stateLines, false);
    ctx.strokeStyle = p.line2;
    ctx.stroke();
    // Graticule with labels
    ctx.strokeStyle = p.line;
    ctx.fillStyle = p.tx3;
    ctx.font = `9px ${p.mono}`;
    ctx.beginPath();
    for (let lo = Math.ceil(proj.lo0 - 4); lo <= proj.lo1 + 4; lo++) {
      if (lo % 2) continue;
      const x = Math.round(proj.X(lo)) + 0.5;
      if (x < 0 || x > size.w) continue;
      ctx.moveTo(x, 0); ctx.lineTo(x, size.h);
      ctx.fillText(`${Math.abs(lo)}°${lo < 0 ? 'W' : 'E'}`, x + 3, size.h - 4);
    }
    for (let la = Math.ceil(proj.la0 - 4); la <= proj.la1 + 4; la++) {
      if (la % 2) continue;
      const y = Math.round(proj.Y(la)) + 0.5;
      if (y < 0 || y > size.h) continue;
      ctx.moveTo(0, y); ctx.lineTo(size.w, y);
      ctx.fillText(`${Math.abs(la)}°${la < 0 ? 'S' : 'N'}`, 3, y - 3);
    }
    ctx.stroke();
    // Position marker
    const px = proj.X(lon), py = proj.Y(lat);
    ctx.strokeStyle = p.tx0;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(px - 9, py); ctx.lineTo(px - 3, py); ctx.moveTo(px + 3, py); ctx.lineTo(px + 9, py);
    ctx.moveTo(px, py - 9); ctx.lineTo(px, py - 3); ctx.moveTo(px, py + 3); ctx.lineTo(px, py + 9);
    ctx.stroke();
  }, [proj, size.w, size.h, lat, lon, fineLand, s.theme, s.accent]);

  // Flow layer
  useEffect(() => {
    const cv = flow.current;
    if (!cv || !proj || !uv || !f || !size.w) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = size.w * dpr;
    cv.height = size.h * dpr;
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p = palette();
    const colors = [p.tx2, p.blue, p.ac, p.warn, p.crit];
    const w = size.w, h = size.h;

    if (still) {
      // Static arrows on a regular lattice.
      ctx.clearRect(0, 0, w, h);
      const step = bp === 'n' ? 34 : 42;
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      for (let y = step / 2; y < h; y += step) {
        for (let x = step / 2; x < w; x += step) {
          const q = sample(uv, f.n, proj.gx(x), proj.gy(y));
          if (!q) continue;
          const sp = Math.hypot(q[0], q[1]);
          if (sp < 0.5) continue;
          const len = Math.min(step * 0.42, 5 + sp * 0.22);
          const ux = q[0] / sp, uy = -q[1] / sp;
          ctx.strokeStyle = colors[classOf(sp)];
          ctx.beginPath();
          ctx.moveTo(x - ux * len, y - uy * len);
          ctx.lineTo(x + ux * len, y + uy * len);
          ctx.lineTo(x + ux * len - (ux * 5 - uy * 3), y + uy * len - (uy * 5 + ux * 3));
          ctx.moveTo(x + ux * len, y + uy * len);
          ctx.lineTo(x + ux * len - (ux * 5 + uy * 3), y + uy * len - (uy * 5 - ux * 3));
          ctx.stroke();
        }
      }
      return;
    }

    const count = Math.round(Math.min(1400, (w * h) / 260));
    const P = new Float32Array(count * 3); // x, y, age
    const spawn = (i: number) => {
      P[i * 3] = Math.random() * w;
      P[i * 3 + 1] = Math.random() * h;
      P[i * 3 + 2] = Math.random() * 70;
    };
    for (let i = 0; i < count; i++) spawn(i);
    // Pixels per frame per km/h, chosen so the regional mean moves visibly but calmly.
    const gain = 0.9 / Math.max(12, uv.mean);
    let raf = 0, last = 0, visible = true, alive = true;
    const io = new IntersectionObserver((e) => (visible = e[0]?.isIntersecting ?? true));
    io.observe(cv);

    const frame = (t: number) => {
      if (!alive) return;
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden || pausedRef.current || t - last < 40) return;
      last = t;
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.93)';
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = 1.1;
      ctx.lineCap = 'round';
      // One path per speed class keeps state changes to five per frame.
      const paths: Path2D[] = [new Path2D(), new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      for (let i = 0; i < count; i++) {
        const x = P[i * 3], y = P[i * 3 + 1];
        const q = sample(uv, f.n, proj.gx(x), proj.gy(y));
        if (!q || P[i * 3 + 2] > 80) {
          spawn(i);
          P[i * 3 + 2] = 0;
          continue;
        }
        const sp = Math.hypot(q[0], q[1]);
        const nx = x + q[0] * gain, ny = y - q[1] * gain;
        const path = paths[classOf(sp)];
        path.moveTo(x, y);
        path.lineTo(nx, ny);
        P[i * 3] = nx;
        P[i * 3 + 1] = ny;
        P[i * 3 + 2] += 1;
        if (nx < 0 || ny < 0 || nx > w || ny > h) spawn(i);
      }
      for (let c = 0; c < 5; c++) {
        ctx.strokeStyle = colors[c];
        ctx.globalAlpha = c === 0 ? 0.55 : 0.9;
        ctx.stroke(paths[c]);
      }
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(frame);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [proj, uv, f, size.w, size.h, still, bp, s.theme, s.accent]);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const here = proj && uv && f ? sample(uv, f.n, proj.gx(proj.X(lon)), proj.gy(proj.Y(lat))) : null;
  const probed = probe && proj && uv && f ? sample(uv, f.n, proj.gx(probe.x), proj.gy(probe.y)) : null;
  const read = (q: [number, number] | null) => {
    if (!q) return null;
    const sp = Math.hypot(q[0], q[1]);
    const dir = (Math.atan2(-q[0], -q[1]) * 180) / Math.PI;
    const d = (dir + 360) % 360;
    return { sp, d };
  };
  const rHere = read(here), rProbe = read(probed);
  const lv = WIND_LEVELS.find((l) => l.id === level)!;
  const probeLL = probe && proj ? proj.inv(probe.x, probe.y) : null;

  return (
    <Panel
      title="Wind field" code="ENV-WND" of={wf} expandable flush className={className}
      actions={!still && <button className={`ibtn ${paused ? 'on' : ''}`} onClick={() => setPaused((v) => !v)} aria-label={paused ? 'Resume animation' : 'Pause animation'} title={paused ? 'Resume' : 'Pause'}><Icon name={paused ? 'play' : 'pause'} /></button>}
    >
      <div className="wnd">
        <div className="wnd-bar">
          <Seg value={level} onChange={setLevel} label="Altitude" options={WIND_LEVELS.map((l) => ({ v: l.id, l: bp === 'n' ? l.label.replace(' hPa', '') : l.label }))} />
          <span className="mono faint wnd-alt">{lv.alt}</span>
        </div>
        <div className="wnd-map" ref={wrap}>
          <Gate of={wf} lines={6}>
            {() => (
              <>
                <canvas ref={base} style={{ width: '100%', height: '100%' }} aria-hidden="true" />
                <canvas
                  ref={flow} className="wnd-flow" role="img"
                  aria-label={rHere ? `Wind field at ${lv.label}. At your position: ${F.qs(F.speed(rHere.sp))} from ${compassPoint(rHere.d)}.` : 'Wind field'}
                  onPointerDown={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setProbe({ x: e.clientX - r.left, y: e.clientY - r.top });
                  }}
                />
                {probe && rProbe && <div className="wnd-probe" style={{ left: probe.x, top: probe.y }} aria-hidden="true" />}
                {!uv && <div className="rdr-over">The model returned no wind values for this level.</div>}
              </>
            )}
          </Gate>
        </div>
        <div className="wnd-read">
          <div>
            <div className="lbl">At your position</div>
            <div className="num wnd-v">{rHere ? <>{F.speed(rHere.sp).v}<small>{F.speed(rHere.sp).u}</small> <span className="dim">from {compassPoint(rHere.d)} {Math.round(rHere.d)}°</span></> : '—'}</div>
          </div>
          <div>
            <div className="lbl">{probe ? 'Selected point' : 'Tap the map'}</div>
            <div className="num wnd-v">
              {rProbe && probeLL ? <>{F.speed(rProbe.sp).v}<small>{F.speed(rProbe.sp).u}</small> <span className="dim">from {compassPoint(rProbe.d)} {Math.round(rProbe.d)}°</span></> : <span className="faint">for the wind there</span>}
            </div>
            {rProbe && probeLL && <div className="mono faint" style={{ fontSize: 10 }}>{probeLL.lat.toFixed(2)}, {probeLL.lon.toFixed(2)}</div>}
          </div>
          {uv && (
            <div>
              <div className="lbl">Region</div>
              <div className="num wnd-v">{F.speed(uv.mean).v}<small>{F.speed(uv.mean).u} mean</small> <span className="dim">max {F.qs(F.speed(uv.max))}</span></div>
            </div>
          )}
        </div>
        <div className="wnd-legend" aria-label="Speed colours">
          {['tx2', 'blue', 'ac', 'warn', 'crit'].map((c, i) => (
            <span key={c}><i style={{ background: `var(--${c})` }} />{i === 0 ? `< ${F.speed(CLASSES[0]).v}` : i === 4 ? `≥ ${F.speed(CLASSES[3]).v}` : `${F.speed(CLASSES[i - 1]).v}–${F.speed(CLASSES[i]).v}`}</span>
          ))}
          <span className="faint">{F.speed(1).u}</span>
        </div>
        <div style={{ padding: '0 10px 8px' }}>
          <Src of={wf} />
          <div className="src">
            {f ? `VALID ${F.utcStamp(f.t)} · ${f.n}×${f.n} model grid points, interpolated between them · ` : ''}
            {still ? 'arrows show direction; length and colour show speed' : 'streaks show where the air is moving; colour shows speed'}
          </div>
        </div>
      </div>
    </Panel>
  );
}
