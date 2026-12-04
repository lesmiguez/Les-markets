import { useEffect, useRef } from 'react';
import { landRings, borderLines } from '../../viz/world';
import { palette, useSettings, type Palette } from '../../core/settings';
import { subsolarPoint } from '../../core/astro';
import { destination, clamp } from '../../core/geo';
import { positionAt, groundTrack, footprintKm, sunlit, type Sat, type SatPos } from '../../core/orbit';
import { useSize } from '../../ui';
import { ISS_ID } from '../../sources/space';

/**
 * Orbital display: an orthographic globe (drag to rotate, pinch/wheel to zoom)
 * or a flat equirectangular chart, both with the real day/night terminator.
 * Everything drawn is either bundled geometry or an SGP4 propagation of
 * published elements; the canvas redraws once a second and on interaction,
 * never in a free-running animation loop.
 */

export interface GlobePad {
  lat: number;
  lon: number;
  name: string;
}
export interface GlobeAircraft {
  lat: number;
  lon: number;
}

interface Props {
  sats: Sat[];
  /** Optional dense layer (e.g. Starlink) drawn as faint points. */
  swarm?: Sat[];
  selected: number | null;
  onSelect: (id: number | null) => void;
  observer: { lat: number; lon: number };
  pads: GlobePad[];
  flat: boolean;
  follow: boolean;
  /** Bumped by the parent to re-centre on the observer. */
  recenter: number;
  zoomCmd: { n: number; dir: 1 | -1 };
}

const D2R = Math.PI / 180;
const RE = 6371;

interface Hit {
  id: number;
  x: number;
  y: number;
}

