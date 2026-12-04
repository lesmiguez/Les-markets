/**
 * Solar and lunar ephemeris computed on-device (works offline).
 * Formulas follow Meeus / the widely used SunCalc formulation; accuracy is
 * about a minute for rise/set times and a fraction of a degree for position.
 */
const PI = Math.PI;
const RAD = PI / 180;
const DAY = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const E = RAD * 23.4397;

const toJulian = (t: number) => t / DAY - 0.5 + J1970;
const fromJulian = (j: number) => (j + 0.5 - J1970) * DAY;
const toDays = (t: number) => toJulian(t) - J2000;

const rightAscension = (l: number, b: number) => Math.atan2(Math.sin(l) * Math.cos(E) - Math.tan(b) * Math.sin(E), Math.cos(l));
const declination = (l: number, b: number) => Math.asin(Math.sin(b) * Math.cos(E) + Math.cos(b) * Math.sin(E) * Math.sin(l));
const azimuth = (H: number, phi: number, dec: number) => Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
const altitude = (H: number, phi: number, dec: number) => Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
const siderealTime = (d: number, lw: number) => RAD * (280.16 + 360.9856235 * d) - lw;
const solarMeanAnomaly = (d: number) => RAD * (357.5291 + 0.98560028 * d);
function eclipticLongitude(M: number) {
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  return M + C + RAD * 102.9372 + PI;
}
function sunCoords(d: number) {
  const L = eclipticLongitude(solarMeanAnomaly(d));
  return { dec: declination(L, 0), ra: rightAscension(L, 0) };
}

export interface SkyPos {
  /** Degrees clockwise from true north. */
  azimuth: number;
  /** Degrees above the horizon. */
  altitude: number;
}

export function sunPosition(t: number, lat: number, lon: number): SkyPos {
  const lw = RAD * -lon, phi = RAD * lat, d = toDays(t);
  const c = sunCoords(d);
  const H = siderealTime(d, lw) - c.ra;
  return { azimuth: ((azimuth(H, phi, c.dec) / RAD + 180) % 360 + 360) % 360, altitude: altitude(H, phi, c.dec) / RAD };
}

/** Geographic point where the sun is at zenith. */
export function subsolarPoint(t: number): { lat: number; lon: number } {
  const d = toDays(t);
  const c = sunCoords(d);
  let lon = (c.ra - RAD * (280.16 + 360.9856235 * d)) / RAD;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return { lat: c.dec / RAD, lon };
}

const J0 = 0.0009;
const julianCycle = (d: number, lw: number) => Math.round(d - J0 - lw / (2 * PI));
const approxTransit = (Ht: number, lw: number, n: number) => J0 + (Ht + lw) / (2 * PI) + n;
const solarTransitJ = (ds: number, M: number, L: number) => J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
const hourAngle = (h: number, phi: number, d: number) => Math.acos((Math.sin(h) - Math.sin(phi) * Math.sin(d)) / (Math.cos(phi) * Math.cos(d)));

export interface SunTimes {
  solarNoon: number;
  sunrise?: number;
  sunset?: number;
  civilDawn?: number;
  civilDusk?: number;
  nauticalDawn?: number;
  nauticalDusk?: number;
  astroDawn?: number;
  astroDusk?: number;
  goldenEnd?: number;
  golden?: number;
  /** ms of daylight; 0 in polar night, 86400000 in polar day. */
  dayLength: number;
}

/** Sun event times for the local day containing `t`. Missing events mean polar day/night. */
export function sunTimes(t: number, lat: number, lon: number): SunTimes {
  const lw = RAD * -lon, phi = RAD * lat;
  const d = toDays(t);
  const n = julianCycle(d, lw);
  const ds = approxTransit(0, lw, n);
  const M = solarMeanAnomaly(ds);
  const L = eclipticLongitude(M);
  const dec = declination(L, 0);
  const Jnoon = solarTransitJ(ds, M, L);
  const at = (angle: number): [number | undefined, number | undefined] => {
    const w = hourAngle(angle * RAD, phi, dec);
    if (Number.isNaN(w)) return [undefined, undefined];
    const a = approxTransit(w, lw, n);
    const Jset = solarTransitJ(a, M, L);
    const Jrise = Jnoon - (Jset - Jnoon);
    return [fromJulian(Jrise), fromJulian(Jset)];
  };
  const [sunrise, sunset] = at(-0.833);
  const [civilDawn, civilDusk] = at(-6);
  const [nauticalDawn, nauticalDusk] = at(-12);
  const [astroDawn, astroDusk] = at(-18);
  const [goldenEnd, golden] = at(6);
  const noonAlt = sunPosition(fromJulian(Jnoon), lat, lon).altitude;
  const dayLength = sunrise !== undefined && sunset !== undefined ? sunset - sunrise : noonAlt > 0 ? DAY : 0;
  return { solarNoon: fromJulian(Jnoon), sunrise, sunset, civilDawn, civilDusk, nauticalDawn, nauticalDusk, astroDawn, astroDusk, goldenEnd, golden, dayLength };
}

