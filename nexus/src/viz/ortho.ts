/** Orthographic (globe-from-space) projection shared by the WebGL globe and the 2D locator. */
const D = Math.PI / 180;

export interface OrthoView {
  /** Centre of the visible hemisphere. */
  lat: number;
  lon: number;
}

/** Unit vector in view space: x right, y up, z toward the viewer. z < 0 is the far side. */
export function orthoVec(v: OrthoView, lat: number, lon: number): [number, number, number] {
  const p = lat * D, p0 = v.lat * D, dl = (lon - v.lon) * D;
  const cp = Math.cos(p), sp = Math.sin(p), cp0 = Math.cos(p0), sp0 = Math.sin(p0), cd = Math.cos(dl);
  return [cp * Math.sin(dl), cp0 * sp - sp0 * cp * cd, sp0 * sp + cp0 * cp * cd];
}

/** Inverse: view-plane coordinates in globe radii → lat/lon, or null off the disc. */
export function orthoInverse(v: OrthoView, x: number, y: number): { lat: number; lon: number } | null {
  const r2 = x * x + y * y;
  if (r2 > 1) return null;
  const z = Math.sqrt(1 - r2), p0 = v.lat * D;
  const lat = Math.asin(Math.max(-1, Math.min(1, z * Math.sin(p0) + y * Math.cos(p0)))) / D;
  let lon = v.lon + Math.atan2(x, z * Math.cos(p0) - y * Math.sin(p0)) / D;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return { lat, lon };
}

/** Points along the great circle between two positions (inclusive), for drawing arcs. */
export function greatCircle(lat1: number, lon1: number, lat2: number, lon2: number, n = 48): [number, number][] {
  const a = [Math.cos(lat1 * D) * Math.cos(lon1 * D), Math.cos(lat1 * D) * Math.sin(lon1 * D), Math.sin(lat1 * D)];
  const b = [Math.cos(lat2 * D) * Math.cos(lon2 * D), Math.cos(lat2 * D) * Math.sin(lon2 * D), Math.sin(lat2 * D)];
  const w = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  if (w < 1e-6) return [[lat1, lon1], [lat2, lon2]];
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, s1 = Math.sin((1 - f) * w) / Math.sin(w), s2 = Math.sin(f * w) / Math.sin(w);
    const x = s1 * a[0] + s2 * b[0], y = s1 * a[1] + s2 * b[1], z = s1 * a[2] + s2 * b[2];
    out.push([Math.atan2(z, Math.hypot(x, y)) / D, Math.atan2(y, x) / D]);
  }
  return out;
}

/** Trace a lon/lat ring onto a 2D context, breaking the path where it passes behind the globe. */
export function traceRing(ctx: CanvasRenderingContext2D, v: OrthoView, ring: ArrayLike<ArrayLike<number>>, cx: number, cy: number, R: number, close: boolean): void {
  let pen = false;
  for (let i = 0; i < ring.length; i++) {
    const q = orthoVec(v, ring[i][1], ring[i][0]);
    if (q[2] < 0) { pen = false; continue; }
    const x = cx + q[0] * R, y = cy - q[1] * R;
    if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    pen = true;
  }
  void close;
}
