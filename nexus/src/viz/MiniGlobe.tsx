import { useEffect, useRef } from 'react';
import { landRings } from './world';
import { orthoVec, greatCircle, traceRing } from './ortho';
import { subsolarPoint } from '../core/astro';
import { palette, useSettings } from '../core/settings';
import { useSize } from '../ui';

interface Props {
  lat: number;
  lon: number;
  /** Observer position; drawn with a great-circle path to the target when given. */
  from?: { lat: number; lon: number };
  /** Extra points (e.g. nearby events). */
  dots?: { lat: number; lon: number; color?: string }[];
  time?: number;
  height?: number;
}

/** Small static orthographic locator: where on Earth is this, and which side is in daylight. */
export function MiniGlobe({ lat, lon, from, dots, time = Date.now(), height = 150 }: Props) {
  const s = useSettings();
  const [ref, size] = useSize<HTMLDivElement>();
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current;
    if (!c || size.w < 20) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = size.w, h = height;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const x = c.getContext('2d')!;
    const p = palette();
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, w, h);
    const R = h / 2 - 6, cx = w / 2, cy = h / 2;
    // Centre between observer and target when both fit on one hemisphere, else on the target.
    const v = { lat: Math.max(-70, Math.min(70, lat)), lon };
    x.save();
    x.beginPath();
    x.arc(cx, cy, R, 0, Math.PI * 2);
    x.fillStyle = p.bg0;
    x.fill();
    x.clip();
    x.fillStyle = p.bg3;
    x.beginPath();
    for (const ring of landRings) {
      // Fill only rings fully on the near side to avoid chords across the disc.
      let front = true;
      for (let i = 0; i < ring.length; i += 4) if (orthoVec(v, ring[i][1], ring[i][0])[2] < 0) { front = false; break; }
      if (!front) continue;
      for (let i = 0; i < ring.length; i++) {
        const q = orthoVec(v, ring[i][1], ring[i][0]);
        if (i) x.lineTo(cx + q[0] * R, cy - q[1] * R); else x.moveTo(cx + q[0] * R, cy - q[1] * R);
      }
      x.closePath();
    }
    x.fill();
    x.strokeStyle = p.tx3;
    x.lineWidth = 0.7;
    x.beginPath();
    for (const ring of landRings) traceRing(x, v, ring, cx, cy, R, true);
    x.stroke();
    // Night side: shade pixels whose sun altitude is negative, on a coarse grid.
    const sub = subsolarPoint(time);
    const sv = orthoVec(v, sub.lat, sub.lon);
    x.fillStyle = 'rgb(0 0 0 / 0.42)';
    const step = 4;
    for (let py = -R; py < R; py += step) {
      for (let px = -R; px < R; px += step) {
        const nx = (px + step / 2) / R, ny = -(py + step / 2) / R, r2 = nx * nx + ny * ny;
        if (r2 > 1) continue;
        if (nx * sv[0] + ny * sv[1] + Math.sqrt(1 - r2) * sv[2] < -0.05) x.fillRect(cx + px, cy + py, step, step);
      }
    }
    x.restore();
    x.strokeStyle = p.line3;
    x.lineWidth = 1;
    x.beginPath();
    x.arc(cx, cy, R, 0, Math.PI * 2);
    x.stroke();
    for (const d of dots ?? []) {
      const q = orthoVec(v, d.lat, d.lon);
      if (q[2] <= 0) continue;
      x.fillStyle = d.color ?? p.tx2;
      x.fillRect(cx + q[0] * R - 1.5, cy - q[1] * R - 1.5, 3, 3);
    }
    if (from) {
      x.strokeStyle = p.ac;
      x.globalAlpha = 0.7;
      x.setLineDash([2, 3]);
      x.beginPath();
      traceRing(x, v, greatCircle(from.lat, from.lon, lat, lon, 48).map((q) => [q[1], q[0]]), cx, cy, R, false);
      x.stroke();
      x.setLineDash([]);
      x.globalAlpha = 1;
      const q = orthoVec(v, from.lat, from.lon);
      if (q[2] > 0) {
        x.beginPath();
        x.arc(cx + q[0] * R, cy - q[1] * R, 3.5, 0, Math.PI * 2);
        x.stroke();
      }
    }
    const t = orthoVec(v, lat, lon);
    const tx = cx + t[0] * R, ty = cy - t[1] * R;
    x.strokeStyle = p.tx0;
    x.lineWidth = 1.2;
    x.beginPath();
    x.moveTo(tx - 10, ty); x.lineTo(tx - 3, ty); x.moveTo(tx + 3, ty); x.lineTo(tx + 10, ty);
    x.moveTo(tx, ty - 10); x.lineTo(tx, ty - 3); x.moveTo(tx, ty + 3); x.lineTo(tx, ty + 10);
    x.stroke();
  }, [size.w, lat, lon, from?.lat, from?.lon, dots, Math.floor(time / 300_000), height, s.theme, s.accent]);
  return (
    <div ref={ref} style={{ width: '100%', height }}>
      <canvas ref={cv} style={{ width: '100%', height: '100%', display: 'block' }} role="img" aria-label="Locator globe centred on this position" />
    </div>
  );
}
