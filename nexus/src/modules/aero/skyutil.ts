/** `#rrggbb` / `#rgb` → rgba() string for canvas drawing. */
export function rgba(hex: string, a: number): string {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return hex;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

/** Geomagnetic (centred-dipole) latitude, degrees. Pole position: IGRF-13 for 2025. */
export function geomagneticLat(lat: number, lon: number): number {
  const R = Math.PI / 180;
  const pLat = 80.8 * R, pLon = -72.7 * R;
  const s = Math.sin(lat * R) * Math.sin(pLat) + Math.cos(lat * R) * Math.cos(pLat) * Math.cos(lon * R - pLon);
  return Math.asin(Math.max(-1, Math.min(1, s))) / R;
}
