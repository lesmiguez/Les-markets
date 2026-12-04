import { describe, it, expect } from 'vitest';
import * as O from './sim-orbit';
import * as N from './sim-nbody';
import * as R from './sim-radio';
import * as S from './sim-solar';
import * as G from './sim-growth';
import * as F from './sim-flight';
import * as P from './sim-physics';
import * as T from './sim-net';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('sim-orbit', () => {
  it('ISS: speed and period', () => {
    const r = O.RE + 420;
    near(O.circularSpeed(r), 7.66, 0.01);
    near(O.periodOf(r) / 60, 92.8, 0.3);
  });
  it('geostationary radius from the sidereal day', () => near(O.smaForPeriod(O.SIDEREAL_DAY), 42164, 2));
  it('escape speed at the surface', () => near(O.escapeSpeed(O.RE), 11.18, 0.01));
  it('Hohmann LEO (300 km) → GEO', () => {
    const h = O.hohmann(O.RE + 300, 42164);
    near(h.dv1, 2.43, 0.02);
    near(h.dv2, 1.47, 0.02);
    near(h.total, 3.89, 0.03);
    near(h.tof / 3600, 5.27, 0.05);
  });
  it('elements: circular, elliptic, escape', () => {
    const r = O.RE + 500;
    const c = O.elements(r, O.circularSpeed(r), 0);
    near(c.e, 0, 1e-9);
    near(c.rp, r, 1e-6);
    const m = O.elements(O.RE + 500, O.visViva(O.RE + 500, 26562), 0); // Molniya-like
    near(m.a, 26562, 1e-6);
    near(m.period / 3600, 11.97, 0.02);
    near(m.ra - O.RE, 39868, 5);
    expect(O.elements(r, O.escapeSpeed(r) * 1.01, 0).bound).toBe(false);
    expect(O.elements(r, O.circularSpeed(r) * 0.97, 0).reenters).toBe(true);
  });
  it('fromState agrees with elements and RK4 conserves the orbit', () => {
    const r = O.RE + 700, v = O.circularSpeed(r) * 1.1;
    let s: number[] = [r, 0, 0, v];
    const e0 = O.fromState(r, 0, 0, v);
    near(e0.nu, 0, 1e-6);
    for (let i = 0; i < 2000; i++) s = O.rk4(s, 5);
    const e1 = O.fromState(s[0], s[1], s[2], s[3]);
    near(e1.a, e0.a, 0.5);
    near(e1.e, e0.e, 1e-5);
  });
  it('Kepler solver and ground track', () => {
    const E = O.solveKepler(1, 0.7);
    near(E - 0.7 * Math.sin(E), 1, 1e-10);
    const tr = O.groundTrack(O.RE + 420, 0, 51.6, 0, O.periodOf(O.RE + 420), 180);
    near(Math.max(...tr.map((p) => p.lat)), 51.6, 0.2);
    // After one orbit the track has shifted west by the Earth's rotation (~23°).
    const shift = ((tr[0].lon - tr[tr.length - 1].lon + 540) % 360) - 180;
    near(shift, (360 * O.periodOf(O.RE + 420)) / O.SIDEREAL_DAY, 0.2);
  });
});

