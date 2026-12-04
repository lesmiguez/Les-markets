/**
 * Unpowered flight: International Standard Atmosphere and a point-mass glider with a
 * parabolic drag polar CD = CD0 + CL²/(π·AR·e). SI units. No thrust, no thermals, no flaps.
 */
export const G0 = 9.80665;

export interface Air {
  T: number;
  p: number;
  rho: number;
  /** Speed of sound, m/s. */
  a: number;
}
/** ISA up to 20 km (troposphere + isothermal lower stratosphere). */
export function isa(hM: number): Air {
  const R = 287.05287, T0 = 288.15, p0 = 101325, L = 0.0065;
  const h = Math.max(-500, Math.min(20000, hM));
  let T: number, p: number;
  if (h <= 11000) {
    T = T0 - L * h;
    p = p0 * (T / T0) ** (G0 / (L * R));
  } else {
    T = 216.65;
    p = 22632.06 * Math.exp((-G0 * (h - 11000)) / (R * T));
  }
  return { T, p, rho: p / (R * T), a: Math.sqrt(1.4 * R * T) };
}
/** Density altitude (m) for a pressure altitude and outside air temperature (°C). */
export function densityAltitude(pressureAltM: number, oatC: number): number {
  const std = isa(pressureAltM);
  const rho = std.p / (287.05287 * (oatC + 273.15));
  // Invert the tropospheric density law.
  return (288.15 / 0.0065) * (1 - (rho / 1.225) ** (1 / (G0 / (0.0065 * 287.05287) - 1)));
}

export interface Airframe {
  name: string;
  massKg: number;
  wingAreaM2: number;
  aspect: number;
  cd0: number;
  /** Oswald efficiency. */
  e: number;
  clMax: number;
}
export const AIRFRAMES: Airframe[] = [
  { name: 'Sailplane (15 m class)', massKg: 350, wingAreaM2: 10.5, aspect: 21.4, cd0: 0.011, e: 0.92, clMax: 1.4 },
  { name: 'Light aircraft, engine out', massKg: 1000, wingAreaM2: 16.2, aspect: 7.4, cd0: 0.034, e: 0.78, clMax: 1.6 },
  { name: 'Airliner, engines out', massKg: 65000, wingAreaM2: 122.6, aspect: 9.5, cd0: 0.022, e: 0.8, clMax: 1.5 },
  { name: 'Paraglider', massKg: 100, wingAreaM2: 26, aspect: 5.2, cd0: 0.075, e: 0.75, clMax: 1.2 },
  { name: 'Lifting body', massKg: 9000, wingAreaM2: 32, aspect: 1.4, cd0: 0.06, e: 0.7, clMax: 0.9 },
];

export const kFactor = (a: Airframe) => 1 / (Math.PI * a.aspect * a.e);
/** Best lift-to-drag ratio and the lift coefficient where it occurs. */
export function bestGlide(a: Airframe): { ld: number; cl: number } {
  const k = kFactor(a);
  return { ld: 1 / (2 * Math.sqrt(a.cd0 * k)), cl: Math.sqrt(a.cd0 / k) };
}
/** True airspeed for a lift coefficient in steady flight, m/s. */
export const speedForCl = (a: Airframe, cl: number, rho: number) => Math.sqrt((2 * a.massKg * G0) / (rho * a.wingAreaM2 * cl));
export const stallSpeed = (a: Airframe, rho: number) => speedForCl(a, a.clMax, rho);

/** Steady-glide sink rate (m/s, positive down) at a true airspeed. */
export function sinkRate(a: Airframe, v: number, rho: number): number {
  const q = 0.5 * rho * v * v;
  const cl = (a.massKg * G0) / (q * a.wingAreaM2);
  const cd = a.cd0 + kFactor(a) * cl * cl;
  return (v * cd) / Math.sqrt(cl * cl + cd * cd);
}
/** Glide ratio over the ground at airspeed v with a headwind (m/s, negative = tailwind). */
export const groundGlide = (a: Airframe, v: number, rho: number, headwind: number) => (Math.sqrt(Math.max(0, v * v - sinkRate(a, v, rho) ** 2)) - headwind) / sinkRate(a, v, rho);
/** Airspeed that maximises distance over the ground for a wind. */
export function speedToFly(a: Airframe, rho: number, headwind: number): { v: number; glide: number } {
  let best = { v: 0, glide: -Infinity };
  const vs = stallSpeed(a, rho);
  for (let v = vs; v < vs * 4; v += vs / 200) {
    const g = groundGlide(a, v, rho, headwind);
    if (g > best.glide) best = { v, glide: g };
  }
  return best;
}
export function minSink(a: Airframe, rho: number): { v: number; sink: number } {
  let best = { v: 0, sink: Infinity };
  const vs = stallSpeed(a, rho);
  for (let v = vs; v < vs * 3; v += vs / 200) {
    const s = sinkRate(a, v, rho);
    if (s < best.sink) best = { v, sink: s };
  }
  return best;
}

export interface FlightState {
  t: number;
  /** Distance over the ground, m. */
  x: number;
  /** Altitude, m. */
  h: number;
  /** True airspeed, m/s. */
  v: number;
  /** Flight-path angle, rad (negative = descending). */
  gamma: number;
}
/**
 * One RK4 step of longitudinal point-mass motion at a fixed lift coefficient (stick held still).
 * dV/dt = −D/m − g·sinγ,  dγ/dt = (L/m − g·cosγ)/V. Wind moves the ground track only.
 */
export function stepFlight(a: Airframe, s: FlightState, cl: number, dt: number, headwind = 0): FlightState {
  const cd = a.cd0 + kFactor(a) * cl * cl;
  const f = (h: number, v: number, g: number): [number, number, number, number] => {
    const q = 0.5 * isa(h).rho * v * v * a.wingAreaM2;
    return [v * Math.cos(g) - headwind, v * Math.sin(g), (-q * cd) / a.massKg - G0 * Math.sin(g), ((q * cl) / a.massKg - G0 * Math.cos(g)) / v];
  };
  const k1 = f(s.h, s.v, s.gamma);
  const k2 = f(s.h + (k1[1] * dt) / 2, s.v + (k1[2] * dt) / 2, s.gamma + (k1[3] * dt) / 2);
  const k3 = f(s.h + (k2[1] * dt) / 2, s.v + (k2[2] * dt) / 2, s.gamma + (k2[3] * dt) / 2);
  const k4 = f(s.h + k3[1] * dt, s.v + k3[2] * dt, s.gamma + k3[3] * dt);
  const w = (i: number) => (dt * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])) / 6;
  return { t: s.t + dt, x: s.x + w(0), h: s.h + w(1), v: s.v + w(2), gamma: s.gamma + w(3) };
}
/** Lanchester's phugoid period for a trim speed, s. */
export const phugoidPeriod = (v: number) => (Math.PI * Math.SQRT2 * v) / G0;
