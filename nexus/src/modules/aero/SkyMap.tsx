import { useEffect, useMemo, useRef, useState } from 'react';
import { palette } from '../../core/settings';
import { STARS, CONSTELLATION_LINES, CONSTELLATIONS } from '../../core/stars';
import { BODIES, bodyState, compass16, eclipticPoints, horizontal, precessJ2000, type BodyId, type BodyState } from '../../core/planets';
import { lookAt, type Sat } from '../../core/orbit';
import { Icon, useSize } from '../../ui';
import { shortName } from './shared';
import { rgba } from './skyutil';

export type SkyPick = { kind: 'body'; id: BodyId } | { kind: 'star'; index: number } | { kind: 'sat'; id: number };
export const pickKey = (p: SkyPick | null) => (!p ? '' : p.kind === 'body' ? `b:${p.id}` : p.kind === 'star' ? `s:${p.index}` : `o:${p.id}`);

export interface SkyLayers {
  lines: boolean;
  names: boolean;
  grid: boolean;
  ecliptic: boolean;
  sats: boolean;
}

interface View {
  /** Direction the view is centred on. */
  az: number;
  alt: number;
  /** Angular width of the view across the short side, degrees. */
  fov: number;
}
const DOME: View = { az: 180, alt: 90, fov: 184 };
const RAD = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const STAR_TINT = (bv: number) => (bv < 0 ? '#b9ceff' : bv < 0.4 ? '#e9efff' : bv < 0.9 ? '#fff5df' : bv < 1.4 ? '#ffdcae' : '#ffc294');
const CARDINALS: [number, string][] = [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW']];

type SensorState = 'off' | 'asking' | 'on' | 'denied' | 'unsupported' | 'silent';

interface Props {
  lat: number;
  lon: number;
  t: number;
  sats: Sat[];
  satIds: number[];
  layers: SkyLayers;
  pick: SkyPick | null;
  onPick: (p: SkyPick | null) => void;
  /** Change to centre the view on the current pick. */
  focusTick: number;
}

/**
 * Stereographic sky chart drawn from the observer's point of view. Everything on it is
 * computed on-device for the given time and place; satellites need orbital elements.
 */
export function SkyMap({ lat, lon, t, sats, satIds, layers, pick, onPick, focusTick }: Props) {
  const [wrap, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<View>(DOME);
  const [sensor, setSensor] = useState<SensorState>('off');
  const hits = useRef<{ x: number; y: number; p: SkyPick; pri: number }[]>([]);
  const isDome = view.alt > 89.5 && view.fov > 170;

  // Catalogue precessed to the current epoch (changes by ~0.014°/year; recompute per year).
  const year = new Date(t).getUTCFullYear();
  const cat = useMemo(() => {
    const at = Date.UTC(year, 6, 1);
    return {
      stars: STARS.map((s) => precessJ2000(s.ra, s.dec, at)),
      lines: CONSTELLATION_LINES.map(([, segs]) => segs.map((seg) => seg.map(([ra, dec]) => precessJ2000(ra, dec, at)))),
      labels: CONSTELLATIONS.map(([, name, ra, dec, rank]) => ({ name, rank, ...precessJ2000(ra, dec, at) })),
    };
  }, [year]);

  const bodies = useMemo(() => BODIES.map((b) => bodyState(b.id, t, lat, lon)), [t, lat, lon]);
  const satLooks = useMemo(() => {
    if (!layers.sats) return [];
    return sats
      .filter((s) => satIds.includes(s.id) && Math.abs(t - s.epoch) < 14 * 86400000)
      .map((s) => ({ s, look: lookAt(s, t, { lat, lon }) }))
      .filter((x): x is { s: Sat; look: NonNullable<ReturnType<typeof lookAt>> } => !!x.look && x.look.el > -2);
  }, [sats, satIds, t, lat, lon, layers.sats]);

  // Centre on the picked object when asked.
  useEffect(() => {
    if (!focusTick || !pick) return;
    let alt: number | undefined, az: number | undefined;
    if (pick.kind === 'body') {
      const b = bodies.find((x) => x.id === pick.id);
      if (b) (alt = b.alt), (az = b.az);
    } else if (pick.kind === 'star') {
      const h = horizontal(cat.stars[pick.index].ra, cat.stars[pick.index].dec, t, lat, lon);
      (alt = h.alt), (az = h.az);
    } else {
      const s = satLooks.find((x) => x.s.id === pick.id);
      if (s) (alt = s.look.el), (az = s.look.az);
    }
    if (alt !== undefined && az !== undefined) setView((v) => ({ az: az!, alt: clamp(alt!, -20, 89), fov: Math.min(v.fov, 90) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTick]);

  // ── Drawing ────────────────────────────────────────────────
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !size.w || !size.h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = size.w * dpr;
    cv.height = size.h * dpr;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const P = palette();
    const W = size.w, H = size.h, cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) / 2 - (isDome ? 16 : 0);
    const S = R / (2 * Math.tan((view.fov * RAD) / 4));
    const a0 = view.az * RAD, h0 = view.alt * RAD;
    const f = [Math.cos(h0) * Math.sin(a0), Math.cos(h0) * Math.cos(a0), Math.sin(h0)];
    const u = [-Math.sin(h0) * Math.sin(a0), -Math.sin(h0) * Math.cos(a0), Math.cos(h0)];
    const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    const proj = (az: number, alt: number): [number, number, boolean] => {
      const ca = Math.cos(alt * RAD), sa = Math.sin(alt * RAD), A = az * RAD;
      const x = ca * Math.sin(A), y = ca * Math.cos(A);
      const z = x * f[0] + y * f[1] + sa * f[2];
      if (z < -0.55) return [0, 0, false];
      const k = (2 * S) / (1 + z);
      const sx = cx + (x * r[0] + y * r[1] + sa * r[2]) * k, sy = cy - (x * u[0] + y * u[1] + sa * u[2]) * k;
      return [sx, sy, sx > -40 && sx < W + 40 && sy > -40 && sy < H + 40];
    };
    const eq = (ra: number, dec: number) => {
      const h = horizontal(ra, dec, t, lat, lon);
      return { ...h, p: proj(h.az, h.alt) };
    };
    const path = (pts: [number, number, boolean][], close = false) => {
      g.beginPath();
      let pen = false, last: [number, number] | null = null;
      for (const [x, y, ok] of pts) {
        if (!ok || (last && Math.hypot(x - last[0], y - last[1]) > Math.max(W, H) * 0.6)) {
          pen = false;
          last = ok ? [x, y] : null;
          if (!ok) continue;
        }
        if (pen) g.lineTo(x, y);
        else g.moveTo(x, y);
        pen = true;
        last = [x, y];
      }
      if (close) g.closePath();
    };

    const sun = bodies[0];
    // Sky brightness: none of this is decoration — it tells you whether stars are actually visible.
    const day = clamp((sun.alt + 12) / 12, 0, 1);
    g.fillStyle = P.bg0;
    g.fillRect(0, 0, W, H);
    g.save();
    if (isDome) {
      g.beginPath();
      g.arc(cx, cy, R, 0, Math.PI * 2);
      g.clip();
    }
    g.fillStyle = P.bg1;
    g.fillRect(0, 0, W, H);
    g.fillStyle = rgba(P.blue, day * 0.2);
    g.fillRect(0, 0, W, H);

    // Altitude / azimuth grid
    if (layers.grid) {
      g.lineWidth = 1;
      g.strokeStyle = P.line2;
      for (const alt of [30, 60]) {
        const pts: [number, number, boolean][] = [];
        for (let az = 0; az <= 360; az += 4) pts.push(proj(az, alt));
        path(pts);
        g.stroke();
      }
      for (let az = 0; az < 360; az += 45) {
        const pts: [number, number, boolean][] = [];
        for (let alt = 0; alt <= 80; alt += 5) pts.push(proj(az, alt));
        path(pts);
        g.stroke();
      }
    }

    // Ecliptic
    if (layers.ecliptic) {
      g.setLineDash([3, 5]);
      g.strokeStyle = rgba(P.warn, 0.55);
      path(eclipticPoints(t, 4).map((e) => eq(e.ra, e.dec).p));
      g.stroke();
      g.setLineDash([]);
    }

    const starAlpha = 1 - day * 0.75;
    const magLimit = view.fov > 120 ? (R < 190 ? 4.1 : 4.6) : 4.6;

    // Constellation figures
    if (layers.lines) {
      g.lineWidth = 1;
      g.strokeStyle = rgba(P.ac, 0.38 * starAlpha + 0.08);
      for (const segs of cat.lines) {
        for (const seg of segs) {
          path(seg.map((s) => eq(s.ra, s.dec).p));
          g.stroke();
        }
      }
    }

    const found: typeof hits.current = [];

    // Label boxes already used, so names never print on top of each other.
    // Solar system bodies claim their spots first; stars and constellations yield.
    const taken: [number, number, number, number][] = [];
    const free = (x: number, y: number, w: number, h: number) => !taken.some((r) => x < r[0] + r[2] && x + w > r[0] && y < r[1] + r[3] && y + h > r[1]);
    const claim = (x: number, y: number, w: number, h: number) => (free(x, y, w, h) ? (taken.push([x, y, w, h]), true) : false);
    const bodyLabel = new Map<string, [number, number]>();
    for (const b of bodies) {
      const p = proj(b.az, b.alt);
      if (!p[2]) continue;
      const w = BODIES.find((x) => x.id === b.id)!.name.length * 6.2 + 2;
      const spots: [number, number][] = [[10, -6], [-w - 8, -6], [10, 13], [-w - 8, 13], [-w / 2, -14], [-w / 2, 20]];
      const spot = spots.find(([dx, dy]) => free(p[0] + dx, p[1] + dy - 9, w, 11)) ?? spots[0];
      taken.push([p[0] + spot[0], p[1] + spot[1] - 9, w, 11], [p[0] - 7, p[1] - 7, 14, 14]);
      bodyLabel.set(b.id, [p[0] + spot[0], p[1] + spot[1]]);
    }

    // Stars
    const zoom = Math.pow(180 / view.fov, 0.35);
    for (let i = 0; i < STARS.length; i++) {
      const s = STARS[i];
      if (s.mag > magLimit) break;
      const e = eq(cat.stars[i].ra, cat.stars[i].dec);
      if (!e.p[2]) continue;
      const below = e.alt < 0;
      const rad = Math.max(0.55, (5.3 - s.mag) * 0.5 * zoom);
      g.globalAlpha = (below ? 0.22 : 1) * clamp(starAlpha * (1.15 - s.mag / 7), 0.12, 1);
      g.fillStyle = STAR_TINT(s.bv);
      g.beginPath();
      g.arc(e.p[0], e.p[1], rad, 0, Math.PI * 2);
      g.fill();
      if (!below && (s.name || s.mag < 3.6)) found.push({ x: e.p[0], y: e.p[1], p: { kind: 'star', index: i }, pri: 2 });
      if (layers.names && s.name && !below && s.mag < 1.7 + (184 - view.fov) / 45 && claim(e.p[0] + rad + 3, e.p[1] - 6, s.name.length * 5.8, 11)) {
        g.globalAlpha = clamp(starAlpha + 0.25, 0.3, 0.85);
        g.fillStyle = P.tx1;
        g.font = `400 9.5px ${P.mono}`;
        g.fillText(s.name, e.p[0] + rad + 3, e.p[1] + 3);
      }
    }
    g.globalAlpha = 1;

    // Constellation names
    if (layers.names) {
      g.font = `500 9px ${P.mono}`;
      g.textAlign = 'center';
      g.fillStyle = rgba(P.ac, 0.55 * starAlpha + 0.15);
      const maxRank = view.fov > 150 ? 1 : view.fov > 80 ? 2 : 3;
      for (const c of cat.labels) {
        if (c.rank > maxRank) continue;
        const e = eq(c.ra, c.dec);
        if (!e.p[2] || e.alt < 2) continue;
        const w = c.name.length * 5.6;
        if (claim(e.p[0] - w / 2, e.p[1] - 8, w, 10)) g.fillText(c.name.toUpperCase(), e.p[0], e.p[1]);
      }
      g.textAlign = 'left';
    }

    // Satellites
    for (const { s, look } of satLooks) {
      const p = proj(look.az, look.el);
      if (!p[2] || look.el < 0) continue;
      g.strokeStyle = P.ac;
      g.lineWidth = 1.25;
      g.beginPath();
      g.moveTo(p[0], p[1] - 5);
      g.lineTo(p[0] + 5, p[1]);
      g.lineTo(p[0], p[1] + 5);
      g.lineTo(p[0] - 5, p[1]);
      g.closePath();
      g.stroke();
      g.fillStyle = P.ac;
      g.font = `500 9.5px ${P.mono}`;
      g.fillText(shortName(s.name), p[0] + 8, p[1] + 3);
      found.push({ x: p[0], y: p[1], p: { kind: 'sat', id: s.id }, pri: 0 });
      // The next few minutes of its path across the sky.
      const tr: [number, number, boolean][] = [];
      for (let k = 0; k <= 30; k++) {
        const l = lookAt(s, t + k * 20000, { lat, lon });
        if (l && l.el > 0) tr.push(proj(l.az, l.el));
      }
      g.setLineDash([2, 3]);
      path(tr);
      g.stroke();
      g.setLineDash([]);
    }

    // Sun, Moon, planets
    const sunP = proj(sun.az, sun.alt);
    for (const b of bodies) {
      const p = proj(b.az, b.alt);
      if (!p[2]) continue;
      const info = BODIES.find((x) => x.id === b.id)!;
      const below = b.alt < 0;
      g.globalAlpha = below ? 0.3 : 1;
      if (b.id === 'sun') {
        g.fillStyle = info.color;
        g.beginPath();
        g.arc(p[0], p[1], 6, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = info.color;
        g.lineWidth = 1;
        g.beginPath();
        g.arc(p[0], p[1], 10, 0, Math.PI * 2);
        g.stroke();
      } else if (b.id === 'moon') {
        drawMoon(g, p[0], p[1], 7.5, b.illum, Math.atan2(sunP[1] - p[1], sunP[0] - p[0]), info.color, P.bg3);
      } else {
        const rad = clamp(4.6 - b.mag * 0.45, 2.4, 5.5);
        g.fillStyle = info.color;
        g.beginPath();
        g.arc(p[0], p[1], rad, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = below ? P.tx2 : P.tx0;
      g.font = `500 10px ${P.mono}`;
      const lp = bodyLabel.get(b.id) ?? [p[0] + 10, p[1] - 6];
      g.fillText(info.name.toUpperCase(), lp[0], lp[1]);
      g.globalAlpha = 1;
      if (!below || !isDome) found.push({ x: p[0], y: p[1], p: { kind: 'body', id: b.id }, pri: 1 });
    }

    // Horizon
    const hor: [number, number, boolean][] = [];
    for (let az = 0; az <= 360; az += 2) hor.push(proj(az, 0));
    g.restore();
    g.strokeStyle = P.line3;
    g.lineWidth = 1.25;
    if (isDome) {
      g.beginPath();
      g.arc(cx, cy, R, 0, Math.PI * 2);
      g.stroke();
    } else {
      path(hor);
      g.stroke();
    }
    g.font = `600 10px ${P.mono}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const [az, label] of CARDINALS) {
      const p = proj(az, 0), q = proj(az, 8);
      if (!p[2]) continue;
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
      const x = p[0] + ((p[0] - q[0]) / d) * 9, y = p[1] + ((p[1] - q[1]) / d) * 9;
      g.fillStyle = label.length === 1 ? (label === 'N' ? P.ac : P.tx1) : P.tx2;
      g.fillText(label, x, y);
    }
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';

    // Selection reticle
    const sel = found.find((h) => pickKey(h.p) === pickKey(pick));
    if (sel) {
      g.strokeStyle = P.ac;
      g.lineWidth = 1;
      const q = 11;
      g.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        g.moveTo(sel.x + sx * q, sel.y + sy * (q - 5));
        g.lineTo(sel.x + sx * q, sel.y + sy * q);
        g.lineTo(sel.x + sx * (q - 5), sel.y + sy * q);
      }
      g.stroke();
    }
    hits.current = found;
  }, [size, view, isDome, t, lat, lon, bodies, satLooks, cat, layers, pick]);

  // ── Pointer: drag to look around, pinch / wheel to zoom, tap to select ──
  const ptr = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: number; pinch: number; fov: number } | null>(null);
  const degPerPx = view.fov / Math.max(1, Math.min(size.w, size.h));
  const onDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ptr.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptr.current.values()];
    gesture.current = { moved: gesture.current?.moved ?? 0, pinch: pts.length === 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0, fov: view.fov };
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = ptr.current.get(e.pointerId);
    if (!prev || !gesture.current) return;
    ptr.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptr.current.values()];
    if (pts.length === 2 && gesture.current.pinch) {
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      gesture.current.moved += 10;
      setView((v) => ({ ...v, alt: Math.min(v.alt, 89), fov: clamp((gesture.current!.fov * gesture.current!.pinch) / d, 20, 184) }));
      return;
    }
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    gesture.current.moved += Math.abs(dx) + Math.abs(dy);
    if (gesture.current.moved < 6 || sensor === 'on') return;
    setView((v) => {
      const alt = clamp(v.alt + dy * degPerPx, -25, 90);
      const az = (v.az - (dx * degPerPx) / Math.max(0.25, Math.cos(Math.min(alt, 80) * RAD)) + 360) % 360;
      return { ...v, az, alt };
    });
  };
  const onUp = (e: React.PointerEvent) => {
    ptr.current.delete(e.pointerId);
    if (ptr.current.size) return;
    const gst = gesture.current;
    gesture.current = null;
    if (!gst || gst.moved >= 6) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    let best: (typeof hits.current)[number] | null = null, bd = 26;
    for (const h of hits.current) {
      const d = Math.hypot(h.x - x, h.y - y) + h.pri * 4;
      if (d < bd) (bd = d), (best = h);
    }
    onPick(best ? best.p : null);
  };
  const onWheel = (e: React.WheelEvent) => setView((v) => ({ ...v, alt: Math.min(v.alt, 89), fov: clamp(v.fov * (e.deltaY > 0 ? 1.12 : 0.89), 20, 184) }));

  // ── Point-your-phone mode ──────────────────────────────────
  useEffect(() => {
    if (sensor !== 'on' && sensor !== 'asking') return;
    let got = false;
    let saz = 0, salt = 0, init = false;
    const on = (ev: DeviceOrientationEvent) => {
      const compass = (ev as any).webkitCompassHeading as number | undefined;
      if (ev.beta === null || ev.gamma === null) return;
      // Only an absolute heading can be related to the sky.
      const alpha = compass !== undefined ? 360 - compass : ev.absolute && ev.alpha !== null ? ev.alpha : null;
      if (alpha === null) return;
      got = true;
      const a = alpha * RAD, b = ev.beta * RAD, c = ev.gamma * RAD;
      // Direction the back of the device faces, in east / north / up.
      const vx = -(Math.sin(c) * Math.cos(a) + Math.cos(c) * Math.sin(b) * Math.sin(a));
      const vy = -(Math.sin(c) * Math.sin(a) - Math.cos(c) * Math.sin(b) * Math.cos(a));
      const vz = -Math.cos(c) * Math.cos(b);
      const alt = Math.asin(clamp(vz, -1, 1)) / RAD;
      const az = (Math.atan2(vx, vy) / RAD + 360) % 360;
      if (!init) (saz = az), (salt = alt), (init = true);
      // Light smoothing; azimuth along the shortest arc.
      saz = (saz + ((((az - saz + 540) % 360) - 180) * 0.25) + 360) % 360;
      salt += (alt - salt) * 0.25;
      setSensor('on');
      setView((v) => ({ az: saz, alt: clamp(salt, -25, 89), fov: Math.min(v.fov, 80) }));
    };
    window.addEventListener('deviceorientationabsolute' as any, on);
    window.addEventListener('deviceorientation', on);
    const timer = setTimeout(() => !got && setSensor('silent'), 2500);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('deviceorientationabsolute' as any, on);
      window.removeEventListener('deviceorientation', on);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensor === 'on' || sensor === 'asking']);

  const toggleSensor = async () => {
    if (sensor === 'on' || sensor === 'asking') return setSensor('off');
    const D = (window as any).DeviceOrientationEvent;
    if (!D) return setSensor('unsupported');
    try {
      // 'prompt' or anything else undecided: listen anyway and report honestly if nothing arrives.
      if (typeof D.requestPermission === 'function' && (await D.requestPermission()) === 'denied') return setSensor('denied');
    } catch {
      return setSensor('denied');
    }
    setSensor('asking');
  };
  const sensorMsg =
    sensor === 'asking' ? 'Waiting for the orientation sensor…'
    : sensor === 'on' ? 'Following your phone. Compass accuracy varies — expect several degrees of error.'
    : sensor === 'denied' ? 'Motion access was denied. Allow it in the browser settings to use this.'
    : sensor === 'unsupported' ? 'This browser has no orientation sensor API.'
    : sensor === 'silent' ? 'No absolute orientation was reported by this device. Drag the chart instead.'
    : '';

  return (
    <div className="sky-stage" ref={wrap}>
      <canvas
        ref={canvas}
        style={{ width: '100%', height: '100%', touchAction: 'none', cursor: 'grab' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onWheel={onWheel}
        role="img"
        aria-label={`Sky chart for latitude ${lat.toFixed(1)}, longitude ${lon.toFixed(1)}. ${bodies.filter((b) => b.alt > 0).map((b) => b.name).join(', ') || 'No solar system bodies'} above the horizon.`}
      />
      <div className="globe-hud tl">
        <div className="lbl">{isDome ? 'All sky · zenith centred' : `Looking ${Math.round(view.az) % 360}° ${compass16(view.az)} · ${view.alt >= 0 ? '+' : ''}${Math.round(view.alt)}°`}</div>
        <div className="hud-v num">{bodies[0].alt > -0.833 ? 'DAYLIGHT' : bodies[0].alt > -6 ? 'CIVIL TWILIGHT' : bodies[0].alt > -12 ? 'NAUTICAL TWILIGHT' : bodies[0].alt > -18 ? 'ASTRO TWILIGHT' : 'DARK'} · FOV {Math.round(Math.min(view.fov, 180))}°</div>
      </div>
      <div className="globe-ctl">
        <button className={`ibtn ${isDome ? 'on' : ''}`} onClick={() => (setSensor('off'), setView(DOME))} title="Whole sky" aria-label="Show the whole sky"><Icon name="eye" /></button>
        <button className="ibtn" onClick={() => setView((v) => ({ ...v, alt: Math.min(v.alt, 89), fov: clamp(v.fov * 0.7, 20, 184) }))} aria-label="Zoom in"><Icon name="plus" /></button>
        <button className="ibtn" onClick={() => setView((v) => ({ ...v, fov: clamp(v.fov / 0.7, 20, 184) }))} aria-label="Zoom out"><Icon name="minus" /></button>
        <button className={`ibtn ${sensor === 'on' || sensor === 'asking' ? 'on' : ''}`} onClick={() => void toggleSensor()} title="Point your phone at the sky" aria-label="Point your phone at the sky" aria-pressed={sensor === 'on'}><Icon name="target" /></button>
      </div>
      {sensorMsg && <div className="sky-msg" role="status">{sensorMsg}</div>}
    </div>
  );
}

/** Moon disc with its lit limb turned toward the Sun's position on the chart. */
function drawMoon(g: CanvasRenderingContext2D, x: number, y: number, r: number, illum: number, toSun: number, lit: string, dark: string) {
  g.save();
  g.translate(x, y);
  g.rotate(toSun);
  g.fillStyle = dark;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = lit;
  g.beginPath();
  // Lit half faces +x; the terminator is an ellipse whose width follows the illuminated fraction.
  g.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
  const k = 1 - 2 * illum;
  g.ellipse(0, 0, Math.abs(k) * r, r, 0, Math.PI / 2, -Math.PI / 2, k < 0);
  g.fill();
  g.strokeStyle = lit;
  g.lineWidth = 0.75;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

export type { BodyState };