describe('sim-nbody', () => {
  it('leapfrog conserves energy on the figure-eight and it is periodic', () => {
    const p = N.PRESETS.find((x) => x.id === 'figure8')!;
    const sys = p.make();
    const e0 = N.energy(sys), x0 = sys.bodies[0].x, y0 = sys.bodies[0].y;
    N.advance(sys, 0.001, Math.round(6.3259 / 0.001));
    near(N.energy(sys) / e0, 1, 1e-5);
    near(sys.bodies[0].x, x0, 0.01);
    near(sys.bodies[0].y, y0, 0.01);
  });
  it('Earth returns after one year around the Sun', () => {
    const sys = N.PRESETS.find((x) => x.id === 'sem')!.make();
    const e = sys.bodies[1], s = sys.bodies[0];
    const a0 = Math.atan2(e.y - s.y, e.x - s.x);
    N.advance(sys, 0.00002, 50000);
    near(Math.atan2(e.y - s.y, e.x - s.x), a0, 0.01);
    near(Math.hypot(e.x - s.x, e.y - s.y), 1, 0.01);
    // The Moon is still bound to Earth.
    expect(Math.hypot(sys.bodies[2].x - e.x, sys.bodies[2].y - e.y)).toBeLessThan(0.004);
  });
  it('L4 tracers stay near 60° ahead of the planet for 10 orbits', () => {
    const sys = N.PRESETS.find((x) => x.id === 'lagrange')!.make();
    N.advance(sys, 0.002, Math.round((11.86 * 10) / 0.002));
    const st = sys.bodies[0], pl = sys.bodies[1];
    const pa = Math.atan2(pl.y - st.y, pl.x - st.x);
    for (const t of sys.bodies.slice(2, 16)) {
      let d = ((Math.atan2(t.y - st.y, t.x - st.x) - pa) * 180) / Math.PI;
      d = ((d % 360) + 360) % 360;
      expect(d).toBeGreaterThan(30);
      expect(d).toBeLessThan(100);
    }
  });
  it('gravity assist: the probe leaves faster than it arrived', () => {
    const sys = N.PRESETS.find((x) => x.id === 'slingshot')!.make();
    const probe = sys.bodies[2];
    const eps = (b: N.Body) => 0.5 * (b.vx ** 2 + b.vy ** 2) - (sys.G * 1) / Math.hypot(b.x, b.y);
    const before = eps(probe);
    N.advance(sys, 0.0002, 30000);
    expect(eps(probe)).toBeGreaterThan(before);
  });
});

describe('sim-radio', () => {
  it('free-space path loss', () => {
    near(R.fspl(1, 2400), 100.05, 0.05);
    near(R.fspl(10, 146), 95.73, 0.05);
  });
  it('Fresnel radius and earth bulge', () => {
    near(R.fresnelRadius(5, 5, 2400), 17.67, 0.1);
    near(R.earthBulge(25, 25), 36.8, 0.3);
    near(R.radioHorizon(10), 13.0, 0.1);
  });
  it('knife edge', () => {
    near(R.knifeEdgeLoss(0), 6.03, 0.05); // grazing
    near(R.knifeEdgeLoss(1), 13.9, 0.2);
    expect(R.knifeEdgeLoss(-1)).toBe(0);
  });
  it('two-ray: +6 dB at a peak, 40 dB/decade far out', () => {
    expect(R.twoRayGain(0.05, 10, 2, 462.6)).toBeLessThanOrEqual(6.03);
    const far1 = R.fspl(20, 462.6) - R.twoRayGain(20, 10, 2, 462.6), far2 = R.fspl(200, 462.6) - R.twoRayGain(200, 10, 2, 462.6);
    near(far2 - far1, 40, 0.5);
  });
  it('path analysis: flat is clear, a ridge is not', () => {
    const flat = R.analysePath({ dKm: 5, terrain: new Array(51).fill(0), htM: 30, hrM: 30 }, 915);
    expect(flat.lineOfSight).toBe(true);
    expect(flat.diffraction).toBe(0);
    const t = new Array(51).fill(0);
    t[25] = 80;
    const ridge = R.analysePath({ dKm: 5, terrain: t, htM: 10, hrM: 10 }, 915);
    expect(ridge.lineOfSight).toBe(false);
    expect(ridge.diffraction).toBeGreaterThan(20);
  });
  it('link budget', () => {
    near(R.wattsToDbm(5), 36.99, 0.01);
    const b = R.linkBudget({ txW: 0.1, txGain: 2, rxGain: 2, lossesDb: 1, sensDbm: -120, dKm: 10, fMHz: 915, diffraction: 0 });
    near(b.rxDbm, 20 + 4 - 1 - R.fspl(10, 915), 1e-9);
    near(b.margin, b.rxDbm + 120, 1e-9);
  });
});

