import { useEffect, useRef, useState } from 'react';
import { landRings, borderLines } from '../../viz/world';
import { subsolarPoint, terminatorLat } from '../../core/astro';
import { palette, useSettings, type Palette } from '../../core/settings';
import { clamp, norm180 } from '../../core/geo';
import { Icon, reducedMotion, useSize } from '../../ui';
import type { IntelCat } from '../../sources/intel';
import { CAT_SHAPE, catDef, type Shape } from './filters';

export interface Marker {
  id: string;
  lat: number;
  lon: number;
  cat: IntelCat;
  sig: number;
  title: string;
  time: number;
  /** Earthquake magnitude, when the marker is one. */
  mag?: number;
  /** 0–1 draw opacity (used by timeline replay). */
  alpha?: number;
}

interface Props {
  markers: Marker[];
  selected?: string | null;
  onSelect(id: string): void;
  me: { lat: number; lon: number; gps: boolean };
  /** Change `n` to re-centre on a point. */
  focus?: { lat: number; lon: number; n: number } | null;
}

interface View {
  lon: number;
  lat: number;
  z: number;
}

export const catColor = (p: Palette, c: IntelCat): string => {
  const k = catDef(c).color;
  return (p as unknown as Record<string, string>)[k] ?? p.tx1;
};

export function glyph(ctx: CanvasRenderingContext2D, shape: Shape, x: number, y: number, r: number) {
  ctx.beginPath();
  if (shape === 'circle' || shape === 'ring') ctx.arc(x, y, r, 0, Math.PI * 2);
  else if (shape === 'diamond') { ctx.moveTo(x, y - r * 1.25); ctx.lineTo(x + r * 1.25, y); ctx.lineTo(x, y + r * 1.25); ctx.lineTo(x - r * 1.25, y); ctx.closePath(); }
  else if (shape === 'square') ctx.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
  else if (shape === 'tri') { ctx.moveTo(x, y - r * 1.2); ctx.lineTo(x + r * 1.15, y + r * 0.9); ctx.lineTo(x - r * 1.15, y + r * 0.9); ctx.closePath(); }
  else { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); }
}

