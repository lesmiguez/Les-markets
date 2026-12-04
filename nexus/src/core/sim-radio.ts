/**
 * Point-to-point radio link models. Distances in km, heights in m, frequency in MHz, losses in dB.
 * Models: free-space (Friis), flat-earth two-ray (reflection coefficient −1), knife-edge
 * diffraction (ITU-R P.526 J(ν) approximation) combined by the Deygout method (up to three edges).
 */
const C = 299.792458; // m·MHz

export const wavelength = (fMHz: number) => C / fMHz; // m
/** Free-space path loss, dB. */
export const fspl = (dKm: number, fMHz: number) => 32.44778 + 20 * Math.log10(Math.max(dKm, 1e-6)) + 20 * Math.log10(fMHz);
/** Radius of the n-th Fresnel zone at a point d1/d2 km from the ends, in m. */
export const fresnelRadius = (d1Km: number, d2Km: number, fMHz: number, n = 1) => Math.sqrt((n * wavelength(fMHz) * d1Km * 1000 * d2Km * 1000) / ((d1Km + d2Km) * 1000));
/** Height of the Earth's bulge above the chord, m (k = effective earth radius factor, 4/3 standard). */
export const earthBulge = (d1Km: number, d2Km: number, k = 4 / 3) => (d1Km * d2Km * 1000) / (2 * k * 6371);
/** Radio horizon for an antenna height, km. */
export const radioHorizon = (hM: number, k = 4 / 3) => Math.sqrt(2 * k * 6371 * (hM / 1000));

/** Fresnel–Kirchhoff parameter for an edge h metres above the line of sight. */
export const fresnelV = (hM: number, d1Km: number, d2Km: number, fMHz: number) => hM * Math.sqrt((2 * (d1Km + d2Km) * 1000) / (wavelength(fMHz) * d1Km * 1000 * d2Km * 1000));
/** Knife-edge diffraction loss J(ν), dB (ITU-R P.526-15 eq. 31; 0 below ν = −0.78). */
export const knifeEdgeLoss = (v: number) => (v <= -0.78 ? 0 : 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1));

/**
 * Two-ray flat-earth gain relative to free space, dB (perfect reflection, phase reversal).
 * Peaks at +6 dB where the rays add, deep nulls where they cancel.
 */
export function twoRayGain(dKm: number, htM: number, hrM: number, fMHz: number): number {
  const d = dKm * 1000;
  const delta = Math.sqrt(d * d + (htM + hrM) ** 2) - Math.sqrt(d * d + (htM - hrM) ** 2);
  const mag = 2 * Math.abs(Math.sin((Math.PI * delta) / wavelength(fMHz)));
  return 20 * Math.log10(Math.max(mag, 1e-6));
}
/** Distance beyond which the two-ray model falls off at 40 dB/decade, km. */
export const twoRayBreakpoint = (htM: number, hrM: number, fMHz: number) => (4 * htM * hrM) / wavelength(fMHz) / 1000;

export interface Profile {
  /** Total path length, km. */
  dKm: number;
  /** Terrain height above datum at evenly spaced points from TX to RX, m. */
  terrain: number[];
  /** Antenna heights above local ground, m. */
  htM: number;
  hrM: number;
  k?: number;
}
export interface Edge {
  index: number;
  dKm: number;
  /** Height of the obstacle above the direct ray, m (negative = clearance). */
  hM: number;
  v: number;
  loss: number;
}
export interface PathResult {
  edges: Edge[];
  diffraction: number;
  /** Worst clearance as a fraction of the first Fresnel radius (≥ 0.6 is "clear"). */
  clearance: number;
  lineOfSight: boolean;
  /** Effective terrain (with earth bulge) and the ray height at each sample, m. */
  ground: number[];
  ray: number[];
}

function principal(ground: number[], dx: number, a: number, b: number, ha: number, hb: number, fMHz: number): Edge | null {
  let best: Edge | null = null;
  for (let i = a + 1; i < b; i++) {
    const d1 = (i - a) * dx, d2 = (b - i) * dx;
    const line = ha + ((hb - ha) * (i - a)) / (b - a);
    const h = ground[i] - line;
    const v = fresnelV(h, d1, d2, fMHz);
    if (!best || v > best.v) best = { index: i, dKm: i * dx, hM: h, v, loss: knifeEdgeLoss(v) };
  }
  return best;
}

export function analysePath(p: Profile, fMHz: number): PathResult {
  const n = p.terrain.length, dx = p.dKm / (n - 1), k = p.k ?? 4 / 3;
  const ground = p.terrain.map((h, i) => h + earthBulge(i * dx, p.dKm - i * dx, k));
  const hA = ground[0] + p.htM, hB = ground[n - 1] + p.hrM;
  const ray = ground.map((_, i) => hA + ((hB - hA) * i) / (n - 1));
  let clearance = Infinity;
  for (let i = 1; i < n - 1; i++) {
    const f1 = fresnelRadius(i * dx, p.dKm - i * dx, fMHz);
    clearance = Math.min(clearance, (ray[i] - ground[i]) / f1);
  }
  const edges: Edge[] = [];
  const main = principal(ground, dx, 0, n - 1, hA, hB, fMHz);
  let diffraction = 0;
  if (main && main.v > -0.78) {
    edges.push(main);
    diffraction += main.loss;
    // Deygout: secondary edges on each side, measured against the ray to the principal edge's tip.
    const tip = ground[main.index];
    // Sub-edges must be distinct obstacles: samples next to the principal edge are the same hill.
    const gap = Math.max(2, Math.round(n * 0.12));
    const far = (e: Edge | null) => (e && Math.abs(e.index - main.index) >= gap ? e : null);
    for (const sub of [far(principal(ground, dx, 0, main.index, hA, tip, fMHz)), far(principal(ground, dx, main.index, n - 1, tip, hB, fMHz))]) {
      if (sub && sub.v > -0.78) { edges.push(sub); diffraction += sub.loss; }
    }
  }
  return { edges, diffraction, clearance, lineOfSight: clearance > 0, ground, ray };
}

export interface Budget {
  txDbm: number;
  eirp: number;
  fspl: number;
  diffraction: number;
  other: number;
  rxDbm: number;
  margin: number;
}
export const wattsToDbm = (w: number) => 10 * Math.log10(w * 1000);
export const dbmToWatts = (dbm: number) => 10 ** (dbm / 10) / 1000;
export function linkBudget(o: { txW: number; txGain: number; rxGain: number; lossesDb: number; sensDbm: number; dKm: number; fMHz: number; diffraction: number; extra?: number }): Budget {
  const txDbm = wattsToDbm(o.txW);
  const L = fspl(o.dKm, o.fMHz);
  const rxDbm = txDbm + o.txGain + o.rxGain - o.lossesDb - L - o.diffraction - (o.extra ?? 0);
  return { txDbm, eirp: txDbm + o.txGain, fspl: L, diffraction: o.diffraction, other: o.lossesDb + (o.extra ?? 0), rxDbm, margin: rxDbm - o.sensDbm };
}