function rgba(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(f, 16);
  if (Number.isNaN(n)) return hex;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function Globe({ sats, swarm, selected, onSelect, observer, pads, flat, follow, recenter, zoomCmd }: Props) {
  const [wrapRef, size] = useSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const s = useSettings();
  const st = useRef({
    lon: observer.lon,
    lat: clamp(observer.lat * 0.55, -50, 50),
    zoom: 1,
    pal: null as Palette | null,
    pos: new Map<number, SatPos & { lit: boolean }>(),
    swarmPos: [] as { lat: number; lon: number; alt: number }[],
    tracks: { id: -1, t: 0, past: [] as [number, number][][], future: [] as [number, number][][] },
    hits: [] as Hit[],
    shade: null as HTMLCanvasElement | null,
    tick: 0,
    raf: 0,
  });
  // Latest props for the imperative draw path.
  const props = useRef({ sats, swarm, selected, observer, pads, flat, follow });
  props.current = { sats, swarm, selected, observer, pads, flat, follow };

  const schedule = () => {
    const S = st.current;
    if (S.raf) return;
    S.raf = requestAnimationFrame(() => {
      S.raf = 0;
      draw();
    });
  };

  function compute(now: number) {
    const S = st.current;
    const P = props.current;
    S.pos.clear();
    for (const sat of P.sats) {
      const p = positionAt(sat, now);
      if (p) S.pos.set(sat.id, { ...p, lit: sunlit(p.eci, now) });
    }
    if (P.swarm?.length && (S.tick % 5 === 0 || S.swarmPos.length !== P.swarm.length)) {
      S.swarmPos = [];
      for (const sat of P.swarm) {
        const p = positionAt(sat, now);
        if (p) S.swarmPos.push({ lat: p.lat, lon: p.lon, alt: p.altKm });
      }
    } else if (!P.swarm?.length) S.swarmPos = [];
    const trackId = P.selected ?? ISS_ID;
    const sat = P.sats.find((x) => x.id === trackId);
    if (!sat) S.tracks = { id: -1, t: 0, past: [], future: [] };
    else if (S.tracks.id !== trackId || now - S.tracks.t > 20_000) {
      const span = Math.min(sat.periodMin, 240);
      S.tracks = { id: trackId, t: now, past: groundTrack(sat, now - span * 0.5 * 60000, span * 0.5, 45), future: groundTrack(sat, now, span, 45) };
    }
    if (P.follow) {
      const p = S.pos.get(trackId);
      if (p) {
        S.lon = p.lon;
        S.lat = clamp(p.lat, -80, 80);
      }
    }
    S.tick++;
  }

  function draw() {
    const cv = canvasRef.current;
    const S = st.current;
    const P = props.current;
    if (!cv || !size.w || !size.h) return;
    const pal = (S.pal ??= palette());
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = size.w, h = size.h;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = 'round';
    const now = Date.now();
    const sun = subsolarPoint(now);
    const hits: Hit[] = [];
    const trackId = P.selected ?? ISS_ID;
    const font = (px: number, wt = 500) => `${wt} ${px}px ${pal.mono || 'monospace'}`;

    // ── Projection ──
    let project: (lat: number, lon: number, r?: number) => [number, number, boolean];
    let cx = w / 2, cy = h / 2, R = 0;
    let fx = 0, fy = 0, fw = 0, fh = 0;
    const φ0 = S.lat * D2R, λ0 = S.lon * D2R;
    const sφ0 = Math.sin(φ0), cφ0 = Math.cos(φ0);
    const toView = (lat: number, lon: number): [number, number, number] => {
      const φ = lat * D2R, dλ = lon * D2R - λ0;
      const cφ = Math.cos(φ), sφ = Math.sin(φ), cd = Math.cos(dλ);
      return [cφ * Math.sin(dλ), cφ0 * sφ - sφ0 * cφ * cd, sφ0 * sφ + cφ0 * cφ * cd];
    };
    if (P.flat) {
      fw = Math.min(w, h * 2);
      fh = fw / 2;
      fx = (w - fw) / 2;
      fy = (h - fh) / 2;
      project = (lat, lon) => [fx + ((lon + 180) / 360) * fw, fy + ((90 - lat) / 180) * fh, true];
    } else {
      R = (Math.min(w, h) / 2) * 0.8 * S.zoom;
      project = (lat, lon, r = 1) => {
        const [x, y, z] = toView(lat, lon);
        const vis = z > 0 || Math.hypot(x * r, y * r) > 1.001;
        return [cx + x * r * R, cy - y * r * R, vis];
      };
    }

    // ── Earth ──
    if (P.flat) {
      ctx.fillStyle = pal.bg2;
      ctx.fillRect(fx, fy, fw, fh);
      ctx.save();
      ctx.beginPath();
      ctx.rect(fx, fy, fw, fh);
      ctx.clip();
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let lon = -150; lon <= 150; lon += 30) { const x = fx + ((lon + 180) / 360) * fw; ctx.moveTo(x, fy); ctx.lineTo(x, fy + fh); }
      for (let lat = -60; lat <= 60; lat += 30) { const y = fy + ((90 - lat) / 180) * fh; ctx.moveTo(fx, y); ctx.lineTo(fx + fw, y); }
      ctx.stroke();
      ctx.beginPath();
      for (const ring of landRings) {
        for (let i = 0; i < ring.length; i++) {
          const x = fx + ((ring[i][0] + 180) / 360) * fw, y = fy + ((90 - ring[i][1]) / 180) * fh;
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        ctx.closePath();
      }
      ctx.fillStyle = pal.bg4;
      ctx.fill();
      ctx.strokeStyle = pal.line3;
      ctx.lineWidth = 0.7;
      ctx.stroke();
      // Night side, sampled on a coarse grid and scaled up (smooth twilight band).
      const NW = 144, NH = 72;
      const off = (S.shade ??= document.createElement('canvas'));
      off.width = NW; off.height = NH;
      const octx = off.getContext('2d')!;
      const img = octx.createImageData(NW, NH);
      const ss = Math.sin(sun.lat * D2R), cs = Math.cos(sun.lat * D2R);
      for (let j = 0; j < NH; j++) {
        const lat = (90 - ((j + 0.5) / NH) * 180) * D2R;
        const sl = Math.sin(lat), cl = Math.cos(lat);
        for (let i = 0; i < NW; i++) {
          const lon = ((i + 0.5) / NW) * 360 - 180;
          const d = ss * sl + cs * cl * Math.cos((lon - sun.lon) * D2R);
          img.data[(j * NW + i) * 4 + 3] = clamp((0.06 - d) / 0.24, 0, 1) * 150;
        }
      }
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, fx, fy, fw, fh);
      ctx.restore();
      ctx.strokeStyle = pal.line3;
      ctx.lineWidth = 1;
      ctx.strokeRect(fx + 0.5, fy + 0.5, fw - 1, fh - 1);
    } else {
      // Restrained limb glow.
      const glow = ctx.createRadialGradient(cx, cy, R * 0.98, cx, cy, R * 1.12);
      glow.addColorStop(0, rgba(pal.ac, 0.16));
      glow.addColorStop(1, rgba(pal.ac, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.12, 0, Math.PI * 2);
      ctx.fill();
      const ocean = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
      ocean.addColorStop(0, pal.bg3);
      ocean.addColorStop(1, pal.bg1);
      ctx.fillStyle = ocean;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();
      // Graticule
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const seg = (pts: [number, number][]) => {
        let pen = false;
        for (const [lat, lon] of pts) {
          const [x, y, z] = toView(lat, lon);
          if (z > 0) { if (pen) ctx.lineTo(cx + x * R, cy - y * R); else ctx.moveTo(cx + x * R, cy - y * R); pen = true; } else pen = false;
        }
      };
      for (let lon = -180; lon < 180; lon += 30) { const pts: [number, number][] = []; for (let lat = -90; lat <= 90; lat += 5) pts.push([lat, lon]); seg(pts); }
      for (let lat = -60; lat <= 60; lat += 30) { const pts: [number, number][] = []; for (let lon = -180; lon <= 180; lon += 5) pts.push([lat, lon]); seg(pts); }
      ctx.stroke();
      // Land: hidden vertices are slid to the limb so partially visible outlines still close.
      ctx.beginPath();
      for (const ring of landRings) {
        let any = false;
        const pts: number[] = [];
        for (const [lon, lat] of ring) {
          let [x, y, z] = toView(lat, lon);
          if (z > 0) any = true;
          else { const l = Math.hypot(x, y) || 1; x /= l; y /= l; }
          pts.push(cx + x * R, cy - y * R);
        }
        if (!any) continue;
        ctx.moveTo(pts[0], pts[1]);
        for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
        ctx.closePath();
      }
      ctx.fillStyle = pal.bg4;
      ctx.fill();
      ctx.strokeStyle = pal.line3;
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.strokeStyle = pal.line2;
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      for (const line of borderLines) {
        let pen = false;
        for (const [lon, lat] of line) {
          const [x, y, z] = toView(lat, lon);
          if (z > 0) { if (pen) ctx.lineTo(cx + x * R, cy - y * R); else ctx.moveTo(cx + x * R, cy - y * R); pen = true; } else pen = false;
        }
      }
      ctx.stroke();
      // Night hemisphere.
      const [sx, sy, sz] = toView(sun.lat, sun.lon);
      const N = 96;
      const off = (S.shade ??= document.createElement('canvas'));
      off.width = N; off.height = N;
      const octx = off.getContext('2d')!;
      const img = octx.createImageData(N, N);
      for (let j = 0; j < N; j++) {
        const ny = 1 - ((j + 0.5) / N) * 2;
        for (let i = 0; i < N; i++) {
          const nx = ((i + 0.5) / N) * 2 - 1;
          const r2 = nx * nx + ny * ny;
          const nz = r2 >= 1 ? 0 : Math.sqrt(1 - r2);
          const d = nx * sx + ny * sy + nz * sz;
          img.data[(j * N + i) * 4 + 3] = clamp((0.06 - d) / 0.24, 0, 1) * 165;
        }
      }
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, cx - R, cy - R, R * 2, R * 2);
      ctx.restore();
      ctx.strokeStyle = rgba(pal.ac, 0.55);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Polyline helper that breaks at hidden points and antimeridian jumps.
    const path = (pts: [number, number][], r = 1) => {
      let pen = false, px = 0;
      for (const [lat, lon] of pts) {
        const [x, y, vis] = project(lat, lon, r);
        const jump = P.flat && pen && Math.abs(x - px) > fw / 2;
        if (vis && !jump) { if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y); pen = true; } else if (vis) { ctx.moveTo(x, y); pen = true; } else pen = false;
        px = x;
      }
    };

    // ── Sub-solar point ──
    {
      const [x, y, vis] = project(sun.lat, sun.lon);
      if (vis) {
        ctx.strokeStyle = pal.warn;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        for (let a = 0; a < 8; a++) { const t = (a * Math.PI) / 4; ctx.moveTo(x + Math.cos(t) * 5.5, y + Math.sin(t) * 5.5); ctx.lineTo(x + Math.cos(t) * 8, y + Math.sin(t) * 8); }
        ctx.stroke();
      }
    }

    // ── Tracked object: ground track + footprint ──
    const tp = S.pos.get(trackId);
    if (S.tracks.id === trackId) {
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = rgba(pal.ac, 0.45);
      ctx.beginPath();
      S.tracks.past.forEach((sg) => path(sg));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = rgba(pal.ac, 0.9);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      S.tracks.future.forEach((sg) => path(sg));
      ctx.stroke();
    }
    if (tp) {
      const fr = footprintKm(tp.altKm);
      if (fr < 9000) {
        const ring: [number, number][] = [];
        for (let b = 0; b <= 360; b += 6) ring.push(destination(tp.lat, tp.lon, b, fr));
        ctx.strokeStyle = rgba(pal.ac, 0.5);
        ctx.fillStyle = rgba(pal.ac, 0.06);
        ctx.lineWidth = 1;
        ctx.beginPath();
        path(ring);
        ctx.stroke();
        if (!P.flat) ctx.fill();
      }
    }

    // ── Launch pads ──
    ctx.fillStyle = pal.vio;
    for (const pad of P.pads) {
      const [x, y, vis] = project(pad.lat, pad.lon);
      if (!vis) continue;
      ctx.beginPath();
      ctx.moveTo(x, y - 4.5);
      ctx.lineTo(x + 4, y + 3);
      ctx.lineTo(x - 4, y + 3);
      ctx.closePath();
      ctx.fill();
    }

    // ── Observer ──
    {
      const [x, y, vis] = project(P.observer.lat, P.observer.lon);
      if (vis) {
        ctx.strokeStyle = pal.ok;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.moveTo(x - 8, y); ctx.lineTo(x - 5, y); ctx.moveTo(x + 5, y); ctx.lineTo(x + 8, y);
        ctx.moveTo(x, y - 8); ctx.lineTo(x, y - 5); ctx.moveTo(x, y + 5); ctx.lineTo(x, y + 8);
        ctx.stroke();
      }
    }

    // ── Dense swarm layer ──
    if (S.swarmPos.length) {
      ctx.fillStyle = rgba(pal.blue, 0.55);
      for (const p of S.swarmPos) {
        const [x, y, vis] = project(p.lat, p.lon, P.flat ? 1 : 1 + p.alt / RE);
        if (vis && x > 0 && x < w && y > 0 && y < h) ctx.fillRect(x - 0.6, y - 0.6, 1.3, 1.3);
      }
    }

    // ── Satellites ──
    const labels: { x: number; y: number; text: string; color: string }[] = [];
    for (const sat of P.sats) {
      const p = S.pos.get(sat.id);
      if (!p) continue;
      const r = P.flat ? 1 : 1 + p.altKm / RE;
      const [x, y, vis] = project(p.lat, p.lon, r);
      if (!vis || x < -4 || x > w + 4 || y < -4 || y > h + 4) continue;
      hits.push({ id: sat.id, x, y });
      const isSel = sat.id === P.selected;
      const isIss = sat.id === ISS_ID;
      if (isSel || isIss) {
        // Tether from the surface point to the object, to read altitude on the globe.
        if (!P.flat) {
          const [gx, gy, gvis] = project(p.lat, p.lon, 1);
          if (gvis) {
            ctx.strokeStyle = rgba(isSel ? pal.tx0 : pal.ac, 0.4);
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(x, y); ctx.stroke();
          }
        }
        const c = isSel ? pal.tx0 : pal.ac;
        ctx.fillStyle = c;
        ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = rgba(c, 0.7);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
        if (isSel) { ctx.beginPath(); ctx.moveTo(x - 12, y); ctx.lineTo(x - 8, y); ctx.moveTo(x + 8, y); ctx.lineTo(x + 12, y); ctx.moveTo(x, y - 12); ctx.lineTo(x, y - 8); ctx.moveTo(x, y + 8); ctx.lineTo(x, y + 12); ctx.stroke(); }
        labels.push({ x, y, text: isIss ? 'ISS' : sat.name, color: c });
      } else {
        ctx.fillStyle = p.lit ? rgba(pal.tx0, 0.82) : rgba(pal.tx2, 0.9);
        ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
      }
    }
    ctx.font = font(10);
    ctx.textBaseline = 'middle';
    for (const l of labels) {
      const tw = ctx.measureText(l.text).width;
      const lx = l.x + 12 + tw > w ? l.x - 12 - tw : l.x + 12;
      ctx.fillStyle = rgba(pal.bg0, 0.78);
      ctx.fillRect(lx - 3, l.y - 7, tw + 6, 14);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, lx, l.y + 0.5);
    }
    S.hits = hits;
  }

  // Redraw on size / prop changes.
  useEffect(() => {
    compute(Date.now());
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, sats, swarm, selected, flat, follow, pads, observer.lat, observer.lon]);

  // Palette follows the theme (read after the document attribute is applied).
  useEffect(() => {
    const t = setTimeout(() => {
      st.current.pal = palette();
      schedule();
    }, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.theme, s.accent]);

  // One-second propagation tick, paused while hidden.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden) return;
      compute(Date.now());
      schedule();
    }, 1000);
    const vis = () => {
      if (!document.hidden) { compute(Date.now()); schedule(); }
    };
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', vis);
      cancelAnimationFrame(st.current.raf);
      st.current.raf = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!recenter) return;
    st.current.lon = observer.lon;
    st.current.lat = clamp(observer.lat * 0.55, -50, 50);
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recenter]);

  useEffect(() => {
    if (!zoomCmd.n) return;
    st.current.zoom = clamp(st.current.zoom * (zoomCmd.dir > 0 ? 1.3 : 1 / 1.3), 0.55, 6);
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomCmd.n]);

  // Pointer interaction: drag rotates, pinch zooms, tap selects.
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0, downAt = 0, pinch = 0;
    const local = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      if (pts.size === 1) { moved = 0; downAt = performance.now(); }
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    };
    const move = (e: PointerEvent) => {
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const cur = local(e);
      pts.set(e.pointerId, cur);
      const S = st.current;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && !props.current.flat) { S.zoom = clamp(S.zoom * (d / pinch), 0.55, 6); schedule(); }
        pinch = d;
        moved += 10;
        return;
      }
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      moved += Math.abs(dx) + Math.abs(dy);
      if (props.current.flat || props.current.follow) return;
      const R = (Math.min(cv.clientWidth, cv.clientHeight) / 2) * 0.8 * S.zoom;
      S.lon = ((((S.lon - (dx / R) * 57.3 + 180) % 360) + 360) % 360) - 180;
      S.lat = clamp(S.lat + (dy / R) * 57.3, -88, 88);
      schedule();
    };
    const up = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = 0;
      if (!p || pts.size > 0) return;
      if (moved < 7 && performance.now() - downAt < 500) {
        let best: Hit | null = null, bd = e.pointerType === 'mouse' ? 14 : 24;
        for (const hit of st.current.hits) {
          const d = Math.hypot(hit.x - p.x, hit.y - p.y);
          if (d < bd) { bd = d; best = hit; }
        }
        onSelectRef.current(best ? best.id : null);
      }
    };
    const wheel = (e: WheelEvent) => {
      if (props.current.flat) return;
      e.preventDefault();
      st.current.zoom = clamp(st.current.zoom * Math.exp(-e.deltaY * 0.0015), 0.55, 6);
      schedule();
    };
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('wheel', wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  return (
    <div className="globe-wrap" ref={wrapRef}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', cursor: flat || follow ? 'crosshair' : 'grab' }} role="img" aria-label="Orbital display: Earth with day and night, satellite positions, ground track and launch sites" />
    </div>
  );
}