const fmtLL = (lat: number, lon: number) => `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;

/**
 * Equirectangular world map on canvas. Geometry is bundled (works offline);
 * the day/night terminator is computed on-device. Drag to pan, wheel or pinch
 * to zoom, tap a marker to select it.
 */
export function WorldMap({ markers, selected, onSelect, me, focus }: Props) {
  const s = useSettings();
  const [wrapRef, size] = useSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const view = useRef<View>({ lon: me.lon, lat: clamp(me.lat, -40, 50), z: 1 });
  const hits = useRef<{ x: number; y: number; r: number; m: Marker }[]>([]);
  const props = useRef({ markers, selected, me });
  props.current = { markers, selected, me };
  const api = useRef<{ redraw(base?: boolean): void; zoomBy(f: number, px?: number, py?: number): void; centre(lat: number, lon: number, z?: number): void }>({ redraw() {}, zoomBy() {}, centre() {} });
  const [readout, setReadout] = useState('');
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const { w, h } = size;
    if (!canvas || w < 40 || h < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const base = (baseRef.current ??= document.createElement('canvas'));
    base.width = canvas.width;
    base.height = canvas.height;
    const ctx = canvas.getContext('2d')!;
    const bctx = base.getContext('2d')!;
    const p = palette();
    const v = view.current;
    const minZ = Math.max(1, h / (w / 2));
    const maxZ = 48;

    const ppd = () => (w / 360) * v.z;
    const fix = () => {
      v.z = clamp(v.z, minZ, maxZ);
      const half = h / (2 * ppd());
      v.lat = half >= 90 ? 0 : clamp(v.lat, -90 + half, 90 - half);
      v.lon = norm180(v.lon);
    };
    /** World copies (multiples of 360°) that intersect the viewport. */
    const copies = () => {
      const span = w / ppd() / 2;
      const out: number[] = [];
      for (let k = -1; k <= 1; k++) if (-180 + 360 * k < v.lon + span && 180 + 360 * k > v.lon - span) out.push(k * 360);
      return out;
    };
    const X = (lon: number) => w / 2 + (lon - v.lon) * ppd();
    const Y = (lat: number) => h / 2 - (lat - v.lat) * ppd();
    const unproject = (px: number, py: number): [number, number] => [v.lat - (py - h / 2) / ppd(), v.lon + (px - w / 2) / ppd()];

    const drawBase = () => {
      fix();
      const c = bctx;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = p.bg0;
      c.fillRect(0, 0, w, h);
      const offs = copies();
      // Graticule
      const step = v.z >= 12 ? 5 : v.z >= 5 ? 10 : v.z >= 2.2 ? 15 : 30;
      c.lineWidth = 1;
      c.strokeStyle = p.line;
      c.beginPath();
      for (const o of offs) for (let lon = -180; lon <= 180; lon += step) { const x = Math.round(X(lon + o)) + 0.5; c.moveTo(x, 0); c.lineTo(x, h); }
      for (let lat = -90; lat <= 90; lat += step) { const y = Math.round(Y(lat)) + 0.5; c.moveTo(0, y); c.lineTo(w, y); }
      c.stroke();
      // Land
      c.fillStyle = p.bg3;
      c.strokeStyle = p.line3;
      c.lineWidth = 0.8;
      for (const o of offs) {
        c.beginPath();
        for (const ring of landRings) {
          for (let i = 0; i < ring.length; i++) {
            const x = X(ring[i][0] + o), y = Y(ring[i][1]);
            if (i) c.lineTo(x, y); else c.moveTo(x, y);
          }
          c.closePath();
        }
        c.fill();
        c.stroke();
        c.beginPath();
        for (const line of borderLines) for (let i = 0; i < line.length; i++) {
          const x = X(line[i][0] + o), y = Y(line[i][1]);
          if (i) c.lineTo(x, y); else c.moveTo(x, y);
        }
        c.strokeStyle = p.line2;
        c.lineWidth = 0.6;
        c.stroke();
        c.strokeStyle = p.line3;
        c.lineWidth = 0.8;
      }
      // Equator and prime meridian emphasis
      c.strokeStyle = p.line2;
      c.setLineDash([2, 4]);
      c.beginPath();
      c.moveTo(0, Math.round(Y(0)) + 0.5);
      c.lineTo(w, Math.round(Y(0)) + 0.5);
      c.stroke();
      c.setLineDash([]);
      // Night side
      const sub = subsolarPoint(Date.now());
      const darkPole = sub.lat > 0 ? -90 : 90;
      for (const o of offs) {
        c.beginPath();
        for (let lon = -180; lon <= 180; lon += 2) {
          const x = X(lon + o), y = Y(terminatorLat(sub, lon));
          if (lon === -180) c.moveTo(x, y); else c.lineTo(x, y);
        }
        c.strokeStyle = p.tx3;
        c.lineWidth = 0.8;
        c.stroke();
        c.lineTo(X(180 + o), Y(darkPole));
        c.lineTo(X(-180 + o), Y(darkPole));
        c.closePath();
        c.fillStyle = 'rgba(0,0,0,0.42)';
        c.fill();
        // Subsolar point
        const sx = X(sub.lon + o), sy = Y(sub.lat);
        c.strokeStyle = p.warn;
        c.globalAlpha = 0.8;
        c.beginPath();
        c.arc(sx, sy, 3, 0, Math.PI * 2);
        for (let a = 0; a < 8; a++) { const t = (a * Math.PI) / 4; c.moveTo(sx + Math.cos(t) * 5, sy + Math.sin(t) * 5); c.lineTo(sx + Math.cos(t) * 7.500, sy + Math.sin(t) * 7.500); }
        c.stroke();
        c.globalAlpha = 1;
      }
      // Graticule labels
      c.font = `9px ${p.mono}`;
      c.fillStyle = p.tx3;
      c.textBaseline = 'top';
      for (const o of offs) for (let lon = -180; lon < 180; lon += step * 2) {
        const x = X(lon + o);
        if (x > 12 && x < w - 24) c.fillText(`${Math.abs(lon)}${lon === 0 || Math.abs(lon) === 180 ? '' : lon > 0 ? 'E' : 'W'}`, x + 3, 3);
      }
      c.textBaseline = 'middle';
      for (let lat = -60; lat <= 60; lat += step * 2) {
        const y = Y(lat);
        if (y > 16 && y < h - 20) c.fillText(`${Math.abs(lat)}${lat === 0 ? '' : lat > 0 ? 'N' : 'S'}`, 3, y - 6);
      }
      const [clat, clon] = [v.lat, v.lon];
      setReadout(`CTR ${fmtLL(clat, clon)} · Z${v.z.toFixed(1)}`);
    };

    const drawFrame = (t: number) => {
      const { markers: ms, selected: sel, me: pos } = props.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(base, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const offs = copies();
      const list: typeof hits.current = [];
      const pulse = reducedMotion() ? 0.5 : (t % 2200) / 2200;
      const labels: { x: number; y: number; text: string; c: string }[] = [];
      const sorted = [...ms].sort((a, b) => a.sig - b.sig);
      for (const m of sorted) {
        const col = catColor(p, m.cat);
        const r = 2.2 + m.sig * 1.25 + Math.min(2.5, Math.log2(v.z) * 0.6);
        const y = Y(m.lat);
        if (y < -10 || y > h + 10) continue;
        for (const o of offs) {
          const x = X(m.lon + o);
          if (x < -10 || x > w + 10) continue;
          const shape = CAT_SHAPE[m.cat];
          if (m.sig >= 4) {
            ctx.beginPath();
            ctx.arc(x, y, r + 3 + pulse * 9, 0, Math.PI * 2);
            ctx.strokeStyle = col;
            ctx.globalAlpha = 0.55 * (1 - pulse);
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
          glyph(ctx, shape, x, y, r);
          if (shape === 'cross') {
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.800;
            ctx.stroke();
          } else {
            ctx.fillStyle = col;
            ctx.globalAlpha = shape === 'ring' ? 0.12 : 0.1 + m.sig * 0.11;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.strokeStyle = col;
            ctx.lineWidth = m.sig >= 3 ? 1.5 : 1;
            ctx.stroke();
          }
          list.push({ x, y, r, m });
          if (m.sig >= 3 && v.z >= 2.4) labels.push({ x: x + r + 4, y, text: m.title.length > 30 ? m.title.slice(0, 29) + '…' : m.title, c: col });
        }
      }
      // Labels for significant events once zoomed in, skipping overlaps.
      ctx.font = `9.5px ${p.mono}`;
      ctx.textBaseline = 'middle';
      const used: { x: number; y: number; w: number }[] = [];
      for (const l of labels.reverse().slice(0, 40)) {
        const tw = ctx.measureText(l.text).width;
        if (l.x + tw > w - 2 || used.some((u) => Math.abs(u.y - l.y) < 11 && l.x < u.x + u.w && u.x < l.x + tw)) continue;
        used.push({ x: l.x, y: l.y, w: tw });
        ctx.fillStyle = p.bg0;
        ctx.globalAlpha = 0.72;
        ctx.fillRect(l.x - 2, l.y - 6, tw + 4, 12);
        ctx.globalAlpha = 1;
        ctx.fillStyle = p.tx1;
        ctx.fillText(l.text, l.x, l.y);
        if (used.length >= 14) break;
      }
      // Own position
      for (const o of offs) {
        const x = Math.round(X(pos.lon + o)) + 0.5, y = Math.round(Y(pos.lat)) + 0.5;
        if (x < -20 || x > w + 20) continue;
        ctx.strokeStyle = p.ac;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x - 9, y); ctx.lineTo(x - 3, y); ctx.moveTo(x + 3, y); ctx.lineTo(x + 9, y);
        ctx.moveTo(x, y - 9); ctx.lineTo(x, y - 3); ctx.moveTo(x, y + 3); ctx.lineTo(x, y + 9);
        ctx.stroke();
        ctx.fillStyle = p.ac;
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
        if (!pos.gps) { ctx.setLineDash([2, 2]); ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
      }
      // Selection reticle
      const selHit = sel ? list.filter((q) => q.m.id === sel) : [];
      for (const q of selHit) {
        const rr = q.r + 6 + (reducedMotion() ? 0 : Math.sin((t / 2200) * Math.PI * 2) * 1.5);
        ctx.strokeStyle = p.tx0;
        ctx.lineWidth = 1.2;
        const g = rr * 0.45;
        ctx.beginPath();
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
          ctx.moveTo(q.x + sx * rr, q.y + sy * (rr - g));
          ctx.lineTo(q.x + sx * rr, q.y + sy * rr);
          ctx.lineTo(q.x + sx * (rr - g), q.y + sy * rr);
        }
        ctx.stroke();
      }
      hits.current = list;
    };

    let raf = 0;
    let last = 0;
    let running = false;
    const needsLoop = () => !reducedMotion() && !document.hidden && (!!props.current.selected || props.current.markers.some((m) => m.sig >= 4));
    const loop = (t: number) => {
      if (!needsLoop()) { running = false; drawFrame(t); return; }
      if (t - last > 66) { last = t; drawFrame(t); }
      raf = requestAnimationFrame(loop);
    };
    const kick = () => {
      if (running) return;
      if (needsLoop()) { running = true; raf = requestAnimationFrame(loop); }
    };
    const redraw = (rebuild = true) => {
      if (rebuild) drawBase();
      drawFrame(performance.now());
      kick();
    };
    const zoomBy = (f: number, px = w / 2, py = h / 2) => {
      const [lat, lon] = unproject(px, py);
      v.z = clamp(v.z * f, minZ, maxZ);
      v.lon = lon - (px - w / 2) / ppd();
      v.lat = lat + (py - h / 2) / ppd();
      redraw();
    };
    const centre = (lat: number, lon: number, z?: number) => {
      v.lat = lat;
      v.lon = lon;
      if (z) v.z = Math.max(v.z, z);
      redraw();
    };
    api.current = { redraw, zoomBy, centre };
    redraw();

    // ── Interaction ──
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;
    let multi = false;
    const local = (e: PointerEvent | WheelEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const nearest = (x: number, y: number, slop: number) => {
      let best: (typeof hits.current)[number] | null = null;
      let bd = Infinity;
      for (const q of hits.current) {
        const d = Math.hypot(q.x - x, q.y - y) - q.r;
        if (d > slop) continue;
        // Prefer the closer marker; break near-ties in favour of significance.
        const score = d - q.m.sig * 1.5;
        if (score < bd) { bd = score; best = q; }
      }
      return best;
    };
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      if (pts.size === 1) { moved = 0; multi = false; }
      if (pts.size === 2) {
        multi = true;
        const [a, b] = [...pts.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
      setTip(null);
    };
    const move = (e: PointerEvent) => {
      const cur = local(e);
      const prev = pts.get(e.pointerId);
      if (!prev) {
        if (e.pointerType === 'mouse') {
          const hit = nearest(cur.x, cur.y, 6);
          canvas.style.cursor = hit ? 'pointer' : 'grab';
          setTip(hit ? { x: hit.x, y: hit.y, text: hit.m.title } : null);
        }
        return;
      }
      pts.set(e.pointerId, cur);
      if (pts.size === 1) {
        const dx = cur.x - prev.x, dy = cur.y - prev.y;
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 6) {
          v.lon -= dx / ppd();
          v.lat += dy / ppd();
          redraw();
        }
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0) zoomBy(d / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
        pinch = d;
      }
    };
    const up = (e: PointerEvent) => {
      const had = pts.get(e.pointerId);
      pts.delete(e.pointerId);
      if (had && !multi && moved <= 6) {
        const hit = nearest(had.x, had.y, e.pointerType === 'mouse' ? 6 : 16);
        if (hit) onSelectRef.current(hit.m.id);
      }
      if (pts.size < 2) pinch = 0;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = local(e);
      zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), c.x, c.y);
    };
    const key = (e: KeyboardEvent) => {
      const stepDeg = 40 / ppd();
      if (e.key === 'ArrowLeft') v.lon -= stepDeg;
      else if (e.key === 'ArrowRight') v.lon += stepDeg;
      else if (e.key === 'ArrowUp') v.lat += stepDeg;
      else if (e.key === 'ArrowDown') v.lat -= stepDeg;
      else if (e.key === '+' || e.key === '=') return void (e.preventDefault(), zoomBy(1.5));
      else if (e.key === '-') return void (e.preventDefault(), zoomBy(1 / 1.5));
      else return;
      e.preventDefault();
      redraw();
    };
    const leave = () => setTip(null);
    const vis = () => kick();
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('keydown', key);
    document.addEventListener('visibilitychange', vis);
    // The terminator moves a quarter of a degree a minute.
    const tick = setInterval(() => !document.hidden && redraw(), 5 * 60_000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(tick);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('keydown', key);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [size, s.theme, s.accent, s.motion]);

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Marker / selection / position changes only need the overlay redrawn.
  useEffect(() => api.current.redraw(false), [markers, selected, me.lat, me.lon, me.gps]);
  useEffect(() => {
    if (focus) api.current.centre(focus.lat, focus.lon, 3.5);
  }, [focus?.n]);

  return (
    <div className="intel-map" ref={wrapRef}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', cursor: 'grab' }} tabIndex={0} role="application" aria-label={`World map with ${markers.length} event markers. Arrow keys pan, plus and minus zoom. The event list below is the accessible equivalent.`} />
      {tip && <div className="intel-tip" style={{ left: clamp(tip.x + 10, 4, Math.max(4, size.w - 200)), top: Math.max(4, tip.y - 26) }}>{tip.text}</div>}
      <div className="intel-readout num">{readout} · {markers.length} PLOTTED</div>
      <div className="intel-ctl">
        <button className="ibtn" onClick={() => api.current.zoomBy(1.6)} aria-label="Zoom in" title="Zoom in"><Icon name="plus" /></button>
        <button className="ibtn" onClick={() => api.current.zoomBy(1 / 1.6)} aria-label="Zoom out" title="Zoom out"><Icon name="minus" /></button>
        <button className="ibtn" onClick={() => { view.current.z = 1; view.current.lat = 0; api.current.redraw(); }} aria-label="Show whole world" title="Whole world"><Icon name="intel" /></button>
        <button className="ibtn" onClick={() => api.current.centre(me.lat, me.lon, 4)} aria-label="Centre on my position" title="My position"><Icon name="locate" /></button>
      </div>
    </div>
  );
}
