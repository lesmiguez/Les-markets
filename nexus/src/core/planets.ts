/**
 * Planetary, solar and lunar positions computed on-device (works offline).
 *
 * Planets: JPL "approximate positions of the planets" Keplerian elements and
 * secular rates (valid 1800–2050), one light-time iteration, precessed to the
 * equinox of date. Expect errors of a few arc-minutes for the inner planets and
 * Jupiter/Saturn up to ~0.1–0.2° — fine for finding things in the sky, not for
 * pointing a telescope.
 * Moon: Astronomical Almanac low-precision series (~0.3° in longitude).
 * No nutation or aberration; refraction is applied only to rise/set thresholds.
 */

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
export const AU_KM = 149597870.7;
const LIGHT_DAY_PER_AU = 0.0057755183;

export type PlanetId = 'mercury' | 'venus' | 'earth' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune';
export type BodyId = 'sun' | 'moon' | Exclude<PlanetId, 'earth'>;

/** a (AU), e, I (deg), L (deg), long. of perihelion (deg), long. of ascending node (deg); then rates per Julian century. */
const ELEMENTS: Record<PlanetId, number[]> = {
  mercury: [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  venus: [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255, 0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418],
  earth: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
  mars: [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  jupiter: [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  saturn: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
  uranus: [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503, -0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
  neptune: [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574, 0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
};

export interface BodyInfo {
  id: BodyId;
  name: string;
  /** CSS colour used on charts. */
  color: string;
  /** Orbital period in days (planets). */
  periodDays?: number;
}
export const BODIES: BodyInfo[] = [
  { id: 'sun', name: 'Sun', color: '#f2c14e' },
  { id: 'moon', name: 'Moon', color: '#d9dde3' },
  { id: 'mercury', name: 'Mercury', color: '#a8a39a', periodDays: 87.969 },
  { id: 'venus', name: 'Venus', color: '#efe3b0', periodDays: 224.701 },
  { id: 'mars', name: 'Mars', color: '#e0744f', periodDays: 686.98 },
  { id: 'jupiter', name: 'Jupiter', color: '#e3c59a', periodDays: 4332.59 },
  { id: 'saturn', name: 'Saturn', color: '#dccf8f', periodDays: 10759.22 },
  { id: 'uranus', name: 'Uranus', color: '#9ad6dc', periodDays: 30688.5 },
  { id: 'neptune', name: 'Neptune', color: '#7f9cf0', periodDays: 60182 },
];
export const PLANET_IDS: Exclude<PlanetId, 'earth'>[] = ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
export const EARTH_COLOR = '#5b9bd8';
export const bodyInfo = (id: BodyId) => BODIES.find((b) => b.id === id)!;
export const PERIOD_DAYS: Record<PlanetId, number> = { mercury: 87.969, venus: 224.701, earth: 365.256, mars: 686.98, jupiter: 4332.59, saturn: 10759.22, uranus: 30688.5, neptune: 60182 };

export const julianDay = (t: number) => t / 86400000 + 2440587.5;
const centuries = (t: number) => (julianDay(t) - 2451545) / 36525;
const norm360 = (d: number) => ((d % 360) + 360) % 360;
const norm180 = (d: number) => norm360(d + 180) - 180;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Heliocentric position, J2000 ecliptic frame, AU. ("earth" is the Earth–Moon barycentre.) */
export function heliocentric(id: PlanetId, t: number): Vec3 {
  const el = ELEMENTS[id];
  const T = centuries(t);
  const a = el[0] + el[6] * T;
  const e = el[1] + el[7] * T;
  const I = (el[2] + el[8] * T) * RAD;
  const L = el[3] + el[9] * T;
  const wbar = el[4] + el[10] * T;
  const node = el[5] + el[11] * T;
  const w = (wbar - node) * RAD;
  const O = node * RAD;
  const M = norm180(L - wbar) * RAD;
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 8; i++) {
    const dE = (M - (E - e * Math.sin(E))) / (1 - e * Math.cos(E));
    E += dE;
    if (Math.abs(dE) < 1e-10) break;
  }
  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
  return {
    x: (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    y: (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    z: sw * sI * xp + cw * sI * yp,
  };
}

export interface Equatorial {
  /** Right ascension, degrees (0–360), equinox of date. */
  ra: number;
  /** Declination, degrees. */
  dec: number;
  /** Distance from Earth's centre, AU. */
  dist: number;
  /** Ecliptic longitude / latitude of date, degrees. */
  elon: number;
  elat: number;
}

const obliquity = (T: number) => 23.439291 - 0.0130042 * T;
/** General precession in ecliptic longitude since J2000, degrees. */
const precession = (T: number) => 1.396971 * T + 0.0003086 * T * T;

function eclToEq(elon: number, elat: number, T: number): { ra: number; dec: number } {
  const e = obliquity(T) * RAD, l = elon * RAD, b = elat * RAD;
  const ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
  const dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
  return { ra: norm360(ra * DEG), dec: dec * DEG };
}

/** Convert a J2000 catalogue position (degrees) to the equinox of date. */
export function precessJ2000(ra: number, dec: number, t: number): { ra: number; dec: number } {
  const T = centuries(t);
  const e0 = 23.439291 * RAD, a = ra * RAD, d = dec * RAD;
  const elat = Math.asin(Math.sin(d) * Math.cos(e0) - Math.cos(d) * Math.sin(e0) * Math.sin(a));
  const elon = Math.atan2(Math.sin(a) * Math.cos(e0) + Math.tan(d) * Math.sin(e0), Math.cos(a));
  return eclToEq(elon * DEG + precession(T), elat * DEG, T);
}

function moonEcliptic(T: number): { elon: number; elat: number; distKm: number } {
  const s = (d: number) => Math.sin(d * RAD), c = (d: number) => Math.cos(d * RAD);
  const elon = 218.32 + 481267.881 * T + 6.29 * s(135.0 + 477198.87 * T) - 1.27 * s(259.3 - 413335.36 * T) + 0.66 * s(235.7 + 890534.22 * T) + 0.21 * s(269.9 + 954397.74 * T) - 0.19 * s(357.5 + 35999.05 * T) - 0.11 * s(186.5 + 966404.03 * T);
  const elat = 5.13 * s(93.3 + 483202.02 * T) + 0.28 * s(228.2 + 960400.89 * T) - 0.28 * s(318.3 + 6003.15 * T) - 0.17 * s(217.6 - 407332.21 * T);
  const par = 0.9508 + 0.0518 * c(135.0 + 477198.87 * T) + 0.0095 * c(259.3 - 413335.36 * T) + 0.0078 * c(235.7 + 890534.22 * T) + 0.0028 * c(269.9 + 954397.74 * T);
  return { elon: norm360(elon), elat, distKm: 6378.137 / Math.sin(par * RAD) };
}

/** Geocentric apparent-ish position of a body (equinox of date). */
export function equatorial(id: BodyId, t: number): Equatorial {
  const T = centuries(t);
  if (id === 'moon') {
    const m = moonEcliptic(T);
    return { ...eclToEq(m.elon, m.elat, T), dist: m.distKm / AU_KM, elon: m.elon, elat: m.elat };
  }
  const earth = heliocentric('earth', t);
  let g: Vec3;
  if (id === 'sun') g = { x: -earth.x, y: -earth.y, z: -earth.z };
  else {
    let p = heliocentric(id, t);
    g = { x: p.x - earth.x, y: p.y - earth.y, z: p.z - earth.z };
    // One light-time iteration: we see the planet where it was when the light left.
    const lt = Math.hypot(g.x, g.y, g.z) * LIGHT_DAY_PER_AU;
    p = heliocentric(id, t - lt * 86400000);
    g = { x: p.x - earth.x, y: p.y - earth.y, z: p.z - earth.z };
  }
  const dist = Math.hypot(g.x, g.y, g.z);
  const elon = norm360(Math.atan2(g.y, g.x) * DEG + precession(T));
  const elat = Math.asin(g.z / dist) * DEG;
  return { ...eclToEq(elon, elat, T), dist, elon, elat };
}

/** Greenwich mean sidereal time, degrees. */
export function gmst(t: number): number {
  const d = julianDay(t) - 2451545;
  const T = d / 36525;
  return norm360(280.46061837 + 360.98564736629 * d + 0.000387933 * T * T);
}

export interface Horizontal {
  /** Degrees above the horizon (geometric, no refraction). */
  alt: number;
  /** Degrees clockwise from true north. */
  az: number;
}

/** Equatorial (of date, degrees) → horizontal for an observer. */
export function horizontal(ra: number, dec: number, t: number, lat: number, lon: number): Horizontal {
  const H = (gmst(t) + lon - ra) * RAD;
  const phi = lat * RAD, d = dec * RAD;
  const alt = Math.asin(Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(H));
  const az = Math.atan2(-Math.cos(d) * Math.sin(H), Math.sin(d) * Math.cos(phi) - Math.cos(d) * Math.cos(H) * Math.sin(phi));
  return { alt: alt * DEG, az: norm360(az * DEG) };
}

/** Horizontal → equatorial of date (degrees). */
export function fromHorizontal(alt: number, az: number, t: number, lat: number, lon: number): { ra: number; dec: number } {
  const a = alt * RAD, A = az * RAD, phi = lat * RAD;
  const dec = Math.asin(Math.sin(a) * Math.sin(phi) + Math.cos(a) * Math.cos(phi) * Math.cos(A));
  const H = Math.atan2(-Math.sin(A) * Math.cos(a), Math.sin(a) * Math.cos(phi) - Math.cos(a) * Math.sin(phi) * Math.cos(A));
  return { ra: norm360(gmst(t) + lon - H * DEG), dec: dec * DEG };
}

/** Angular separation between two equatorial positions, degrees. */
export function separation(a: { ra: number; dec: number }, b: { ra: number; dec: number }): number {
  const d1 = a.dec * RAD, d2 = b.dec * RAD, dr = (a.ra - b.ra) * RAD;
  const s = Math.sin((d1 - d2) / 2) ** 2 + Math.cos(d1) * Math.cos(d2) * Math.sin(dr / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(s))) * DEG;
}

/** Altitude of a body for an observer, including the Moon's parallax. */
export function bodyHorizontal(id: BodyId, t: number, lat: number, lon: number, eq = equatorial(id, t)): Horizontal {
  const h = horizontal(eq.ra, eq.dec, t, lat, lon);
  if (id === 'moon') h.alt -= Math.asin(6378.137 / (eq.dist * AU_KM)) * DEG * Math.cos(h.alt * RAD);
  return h;
}

export interface BodyState extends Equatorial, Horizontal {
  id: BodyId;
  name: string;
  /** Angle from the Sun as seen from Earth, degrees. */
  elongation: number;
  /** Illuminated fraction of the disc, 0..1. */
  illum: number;
  /** Estimated visual magnitude (Saturn ignores ring tilt; the Moon is a rough phase law). */
  mag: number;
  /** Distance from the Sun, AU. */
  sunDist: number;
  /** One-way light travel time from the body, seconds. */
  lightSec: number;
}

const MAG: Record<Exclude<PlanetId, 'earth'>, (i: number) => number> = {
  mercury: (i) => -0.42 + 0.038 * i - 0.000273 * i * i + 0.000002 * i * i * i,
  venus: (i) => -4.4 + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i * i * i,
  mars: (i) => -1.52 + 0.016 * i,
  jupiter: (i) => -9.4 + 0.005 * i,
  saturn: () => -8.88,
  uranus: () => -7.19,
  neptune: () => -6.87,
};

export function bodyState(id: BodyId, t: number, lat: number, lon: number): BodyState {
  const eq = equatorial(id, t);
  const sun = id === 'sun' ? eq : equatorial('sun', t);
  const hz = bodyHorizontal(id, t, lat, lon, eq);
  const elongation = id === 'sun' ? 0 : separation(eq, sun);
  let illum = 1, mag = -26.74, sunDist = 0;
  if (id === 'moon') {
    // Phase angle from elongation (Sun effectively at infinity for this purpose).
    const i = 180 - elongation;
    illum = (1 + Math.cos(i * RAD)) / 2;
    mag = -12.73 + 0.026 * Math.abs(i) + 4e-9 * i ** 4;
    sunDist = sun.dist;
  } else if (id !== 'sun') {
    const p = heliocentric(id, t);
    sunDist = Math.hypot(p.x, p.y, p.z);
    const cosI = (sunDist * sunDist + eq.dist * eq.dist - sun.dist * sun.dist) / (2 * sunDist * eq.dist);
    const i = Math.acos(Math.max(-1, Math.min(1, cosI))) * DEG;
    illum = (1 + Math.cos(i * RAD)) / 2;
    mag = MAG[id](i) + 5 * Math.log10(sunDist * eq.dist);
  }
  return { id, name: bodyInfo(id).name, ...eq, ...hz, elongation, illum, mag, sunDist, lightSec: eq.dist * AU_KM / 299792.458 };
}

/** Altitude threshold that counts as rising/setting: refraction, plus the disc radius for Sun and Moon. */
const horizonAlt = (id: BodyId) => (id === 'sun' || id === 'moon' ? -0.833 : -0.567);

export interface RiseSet {
  rise?: number;
  set?: number;
  /** Time of highest altitude in the window and that altitude. */
  transit: number;
  transitAlt: number;
  alwaysUp: boolean;
  alwaysDown: boolean;
}

/** First rise, first set and the culmination within `hours` after `from`. 10-minute scan, bisected edges. */
export function riseTransitSet(id: BodyId, from: number, lat: number, lon: number, hours = 24): RiseSet {
  const h0 = horizonAlt(id);
  const f = (t: number) => bodyHorizontal(id, t, lat, lon).alt - h0;
  const step = 600000;
  const n = Math.round((hours * 3600000) / step);
  let prev = f(from), best = prev, bestT = from, rise: number | undefined, set: number | undefined, up = prev > 0, down = prev <= 0;
  for (let i = 1; i <= n; i++) {
    const t = from + i * step;
    const v = f(t);
    if (v > best) (best = v), (bestT = t);
    if (v > 0) down = false;
    else up = false;
    if (prev <= 0 !== v <= 0) {
      let a = t - step, b = t, fa = prev;
      for (let k = 0; k < 12; k++) {
        const m = (a + b) / 2, fm = f(m);
        if (fa <= 0 === fm <= 0) (a = m), (fa = fm);
        else b = m;
      }
      const x = (a + b) / 2;
      if (prev <= 0 && rise === undefined) rise = x;
      else if (prev > 0 && set === undefined) set = x;
    }
    prev = v;
  }
  // Refine the culmination with a parabola through its neighbours.
  const y0 = f(bestT - step), y2 = f(bestT + step), den = y0 - 2 * best + y2;
  if (den < 0) {
    const dx = (0.5 * (y0 - y2)) / den;
    if (Math.abs(dx) <= 1) (bestT += dx * step), (best = f(bestT));
  }
  return { rise, set, transit: bestT, transitAlt: best + h0, alwaysUp: up, alwaysDown: down };
}

export interface Darkness {
  sunset?: number;
  civilDusk?: number;
  nauticalDusk?: number;
  /** Start / end of astronomical darkness (Sun below −18°). */
  astroDusk?: number;
  astroDawn?: number;
  nauticalDawn?: number;
  civilDawn?: number;
  sunrise?: number;
  /** Lowest Sun altitude in the window. */
  minSunAlt: number;
}

/** Twilight boundaries for the night that follows `from` (scans 24 h). */
export function darkness(from: number, lat: number, lon: number): Darkness {
  const alt = (t: number) => bodyHorizontal('sun', t, lat, lon).alt;
  const step = 300000;
  const out: Darkness = { minSunAlt: 90 };
  const levels: [number, keyof Darkness, keyof Darkness][] = [[-0.833, 'sunset', 'sunrise'], [-6, 'civilDusk', 'civilDawn'], [-12, 'nauticalDusk', 'nauticalDawn'], [-18, 'astroDusk', 'astroDawn']];
  let prev = alt(from);
  for (let i = 1; i <= 288; i++) {
    const t = from + i * step;
    const v = alt(t);
    out.minSunAlt = Math.min(out.minSunAlt, v);
    for (const [lv, down, up] of levels) {
      if (prev > lv === v > lv) continue;
      const x = t - step + (step * (prev - lv)) / (prev - v);
      const k = v < prev ? down : up;
      if (out[k] === undefined) (out as unknown as Record<string, number>)[k] = x;
    }
    prev = v;
  }
  return out;
}

/** Ecliptic as equatorial-of-date points, for drawing. */
export function eclipticPoints(t: number, stepDeg = 5): { ra: number; dec: number }[] {
  const T = centuries(t);
  const out: { ra: number; dec: number }[] = [];
  for (let l = 0; l <= 360; l += stepDeg) out.push(eclToEq(l, 0, T));
  return out;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass16 = (az: number) => COMPASS[Math.round(norm360(az) / 22.5) % 16];
/** Right ascension in degrees as "HHh MMm". */
export const raLabel = (ra: number) => {
  const h = norm360(ra) / 15;
  const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}h ${String(mm).padStart(2, '0')}m`;
};
export const decLabel = (dec: number) => `${dec < 0 ? '−' : '+'}${Math.abs(dec).toFixed(1)}°`;