function moonCoords(d: number) {
  const L = RAD * (218.316 + 13.176396 * d);
  const M = RAD * (134.963 + 13.064993 * d);
  const F = RAD * (93.272 + 13.22935 * d);
  const l = L + RAD * 6.289 * Math.sin(M);
  const b = RAD * 5.128 * Math.sin(F);
  const dt = 385001 - 20905 * Math.cos(M);
  return { ra: rightAscension(l, b), dec: declination(l, b), dist: dt };
}

export function moonPosition(t: number, lat: number, lon: number): SkyPos & { distanceKm: number } {
  const lw = RAD * -lon, phi = RAD * lat, d = toDays(t);
  const c = moonCoords(d);
  const H = siderealTime(d, lw) - c.ra;
  let h = altitude(H, phi, c.dec);
  // Atmospheric refraction near the horizon.
  h += h < 0 ? 0 : 0.0002967 / Math.tan(h + 0.00312536 / (h + 0.08901179));
  return { azimuth: ((azimuth(H, phi, c.dec) / RAD + 180) % 360 + 360) % 360, altitude: h / RAD, distanceKm: c.dist };
}

export interface MoonPhase {
  /** Illuminated fraction of the disc, 0..1. */
  fraction: number;
  /** 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
  phase: number;
  name: string;
  /** Days since the last new moon. */
  ageDays: number;
}

const PHASES = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];

export function moonPhase(t: number): MoonPhase {
  const d = toDays(t);
  const s = sunCoords(d);
  const m = moonCoords(d);
  const sdist = 149598000;
  const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
  const inc = Math.atan2(sdist * Math.sin(phi), m.dist - sdist * Math.cos(phi));
  const angle = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra), Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
  const phase = 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / PI;
  const idx = Math.round(phase * 8) % 8;
  return { fraction: (1 + Math.cos(inc)) / 2, phase, name: PHASES[idx], ageDays: phase * 29.530588853 };
}

/** Next occurrence of a principal phase (0 new, 0.5 full) after `t`, to within a few hours (low-precision lunar theory). */
export function nextPhase(t: number, target: number): number {
  const diff = (x: number) => {
    let d = moonPhase(x).phase - target;
    d -= Math.round(d);
    return d;
  };
  let a = t;
  const step = 6 * 3600000;
  for (let i = 0; i < 130; i++) {
    const b = a + step;
    const da = diff(a), db = diff(b);
    if (da < 0 && db >= 0 && db - da < 0.5) {
      let lo = a, hi = b;
      for (let k = 0; k < 18; k++) {
        const mid = (lo + hi) / 2;
        if (diff(mid) < 0) lo = mid; else hi = mid;
      }
      return (lo + hi) / 2;
    }
    a = b;
  }
  return NaN;
}

/** Moonrise and moonset within the 24 h starting at local midnight of `t`'s UTC day offset. */
export function moonTimes(dayStart: number, lat: number, lon: number): { rise?: number; set?: number; alwaysUp?: boolean; alwaysDown?: boolean } {
  const hc = 0.133 * RAD;
  const alt = (h: number) => moonPosition(dayStart + h * 3600000, lat, lon).altitude * RAD - hc;
  let h0 = alt(0);
  let rise: number | undefined, set: number | undefined, ye = 0;
  for (let i = 1; i <= 24; i += 2) {
    const h1 = alt(i), h2 = alt(i + 1);
    const a = (h0 + h2) / 2 - h1;
    const b = (h2 - h0) / 2;
    const xe = -b / (2 * a);
    ye = (a * xe + b) * xe + h1;
    const d = b * b - 4 * a * h1;
    let roots = 0, x1 = 0, x2 = 0;
    if (d >= 0) {
      const dx = Math.sqrt(d) / (Math.abs(a) * 2);
      x1 = xe - dx; x2 = xe + dx;
      if (Math.abs(x1) <= 1) roots++;
      if (Math.abs(x2) <= 1) roots++;
      if (x1 < -1) x1 = x2;
    }
    if (roots === 1) { if (h0 < 0) rise = i + x1; else set = i + x1; }
    else if (roots === 2) { rise = i + (ye < 0 ? x2 : x1); set = i + (ye < 0 ? x1 : x2); }
    if (rise !== undefined && set !== undefined) break;
    h0 = h2;
  }
  const out: { rise?: number; set?: number; alwaysUp?: boolean; alwaysDown?: boolean } = {};
  if (rise !== undefined) out.rise = dayStart + rise * 3600000;
  if (set !== undefined) out.set = dayStart + set * 3600000;
  if (rise === undefined && set === undefined) out[ye > 0 ? 'alwaysUp' : 'alwaysDown'] = true;
  return out;
}

/** Latitude of the day/night terminator at a longitude, for map shading. */
export function terminatorLat(sub: { lat: number; lon: number }, lon: number): number {
  const dec = sub.lat * RAD;
  const H = (lon - sub.lon) * RAD;
  return Math.atan(-Math.cos(H) / Math.tan(Math.abs(dec) < 1e-6 ? 1e-6 : dec)) / RAD;
}
