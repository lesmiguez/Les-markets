/** Small classical systems: double pendulum, Lorenz attractor. SI units where they apply. */

export interface Pendulum {
  /** Angles from vertical (rad) and angular velocities (rad/s). */
  a1: number;
  a2: number;
  w1: number;
  w2: number;
}
export interface PendulumParams {
  m1: number;
  m2: number;
  l1: number;
  l2: number;
  g: number;
}
function pendDeriv(s: Pendulum, p: PendulumParams): [number, number, number, number] {
  const { m1, m2, l1, l2, g } = p;
  const d = s.a1 - s.a2, den = 2 * m1 + m2 - m2 * Math.cos(2 * d);
  const dw1 = (-g * (2 * m1 + m2) * Math.sin(s.a1) - m2 * g * Math.sin(s.a1 - 2 * s.a2) - 2 * Math.sin(d) * m2 * (s.w2 * s.w2 * l2 + s.w1 * s.w1 * l1 * Math.cos(d))) / (l1 * den);
  const dw2 = (2 * Math.sin(d) * (s.w1 * s.w1 * l1 * (m1 + m2) + g * (m1 + m2) * Math.cos(s.a1) + s.w2 * s.w2 * l2 * m2 * Math.cos(d))) / (l2 * den);
  return [s.w1, s.w2, dw1, dw2];
}
export function stepPendulum(s: Pendulum, p: PendulumParams, dt: number): Pendulum {
  const add = (b: Pendulum, k: number[], h: number): Pendulum => ({ a1: b.a1 + k[0] * h, a2: b.a2 + k[1] * h, w1: b.w1 + k[2] * h, w2: b.w2 + k[3] * h });
  const k1 = pendDeriv(s, p), k2 = pendDeriv(add(s, k1, dt / 2), p), k3 = pendDeriv(add(s, k2, dt / 2), p), k4 = pendDeriv(add(s, k3, dt), p);
  return add(s, k1.map((_, i) => (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) / 6), dt);
}
export function pendulumEnergy(s: Pendulum, p: PendulumParams): number {
  const { m1, m2, l1, l2, g } = p;
  const T = 0.5 * m1 * (l1 * s.w1) ** 2 + 0.5 * m2 * ((l1 * s.w1) ** 2 + (l2 * s.w2) ** 2 + 2 * l1 * l2 * s.w1 * s.w2 * Math.cos(s.a1 - s.a2));
  const V = -(m1 + m2) * g * l1 * Math.cos(s.a1) - m2 * g * l2 * Math.cos(s.a2);
  return T + V;
}
/** Small-angle period of a simple pendulum, s. */
export const simplePeriod = (l: number, g: number) => 2 * Math.PI * Math.sqrt(l / g);

export type Vec3 = [number, number, number];
export interface LorenzParams {
  sigma: number;
  rho: number;
  beta: number;
}
export function stepLorenz(s: Vec3, p: LorenzParams, dt: number): Vec3 {
  const f = (v: Vec3): Vec3 => [p.sigma * (v[1] - v[0]), v[0] * (p.rho - v[2]) - v[1], v[0] * v[1] - p.beta * v[2]];
  const add = (a: Vec3, k: Vec3, h: number): Vec3 => [a[0] + k[0] * h, a[1] + k[1] * h, a[2] + k[2] * h];
  const k1 = f(s), k2 = f(add(s, k1, dt / 2)), k3 = f(add(s, k2, dt / 2)), k4 = f(add(s, k3, dt));
  return [0, 1, 2].map((i) => s[i] + (dt * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])) / 6) as Vec3;
}
