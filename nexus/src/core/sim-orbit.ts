/**
 * Two-body orbital mechanics around Earth (point mass, no drag, no J2).
 * Units: km, s, km/s, radians unless a name says otherwise.
 */
export const MU = 398600.4418; // km^3/s^2
export const RE = 6378.137; // km, equatorial radius
export const SIDEREAL_DAY = 86164.0905; // s
export const REENTRY_ALT = 120; // km — below this the atmosphere wins; used as the "re-entry" line

export interface Elements {
  /** Semi-major axis (negative for hyperbolic). */
  a: number;
  e: number;
  /** Specific orbital energy, km^2/s^2. */
  energy: number;
  /** Specific angular momentum, km^2/s. */
  h: number;
  /** Semi-latus rectum. */
  p: number;
  /** Periapsis / apoapsis radius from Earth's centre (apoapsis is Infinity when unbound). */
  rp: number;
  ra: number;
  /** Seconds; Infinity when unbound. */
  period: number;
  bound: boolean;
  /** Periapsis dips below the re-entry line. */
  reenters: boolean;
}

export const circularSpeed = (r: number) => Math.sqrt(MU / r);
export const escapeSpeed = (r: number) => Math.sqrt((2 * MU) / r);
/** Vis-viva: speed at radius r on an orbit of semi-major axis a. */
export const visViva = (r: number, a: number) => Math.sqrt(MU * (2 / r - 1 / a));
export const periodOf = (a: number) => 2 * Math.PI * Math.sqrt((a * a * a) / MU);
/** Semi-major axis for a given period. */
export const smaForPeriod = (T: number) => Math.cbrt(MU * (T / (2 * Math.PI)) ** 2);

/** Orbit from radius, speed and flight-path angle (angle of velocity above the local horizontal). */
export function elements(r: number, v: number, gamma: number): Elements {
  const energy = (v * v) / 2 - MU / r;
  const h = r * v * Math.cos(gamma);
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (MU * MU)));
  const p = (h * h) / MU;
  const bound = energy < -1e-9;
  const a = Math.abs(energy) < 1e-12 ? Infinity : -MU / (2 * energy);
  const rp = p / (1 + e);
  const ra = bound ? p / (1 - e) : Infinity;
  return { a, e, energy, h, p, rp, ra, period: bound ? periodOf(a) : Infinity, bound, reenters: rp < RE + REENTRY_ALT };
}

/** In-plane state vector → elements plus orientation (argument of periapsis in the plane) and true anomaly. */
export function fromState(x: number, y: number, vx: number, vy: number): Elements & { argp: number; nu: number } {
  const r = Math.hypot(x, y), v = Math.hypot(vx, vy);
  const vr = (x * vx + y * vy) / r;
  const gamma = Math.asin(Math.max(-1, Math.min(1, vr / (v || 1e-12))));
  const el = elements(r, v, gamma);
  const hz = x * vy - y * vx;
  // Eccentricity vector
  const ex = (vy * hz) / MU - x / r, ey = (-vx * hz) / MU - y / r;
  const argp = el.e > 1e-8 ? Math.atan2(ey, ex) : 0;
  let nu = Math.atan2(y, x) - argp;
  if (hz < 0) nu = -nu;
  return { ...el, argp, nu: ((nu % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) };
}

export interface Hohmann {
  v1: number;
  v2: number;
  /** Burn at the inner orbit, km/s. */
  dv1: number;
  /** Burn at the outer orbit, km/s. */
  dv2: number;
  total: number;
  /** Transfer time, s (half the transfer ellipse period). */
  tof: number;
  aTransfer: number;
}
export function hohmann(r1: number, r2: number): Hohmann {
  const at = (r1 + r2) / 2;
  const v1 = circularSpeed(r1), v2 = circularSpeed(r2);
  const dv1 = Math.abs(visViva(r1, at) - v1);
  const dv2 = Math.abs(v2 - visViva(r2, at));
  return { v1, v2, dv1, dv2, total: dv1 + dv2, tof: periodOf(at) / 2, aTransfer: at };
}

/** Solve Kepler's equation M = E − e sin E (elliptic). */
export function solveKepler(M: number, e: number): number {
  let E = e < 0.8 ? M : Math.PI;
  for (let i = 0; i < 30; i++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}
export const trueFromEcc = (E: number, e: number) => 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));

/**
 * Sub-satellite track over a rotating Earth for an elliptical orbit.
 * Angles in degrees; starts at periapsis at t = 0 with ascending node at lon0.
 */
export function groundTrack(a: number, e: number, incDeg: number, argpDeg: number, duration: number, steps = 360, lon0 = 0): { lat: number; lon: number; t: number }[] {
  const n = Math.sqrt(MU / (a * a * a));
  const i = (incDeg * Math.PI) / 180, w = (argpDeg * Math.PI) / 180;
  const we = (2 * Math.PI) / SIDEREAL_DAY;
  const out: { lat: number; lon: number; t: number }[] = [];
  for (let k = 0; k <= steps; k++) {
    const t = (duration * k) / steps;
    const nu = trueFromEcc(solveKepler((n * t) % (2 * Math.PI), e), e);
    const u = w + nu;
    const lat = Math.asin(Math.sin(i) * Math.sin(u));
    const lon = Math.atan2(Math.cos(i) * Math.sin(u), Math.cos(u)) - we * t;
    out.push({ lat: (lat * 180) / Math.PI, lon: ((((lon * 180) / Math.PI + lon0 + 180) % 360) + 360) % 360 - 180, t });
  }
  return out;
}

/** One RK4 step of planar two-body motion. State [x, y, vx, vy]. */
export function rk4(s: Float64Array | number[], dt: number): [number, number, number, number] {
  const f = (x: number, y: number, vx: number, vy: number): [number, number, number, number] => {
    const r3 = Math.hypot(x, y) ** 3;
    return [vx, vy, (-MU * x) / r3, (-MU * y) / r3];
  };
  const k1 = f(s[0], s[1], s[2], s[3]);
  const k2 = f(s[0] + (k1[0] * dt) / 2, s[1] + (k1[1] * dt) / 2, s[2] + (k1[2] * dt) / 2, s[3] + (k1[3] * dt) / 2);
  const k3 = f(s[0] + (k2[0] * dt) / 2, s[1] + (k2[1] * dt) / 2, s[2] + (k2[2] * dt) / 2, s[3] + (k2[3] * dt) / 2);
  const k4 = f(s[0] + k3[0] * dt, s[1] + k3[1] * dt, s[2] + k3[2] * dt, s[3] + k3[3] * dt);
  return [0, 1, 2, 3].map((i) => s[i] + (dt * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])) / 6) as [number, number, number, number];
}