describe('sim-solar', () => {
  it('air mass and clear-sky beam', () => {
    near(S.airMass(90), 1, 0.01);
    near(S.airMass(30), 2, 0.02);
    near(S.clearSkyDni(90, 80), 0.7 * S.extraterrestrial(80), 5);
  });
  it('equator at equinox: 12 h day, sun overhead, ~7–8.5 kWh/m² horizontal', () => {
    const d = S.dayCurve(0, 80, { tilt: 0, azimuth: 180 });
    near(d.dayLength, 12, 0.3);
    expect(d.noonAlt).toBeGreaterThan(88);
    expect(d.ghiDay).toBeGreaterThan(7);
    expect(d.ghiDay).toBeLessThan(8.6);
  });
  it('seasons at 45°N and polar night', () => {
    const summer = S.dayCurve(45, 172, { tilt: 30, azimuth: 180 }), winter = S.dayCurve(45, 355, { tilt: 30, azimuth: 180 });
    near(summer.dayLength, 15.6, 0.3);
    near(winter.dayLength, 8.7, 0.3);
    expect(summer.insolation).toBeGreaterThan(winter.insolation * 1.5);
    expect(S.dayCurve(80, 355, { tilt: 30, azimuth: 180 }).insolation).toBe(0);
  });
  it('a panel facing away from the sun gets only diffuse light; best tilt is near latitude', () => {
    const south = S.dayCurve(40, 355, { tilt: 90, azimuth: 180 }).insolation, north = S.dayCurve(40, 355, { tilt: 90, azimuth: 0 }).insolation;
    expect(south).toBeGreaterThan(north * 4);
    const t = S.bestTilt(40);
    expect(t).toBeGreaterThan(26);
    expect(t).toBeLessThan(44);
  });
  it('battery: energy balance', () => {
    const r = S.batteryRun({ lat: 30, doy: 172, panel: { tilt: 20, azimuth: 180 }, kWp: 0, derate: 1, capacityWh: 1000, loadW: 50, startSoc: 1, sky: [1] });
    near(r.soc[19], 0, 1e-9);
    expect(r.shortfallHours).toBe(4);
  });
});

describe('sim-growth', () => {
  it('future value and doubling time', () => {
    near(G.futureValue(10000, 0, 10, 0.07), 10000 * 1.07 ** 10, 1e-6);
    near(G.futureValue(0, 500, 30, 0.07), 588_000, 4000);
    near(G.doublingTime(0.07), 10.24, 0.01);
  });
  it('zero volatility collapses to the deterministic path', () => {
    const r = G.simulate({ start: 10000, monthly: 200, years: 20, mu: 0.06, sigma: 0, inflation: 0, paths: 50, seed: 1 });
    near(r.bands[2][240], G.futureValue(10000, 200, 20, 0.06), 1e-3);
    near(r.bands[0][240], r.bands[4][240], 1e-6);
  });
  it('mean of the simulated paths matches the expected return; bands are ordered; seed is reproducible', () => {
    const inp = { start: 1000, monthly: 0, years: 10, mu: 0.07, sigma: 0.15, inflation: 0, paths: 20000, seed: 42 };
    const r = G.simulate(inp);
    const mean = r.finals.reduce((a, b) => a + b, 0) / r.finals.length;
    near(mean / (1000 * 1.07 ** 10), 1, 0.02);
    for (let i = 1; i < 5; i++) expect(r.bands[i][120]).toBeGreaterThanOrEqual(r.bands[i - 1][120]);
    expect(r.bands[2][120]).toBeLessThan(mean); // median below mean: lognormal skew
    expect(G.simulate(inp).finals[100]).toBe(r.finals[100]);
  });
  it('sequence of returns matters only with withdrawals', () => {
    const rs = [-0.3, -0.1, 0.1, 0.2, 0.25];
    const none = G.sequenceDemo(rs, 100, 0);
    near(none.forward[5], none.reverse[5], 1e-9);
    const w = G.sequenceDemo(rs, 100, 5);
    expect(w.reverse[5]).toBeGreaterThan(w.forward[5]);
  });
});

