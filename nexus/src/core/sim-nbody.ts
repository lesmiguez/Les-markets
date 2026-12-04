/**
 * Planar N-body gravity with a symplectic kick-drift-kick leapfrog.
 * Dimensionless unless a preset says otherwise; G is carried by the system.
 */
export interface Body {
  m: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Display only. */
  name?: string;
  color?: number;
  /** Massless tracer: feels gravity, exerts none. */
  test?: boolean;
}
export interface System {
  G: number;
  /** Plummer softening length (avoids singular close encounters). */
  soft: number;
  bodies: Body[];
}

export function accelerations(sys: System, ax: Float64Array, ay: Float64Array): void {
  const b = sys.bodies, n = b.length, e2 = sys.soft * sys.soft;
  ax.fill(0, 0, n);
  ay.fill(0, 0, n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (b[i].test && b[j].test) continue;
      const dx = b[j].x - b[i].x, dy = b[j].y - b[i].y;
      const r2 = dx * dx + dy * dy + e2;
      const inv = sys.G / (r2 * Math.sqrt(r2));
      if (!b[j].test) { ax[i] += dx * inv * b[j].m; ay[i] += dy * inv * b[j].m; }
      if (!b[i].test) { ax[j] -= dx * inv * b[i].m; ay[j] -= dy * inv * b[i].m; }
    }
  }
}

/** Advance by `steps` leapfrog steps of size dt (in place). */
export function advance(sys: System, dt: number, steps: number): void {
  const b = sys.bodies, n = b.length;
  const ax = new Float64Array(n), ay = new Float64Array(n);
  accelerations(sys, ax, ay);
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < n; i++) {
      b[i].vx += (ax[i] * dt) / 2; b[i].vy += (ay[i] * dt) / 2;
      b[i].x += b[i].vx * dt; b[i].y += b[i].vy * dt;
    }
    accelerations(sys, ax, ay);
    for (let i = 0; i < n; i++) { b[i].vx += (ax[i] * dt) / 2; b[i].vy += (ay[i] * dt) / 2; }
  }
}

/** Total mechanical energy (kinetic + pairwise potential) of the massive bodies. */
export function energy(sys: System): number {
  const b = sys.bodies.filter((x) => !x.test);
  let E = 0;
  for (let i = 0; i < b.length; i++) {
    E += 0.5 * b[i].m * (b[i].vx ** 2 + b[i].vy ** 2);
    for (let j = i + 1; j < b.length; j++) E -= (sys.G * b[i].m * b[j].m) / Math.sqrt((b[j].x - b[i].x) ** 2 + (b[j].y - b[i].y) ** 2 + sys.soft ** 2);
  }
  return E;
}

export function centreOfMass(sys: System): { x: number; y: number; vx: number; vy: number; m: number } {
  let m = 0, x = 0, y = 0, vx = 0, vy = 0;
  for (const b of sys.bodies) if (!b.test) { m += b.m; x += b.m * b.x; y += b.m * b.y; vx += b.m * b.vx; vy += b.m * b.vy; }
  return { x: x / m, y: y / m, vx: vx / m, vy: vy / m, m };
}

/** Shift to the centre-of-mass frame so the system does not drift off screen. */
export function recentre(sys: System): System {
  const c = centreOfMass(sys);
  for (const b of sys.bodies) { b.x -= c.x; b.y -= c.y; b.vx -= c.vx; b.vy -= c.vy; }
  return sys;
}

export interface Preset {
  id: string;
  name: string;
  about: string;
  /** Length/time unit labels for readouts. */
  units: { len: string; time: string };
  dt: number;
  /** Half-width of the initial view, in length units. */
  view: number;
  /** Index of a body to draw the co-rotating frame against (with body 0), if useful. */
  rotating?: [number, number];
  make(): System;
}

const G_AU = 4 * Math.PI * Math.PI; // AU^3 / (yr^2 · solar mass)
const circ = (G: number, M: number, r: number) => Math.sqrt((G * M) / r);

