/** Geodesy: great-circle math and coordinate systems (WGS84). No network. */

export const R_EARTH_KM = 6371.0088;
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
export const rad = (d: number) => d * D2R;
export const deg = (r: number) => r * R2D;
export const norm360 = (d: number) => ((d % 360) + 360) % 360;
export const norm180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Great-circle distance in km (haversine). */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dφ = rad(lat2 - lat1);
  const dλ = rad(lon2 - lon1);
  const a = Math.sin(dφ / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dλ / 2) ** 2;
  return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial true bearing in degrees from point 1 to point 2. */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const φ1 = rad(lat1), φ2 = rad(lat2), dλ = rad(lon2 - lon1);
  const y = Math.sin(dλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(dλ);
  return norm360(deg(Math.atan2(y, x)));
}

/** Point reached travelling `km` on bearing `brg` from the origin. */
export function destination(lat: number, lon: number, brg: number, km: number): [number, number] {
  const δ = km / R_EARTH_KM, θ = rad(brg), φ1 = rad(lat), λ1 = rad(lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return [deg(φ2), norm180(deg(λ2))];
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compassPoint = (d: number) => POINTS[Math.round(norm360(d) / 22.5) % 16];

// ── Display formats ──────────────────────────────────────────

export function toDD(lat: number, lon: number, dp = 5): string {
  return `${lat.toFixed(dp)}, ${lon.toFixed(dp)}`;
}

function dmsPart(v: number, pos: string, neg: string, dp: number): string {
  const h = v >= 0 ? pos : neg;
  let a = Math.abs(v);
  let d = Math.floor(a);
  let m = Math.floor((a - d) * 60);
  let s = +(((a - d) * 60 - m) * 60).toFixed(dp);
  if (s >= 60) { s = 0; m++; }
  if (m >= 60) { m = 0; d++; }
  return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(dp).padStart(dp ? dp + 3 : 2, '0')}″${h}`;
}
export const toDMS = (lat: number, lon: number, dp = 1) => `${dmsPart(lat, 'N', 'S', dp)} ${dmsPart(lon, 'E', 'W', dp)}`;

function ddmPart(v: number, pos: string, neg: string): string {
  const h = v >= 0 ? pos : neg;
  const a = Math.abs(v);
  let d = Math.floor(a);
  let m = +((a - d) * 60).toFixed(4);
  if (m >= 60) { m = 0; d++; }
  return `${d}°${m.toFixed(4).padStart(7, '0')}′${h}`;
}
export const toDDM = (lat: number, lon: number) => `${ddmPart(lat, 'N', 'S')} ${ddmPart(lon, 'E', 'W')}`;

// ── UTM / MGRS ───────────────────────────────────────────────

const A = 6378137;
const F = 1 / 298.257223563;
const K0 = 0.9996;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const BANDS = 'CDEFGHJKLMNPQRSTUVWX';

export interface UTM {
  zone: number;
  band: string;
  easting: number;
  northing: number;
  south: boolean;
}

export function utmZone(lat: number, lon: number): number {
  let z = Math.floor((norm180(lon) + 180) / 6) + 1;
  if (z > 60) z = 60;
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) z = 32;
  if (lat >= 72 && lat < 84) {
    if (lon >= 0 && lon < 9) z = 31;
    else if (lon >= 9 && lon < 21) z = 33;
    else if (lon >= 21 && lon < 33) z = 35;
    else if (lon >= 33 && lon < 42) z = 37;
  }
  return z;
}
export const utmBand = (lat: number) => BANDS[clamp(Math.floor((lat + 80) / 8), 0, 19)];

function meridianArc(φ: number): number {
  const e4 = E2 * E2, e6 = e4 * E2;
  return A * ((1 - E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * φ - ((3 * E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * φ) + ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * φ) - ((35 * e6) / 3072) * Math.sin(6 * φ));
}

export function toUTM(lat: number, lon: number, forceZone?: number): UTM {
  if (lat < -80 || lat > 84) throw new Error('UTM is defined for 80°S to 84°N');
  const zone = forceZone ?? utmZone(lat, lon);
  const λ0 = rad((zone - 1) * 6 - 180 + 3);
  const φ = rad(lat), λ = rad(lon);
  const N = A / Math.sqrt(1 - E2 * Math.sin(φ) ** 2);
  const T = Math.tan(φ) ** 2;
  const C = EP2 * Math.cos(φ) ** 2;
  const a = Math.cos(φ) * (λ - λ0);
  const M = meridianArc(φ);
  const easting = K0 * N * (a + ((1 - T + C) * a ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * a ** 5) / 120) + 500000;
  let northing = K0 * (M + N * Math.tan(φ) * ((a * a) / 2 + ((5 - T + 9 * C + 4 * C * C) * a ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * a ** 6) / 720));
  const south = lat < 0;
  if (south) northing += 10_000_000;
  return { zone, band: utmBand(lat), easting, northing, south };
}

export function fromUTM(zone: number, easting: number, northing: number, south: boolean): [number, number] {
  const x = easting - 500000;
  const y = south ? northing - 10_000_000 : northing;
  const e4 = E2 * E2, e6 = e4 * E2;
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const mu = y / K0 / (A * (1 - E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256));
  const φ1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 * e1) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const N1 = A / Math.sqrt(1 - E2 * Math.sin(φ1) ** 2);
  const T1 = Math.tan(φ1) ** 2;
  const C1 = EP2 * Math.cos(φ1) ** 2;
  const R1 = (A * (1 - E2)) / (1 - E2 * Math.sin(φ1) ** 2) ** 1.5;
  const D = x / (N1 * K0);
  const φ = φ1 - ((N1 * Math.tan(φ1)) / R1) * ((D * D) / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6) / 720);
  const λ = (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5) / 120) / Math.cos(φ1);
  return [deg(φ), norm180((zone - 1) * 6 - 180 + 3 + deg(λ))];
}

export const formatUTM = (u: UTM) => `${u.zone}${u.band} ${Math.round(u.easting)} ${Math.round(u.northing)}`;

const COLS = ['STUVWXYZ', 'ABCDEFGH', 'JKLMNPQR']; // index = zone % 3
const ROWS = 'ABCDEFGHJKLMNPQRSTUV';

/** MGRS grid reference. `digits` is per axis: 5 = 1 m, 4 = 10 m, 3 = 100 m. */
export function toMGRS(lat: number, lon: number, digits = 5): string {
  const u = toUTM(lat, lon);
  const col = COLS[u.zone % 3][Math.floor(u.easting / 100000) - 1];
  const rowIdx = (Math.floor(u.northing / 100000) + (u.zone % 2 === 0 ? 5 : 0)) % 20;
  const row = ROWS[rowIdx];
  const div = 10 ** (5 - digits);
  const e = String(Math.floor((u.easting % 100000) / div)).padStart(digits, '0');
  const n = String(Math.floor((u.northing % 100000) / div)).padStart(digits, '0');
  return `${u.zone}${u.band} ${col}${row} ${e} ${n}`;
}

export function fromMGRS(input: string): [number, number] {
  const s = input.toUpperCase().replace(/\s+/g, '');
  const m = /^(\d{1,2})([C-HJ-NP-X])([A-HJ-NP-Z])([A-HJ-NP-V])(\d*)$/.exec(s);
  if (!m || m[5].length % 2 !== 0 || m[5].length > 10) throw new Error('Invalid MGRS reference');
  const zone = +m[1];
  const band = m[2];
  const half = m[5].length / 2;
  const mult = 10 ** (5 - half);
  const eIn = half ? +m[5].slice(0, half) * mult : 0;
  const nIn = half ? +m[5].slice(half) * mult : 0;
  const colIdx = COLS[zone % 3].indexOf(m[3]);
  if (colIdx < 0) throw new Error('Invalid MGRS column for zone');
  const easting = (colIdx + 1) * 100000 + eIn;
  let rowIdx = ROWS.indexOf(m[4]) - (zone % 2 === 0 ? 5 : 0);
  if (rowIdx < 0) rowIdx += 20;
  let northing = rowIdx * 100000 + nIn;
  const bandLat = -80 + BANDS.indexOf(band) * 8;
  const south = bandLat < 0;
  // The 100 km row letters repeat every 2,000 km; pick the cycle that falls in the latitude band.
  const lon0 = (zone - 1) * 6 - 180 + 3;
  const minN = Math.floor(toUTM(bandLat, lon0, zone).northing / 100000) * 100000;
  while (northing < minN) northing += 2_000_000;
  // Centre of the referenced square, so truncated references resolve sensibly.
  return fromUTM(zone, easting + mult / 2, northing + mult / 2, south);
}

// ── Maidenhead locator ───────────────────────────────────────

export function toMaidenhead(lat: number, lon: number, pairs = 3): string {
  let lo = norm180(lon) + 180;
  let la = clamp(lat, -90, 89.999999) + 90;
  let out = String.fromCharCode(65 + Math.floor(lo / 20)) + String.fromCharCode(65 + Math.floor(la / 10));
  lo %= 20; la %= 10;
  if (pairs >= 2) { out += Math.floor(lo / 2) + '' + Math.floor(la); lo %= 2; la %= 1; }
  if (pairs >= 3) out += String.fromCharCode(97 + Math.floor(lo * 12)) + String.fromCharCode(97 + Math.floor(la * 24));
  return out;
}

export function fromMaidenhead(loc: string): [number, number] {
  const s = loc.trim();
  if (!/^[A-Ra-r]{2}(\d{2}([A-Xa-x]{2})?)?$/.test(s)) throw new Error('Invalid Maidenhead locator');
  const u = s.toUpperCase();
  let lon = (u.charCodeAt(0) - 65) * 20 - 180;
  let lat = (u.charCodeAt(1) - 65) * 10 - 90;
  let w = 20, h = 10;
  if (u.length >= 4) { lon += +u[2] * 2; lat += +u[3]; w = 2; h = 1; }
  if (u.length >= 6) { lon += (u.charCodeAt(4) - 65) / 12; lat += (u.charCodeAt(5) - 65) / 24; w = 1 / 12; h = 1 / 24; }
  return [lat + h / 2, lon + w / 2];
}

// ── Free-form parsing ────────────────────────────────────────

/** Parse decimal degrees, DMS/DDM with hemisphere letters, UTM, MGRS or Maidenhead. */
export function parseCoordinate(input: string): { lat: number; lon: number; format: string } {
  const s = input.trim();
  if (!s) throw new Error('Enter a coordinate');
  const dd = /^([+-]?\d+(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)$/.exec(s);
  if (dd) return check(+dd[1], +dd[2], 'DD');
  const utm = /^(\d{1,2})\s*([C-HJ-NP-Xc-hj-np-x])\s+(\d{6}(?:\.\d+)?)\s*m?E?\s+(\d{1,8}(?:\.\d+)?)\s*m?N?$/.exec(s);
  if (utm) {
    const band = utm[2].toUpperCase();
    const [lat, lon] = fromUTM(+utm[1], +utm[3], +utm[4], band < 'N');
    return check(lat, lon, 'UTM');
  }
  if (/^\d{1,2}\s*[C-HJ-NP-Xc-hj-np-x]\s*[A-Za-z]{2}\s*(\d\s*)*$/.test(s)) {
    const [lat, lon] = fromMGRS(s);
    return check(lat, lon, 'MGRS');
  }
  if (/^[A-Ra-r]{2}(\d{2}([A-Xa-x]{2})?)?$/.test(s)) {
    const [lat, lon] = fromMaidenhead(s);
    return check(lat, lon, 'Maidenhead');
  }
  // Two hemisphere letters (leading or trailing): split on them so DMS and DDM keep their sign.
  const up = s.toUpperCase().replace(/[’`]/g, "'");
  if ((up.match(/[NSEW]/g) ?? []).length === 2) {
    const lead = /^\s*[NSEW]/.test(up);
    const m = lead ? /^\s*([NSEW])([^NSEW]+)([NSEW])([^NSEW]+)$/.exec(up) : /^([^NSEW]+)([NSEW])[\s,;]*([^NSEW]+)([NSEW])\s*$/.exec(up);
    if (m) {
      const val = (h: string, t: string) => {
        const nums = t.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
        if (!nums.length || nums.length > 3) throw new Error('Unrecognised coordinate format');
        if ((nums[1] ?? 0) >= 60 || (nums[2] ?? 0) >= 60) throw new Error('Minutes and seconds must be below 60');
        const v = nums[0] + (nums[1] ?? 0) / 60 + (nums[2] ?? 0) / 3600;
        return { v: h === 'S' || h === 'W' ? -v : v, ns: h === 'N' || h === 'S' };
      };
      const a = lead ? val(m[1], m[2]) : val(m[2], m[1]);
      const b = lead ? val(m[3], m[4]) : val(m[4], m[3]);
      if (a.ns === b.ns) throw new Error('Need one N/S and one E/W value');
      return check(a.ns ? a.v : b.v, a.ns ? b.v : a.v, 'DMS');
    }
  }
  const parts = s.toUpperCase().match(/[NSEW]?\s*\d+(?:\.\d+)?(?:\s*[°D:\s]\s*\d+(?:\.\d+)?)?(?:\s*['′M:\s]\s*\d+(?:\.\d+)?)?\s*["″S]?\s*[NSEW]?/g);
  if (parts && parts.length >= 2) {
    const one = (p: string) => {
      const hemi = /[NSEW]/.exec(p.replace(/(\d)\s*S(?=\s|$)/, '$1 S'))?.[0];
      const h2 = p.trim().match(/^[NSEW]|[NSEW]$/)?.[0] ?? hemi;
      const nums = p.match(/\d+(?:\.\d+)?/g)!.map(Number);
      let v = nums[0] + (nums[1] ?? 0) / 60 + (nums[2] ?? 0) / 3600;
      if (h2 === 'S' || h2 === 'W') v = -v;
      return { v, h: h2 };
    };
    const a = one(parts[0]), b = one(parts[1]);
    if (a.h && 'EW'.includes(a.h)) return check(b.v, a.v, 'DMS');
    return check(a.v, b.v, 'DMS');
  }
  throw new Error('Unrecognised coordinate format');
}

function check(lat: number, lon: number, format: string) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Coordinate out of range');
  return { lat, lon, format };
}

/** Coarse region label for filtering world events. */
export function regionOf(lat: number, lon: number): string {
  if (lat < -60) return 'Antarctica';
  if (lon >= -170 && lon < -30) return lat >= 13 ? 'North America' : 'South America';
  if (lon >= -30 && lon < 60) {
    if (lat >= 36) return 'Europe';
    if (lon >= 34 && lat >= 12) return 'Middle East';
    return 'Africa';
  }
  if (lon >= 60 && lon <= 180) {
    if (lat < -10 || (lat < 0 && lon > 130)) return 'Oceania';
    if (lon < 75 && lat < 40 && lat > 12) return 'Middle East';
    return 'Asia';
  }
  return 'Pacific';
}
export const REGIONS = ['North America', 'South America', 'Europe', 'Africa', 'Middle East', 'Asia', 'Oceania', 'Pacific', 'Antarctica'];