describe('sim-flight', () => {
  it('ISA', () => {
    near(F.isa(0).rho, 1.225, 0.001);
    near(F.isa(11000).T, 216.65, 0.01);
    near(F.isa(11000).p, 22632, 5);
    near(F.isa(5000).rho, 0.7364, 0.001);
    near(F.isa(0).a, 340.3, 0.1);
  });
  it('density altitude rises ~120 ft per °C above standard', () => {
    near(F.densityAltitude(0, 15), 0, 1);
    near(F.densityAltitude(1524, 35) / 0.3048, 5000 + 118.8 * (35 - 5.1), 250);
  });
  it('best glide', () => {
    const s = F.AIRFRAMES[0];
    expect(F.bestGlide(s).ld).toBeGreaterThan(35);
    expect(F.bestGlide(s).ld).toBeLessThan(45);
    const c = F.AIRFRAMES[1];
    near(F.bestGlide(c).ld, 11.5, 1.5);
    const rho = 1.225, vbg = F.speedForCl(c, F.bestGlide(c).cl, rho);
    near(F.speedToFly(c, rho, 0).v, vbg, 0.6);
    near(F.speedToFly(c, rho, 0).glide, F.bestGlide(c).ld, 0.05);
    expect(F.speedToFly(c, rho, 10).v).toBeGreaterThan(vbg); // fly faster into a headwind
    expect(F.minSink(c, rho).v).toBeLessThan(vbg);
  });
  it('phugoid period matches Lanchester', () => {
    const a = F.AIRFRAMES[2], cl = F.bestGlide(a).cl;
    const v0 = F.speedForCl(a, cl, F.isa(3000).rho);
    let s: F.FlightState = { t: 0, x: 0, h: 3000, v: v0 * 1.15, gamma: -1 / F.bestGlide(a).ld };
    const peaks: number[] = [];
    let prev = s.v, rising = false;
    for (let i = 0; i < 40000 && peaks.length < 3; i++) {
      s = F.stepFlight(a, s, cl, 0.01);
      if (rising && s.v < prev) peaks.push(s.t);
      rising = s.v > prev;
      prev = s.v;
    }
    near((peaks[2] - peaks[1]) / F.phugoidPeriod(v0), 1, 0.08);
  });
});

describe('sim-physics', () => {
  const p = { m1: 1, m2: 1, l1: 1, l2: 1, g: 9.81 };
  it('double pendulum conserves energy', () => {
    let s = { a1: 2, a2: 2.5, w1: 0, w2: 0 };
    const e0 = P.pendulumEnergy(s, p);
    for (let i = 0; i < 20000; i++) s = P.stepPendulum(s, p, 0.0005);
    near(P.pendulumEnergy(s, p), e0, Math.abs(e0) * 1e-4 + 1e-4);
  });
  it('small swings are regular, large swings diverge', () => {
    const run = (a: number, eps: number) => {
      let s1 = { a1: a, a2: a, w1: 0, w2: 0 }, s2 = { a1: a + eps, a2: a, w1: 0, w2: 0 };
      for (let i = 0; i < 30000; i++) { s1 = P.stepPendulum(s1, p, 0.001); s2 = P.stepPendulum(s2, p, 0.001); }
      return Math.abs(s1.a2 - s2.a2);
    };
    expect(run(0.1, 1e-6)).toBeLessThan(1e-4);
    expect(run(2.4, 1e-6)).toBeGreaterThan(1e-2);
  });
  it('Lorenz stays on the attractor', () => {
    let s: P.Vec3 = [1, 1, 1];
    for (let i = 0; i < 20000; i++) s = P.stepLorenz(s, { sigma: 10, rho: 28, beta: 8 / 3 }, 0.005);
    expect(Math.abs(s[0])).toBeLessThan(25);
    expect(s[2]).toBeGreaterThan(0);
    expect(s[2]).toBeLessThan(55);
  });
});

describe('sim-net', () => {
  const line: T.Net = { nodes: [0, 1, 2, 3].map((i) => ({ id: i, x: i, y: 0 })), links: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }] };
  it('components and shortest path', () => {
    expect(T.components(line).largest).toBe(4);
    expect(T.shortestPath(line, 0, 3)!.hops).toBe(3);
    const cut: T.Net = { nodes: line.nodes, links: line.links.map((l, i) => ({ ...l, down: i === 1 })) };
    expect(T.components(cut).sizes.sort()).toEqual([2, 2]);
    expect(T.shortestPath(cut, 0, 3)).toBeNull();
  });
  it('bridges and articulation points', () => {
    const c = T.criticals(line);
    expect(c.bridges.size).toBe(3);
    expect([...c.nodes].sort()).toEqual([1, 2]);
    const ring: T.Net = { nodes: line.nodes, links: [...line.links, { a: 3, b: 0 }] };
    expect(T.criticals(ring).bridges.size).toBe(0);
    expect(T.criticals(ring).nodes.size).toBe(0);
  });
  it('random graph is reproducible and percolation falls from 1 to 1/N', () => {
    const a = T.randomNet(30, 0.3, 5), b = T.randomNet(30, 0.3, 5);
    expect(a.links.length).toBe(b.links.length);
    const curve = T.percolation(a, 5, 1);
    expect(curve[curve.length - 1].giant).toBeCloseTo(1 / a.nodes.length, 5);
    expect(curve[0].giant).toBeGreaterThan(curve[10].giant - 1e-9);
  });
});