export const PRESETS: Preset[] = [
  {
    id: 'figure8', name: 'Figure-eight', units: { len: 'u', time: 'u' }, dt: 0.001, view: 1.5,
    about: 'Three equal masses chasing each other around one figure-eight path — a real, stable solution found in 1993 (Moore; Chenciner & Montgomery).',
    make: () => {
      const vx = -0.93240737, vy = -0.86473146;
      return { G: 1, soft: 0, bodies: [
        { m: 1, x: 0.97000436, y: -0.24308753, vx: -vx / 2, vy: -vy / 2, color: 0 },
        { m: 1, x: -0.97000436, y: 0.24308753, vx: -vx / 2, vy: -vy / 2, color: 1 },
        { m: 1, x: 0, y: 0, vx, vy, color: 2 },
      ] };
    },
  },
  {
    id: 'binary', name: 'Binary star + planet', units: { len: 'AU', time: 'yr' }, dt: 0.0005, view: 4,
    about: 'Two stars orbit each other while a planet circles both from farther out. Move the planet closer and its orbit stops being stable.',
    make: () => {
      const m1 = 1, m2 = 0.7, d = 0.6, M = m1 + m2;
      const w = Math.sqrt((G_AU * M) / d ** 3);
      const r1 = (d * m2) / M, r2 = (d * m1) / M;
      return recentre({ G: G_AU, soft: 0.002, bodies: [
        { m: m1, x: -r1, y: 0, vx: 0, vy: -w * r1, name: 'Star A', color: 3 },
        { m: m2, x: r2, y: 0, vx: 0, vy: w * r2, name: 'Star B', color: 4 },
        { m: 3e-6, x: 2.6, y: 0, vx: 0, vy: circ(G_AU, M, 2.6), name: 'Planet', color: 0 },
      ] });
    },
  },
  {
    id: 'sem', name: 'Sun – Earth – Moon', units: { len: 'AU', time: 'yr' }, dt: 0.00002, view: 1.3,
    about: 'Real masses and distances. The Moon is so close to Earth that you must follow Earth and zoom in to see it loop.',
    make: () => {
      const me = 3.003e-6, mm = 3.694e-8, dm = 0.00257;
      const ve = circ(G_AU, 1, 1), vm = circ(G_AU, me, dm);
      return recentre({ G: G_AU, soft: 0, bodies: [
        { m: 1, x: 0, y: 0, vx: 0, vy: 0, name: 'Sun', color: 3 },
        { m: me, x: 1, y: 0, vx: 0, vy: ve, name: 'Earth', color: 1 },
        { m: mm, x: 1 + dm, y: 0, vx: 0, vy: ve + vm, name: 'Moon', color: 5 },
      ] });
    },
  },
  {
    id: 'lagrange', name: 'Lagrange points', units: { len: 'AU', time: 'yr' }, dt: 0.002, view: 7.5, rotating: [0, 1],
    about: 'A star, a Jupiter-size planet and massless tracers. Tracers placed 60° ahead of and behind the planet (L4, L5) stay there; switch to the rotating frame to see them hover.',
    make: () => {
      const mp = 0.000954, a = 5.2, M = 1 + mp;
      const w = Math.sqrt((G_AU * M) / a ** 3);
      const bodies: Body[] = [
        { m: 1, x: (-a * mp) / M, y: 0, vx: 0, vy: (-w * a * mp) / M, name: 'Star', color: 3 },
        { m: mp, x: a / M, y: 0, vx: 0, vy: (w * a) / M, name: 'Planet', color: 4 },
      ];
      // Tracers around L4 and L5 (±60°) and a ring of others at the same distance.
      for (const base of [60, -60]) for (let k = 0; k < 14; k++) {
        const th = ((base + (k - 6.5) * 0.9) * Math.PI) / 180, r = a * (1 + ((k % 3) - 1) * 0.004);
        bodies.push({ m: 0, test: true, x: r * Math.cos(th), y: r * Math.sin(th), vx: -w * r * Math.sin(th), vy: w * r * Math.cos(th), color: base > 0 ? 0 : 2 });
      }
      for (let k = 0; k < 16; k++) {
        const th = ((100 + k * 10) * Math.PI) / 180;
        bodies.push({ m: 0, test: true, x: a * Math.cos(th), y: a * Math.sin(th), vx: -w * a * Math.sin(th), vy: w * a * Math.cos(th), color: 5 });
      }
      return { G: G_AU, soft: 0, bodies };
    },
  },
  {
    id: 'slingshot', name: 'Gravity assist', units: { len: 'AU', time: 'yr' }, dt: 0.0002, view: 9,
    about: 'A probe swings behind a moving planet and leaves faster than it arrived. The planet slows by an immeasurably small amount in exchange.',
    make: () => {
      const mp = 0.000954, a = 5.2;
      const vp = circ(G_AU, 1, a);
      // Planet phase chosen so the probe passes ~0.013 AU behind it about 2.4 years after launch.
      const PH = 1.806;
      return { G: G_AU, soft: 0.0005, bodies: [
        { m: 1, x: 0, y: 0, vx: 0, vy: 0, name: 'Star', color: 3 },
        { m: mp, x: a * Math.cos(PH), y: a * Math.sin(PH), vx: -vp * Math.sin(PH), vy: vp * Math.cos(PH), name: 'Planet', color: 4 },
        { m: 0, test: true, x: 1, y: 0, vx: 0, vy: 8.2, name: 'Probe', color: 0 },
      ] };
    },
  },
  {
    id: 'cluster', name: 'Random cluster', units: { len: 'u', time: 'u' }, dt: 0.002, view: 3,
    about: 'Twelve bodies with random positions. Close encounters fling some out while others pair up — this is how star clusters evaporate.',
    make: () => {
      let s = 7;
      const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 4294967296);
      const bodies: Body[] = [];
      for (let i = 0; i < 12; i++) {
        const r = 0.3 + 1.6 * Math.sqrt(rnd()), th = rnd() * Math.PI * 2, v = 0.55 * Math.sqrt(12 / (r + 0.5));
        bodies.push({ m: 0.5 + rnd(), x: r * Math.cos(th), y: r * Math.sin(th), vx: -v * Math.sin(th) * (0.6 + 0.5 * rnd()), vy: v * Math.cos(th) * (0.6 + 0.5 * rnd()), color: i % 6 });
      }
      return recentre({ G: 1, soft: 0.03, bodies });
    },
  },
];
