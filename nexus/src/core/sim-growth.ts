/**
 * Compound growth and Monte Carlo of an investment account.
 * Monthly steps. Returns are lognormal: the arithmetic mean annual return is `mu`
 * and the annualised volatility of log returns is `sigma`. This is a model of
 * uncertainty, not a forecast: real markets have fat tails and regimes it ignores.
 */
export interface GrowthInput {
  start: number;
  /** Contribution per month (negative = withdrawal). */
  monthly: number;
  years: number;
  /** Expected annual return, e.g. 0.07. */
  mu: number;
  /** Annual volatility, e.g. 0.15. */
  sigma: number;
  /** Annual inflation used to report "today's money", e.g. 0.025. */
  inflation: number;
  paths: number;
  seed: number;
  goal?: number;
}
export interface GrowthResult {
  months: number;
  /** Percentile bands p5, p25, p50, p75, p95 — one value per month (index 0 = start). */
  bands: Float64Array[];
  /** No-volatility path at the mean return. */
  deterministic: Float64Array;
  contributed: Float64Array;
  /** Sorted final values. */
  finals: Float64Array;
  /** Share of paths that hit zero before the end. */
  ruin: number;
  /** Share of paths ending at or above the goal (if given). */
  goalHit: number | null;
  /** A handful of individual paths for drawing. */
  samples: Float64Array[];
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gaussian(rnd: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0, v = 0, r = 0;
    do { u = rnd() * 2 - 1; v = rnd() * 2 - 1; r = u * u + v * v; } while (r >= 1 || r === 0);
    const f = Math.sqrt((-2 * Math.log(r)) / r);
    spare = v * f;
    return u * f;
  };
}

/** Future value with a fixed annual return compounded monthly at the equivalent monthly rate; contributions at month end. */
export function futureValue(start: number, monthly: number, years: number, annual: number): number {
  const n = Math.round(years * 12), r = (1 + annual) ** (1 / 12) - 1;
  if (Math.abs(r) < 1e-12) return start + monthly * n;
  return start * (1 + r) ** n + (monthly * ((1 + r) ** n - 1)) / r;
}
/** Years for money to double at a given annual return. */
export const doublingTime = (annual: number) => Math.log(2) / Math.log(1 + annual);

export function simulate(inp: GrowthInput): GrowthResult {
  const n = Math.max(1, Math.round(inp.years * 12)), P = Math.max(1, Math.round(inp.paths));
  const z = gaussian(mulberry32(inp.seed));
  const drift = (Math.log(1 + inp.mu) - (inp.sigma * inp.sigma) / 2) / 12, vol = inp.sigma / Math.sqrt(12);
  const cols: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(P));
  const samples: Float64Array[] = [];
  let ruin = 0;
  for (let p = 0; p < P; p++) {
    let v = inp.start, dead = false;
    const keep = p < 24 ? new Float64Array(n + 1) : null;
    cols[0][p] = v;
    if (keep) keep[0] = v;
    for (let m = 1; m <= n; m++) {
      if (!dead) {
        v = v * Math.exp(drift + vol * z()) + inp.monthly;
        if (v <= 0) { v = 0; dead = true; ruin++; }
      }
      cols[m][p] = v;
      if (keep) keep[m] = v;
    }
    if (keep) samples.push(keep);
  }
  const qs = [0.05, 0.25, 0.5, 0.75, 0.95];
  const bands = qs.map(() => new Float64Array(n + 1));
  for (let m = 0; m <= n; m++) {
    const c = cols[m].slice().sort();
    qs.forEach((q, i) => (bands[i][m] = c[Math.min(P - 1, Math.floor(q * (P - 1) + 0.5))]));
  }
  const deterministic = new Float64Array(n + 1), contributed = new Float64Array(n + 1);
  const r = (1 + inp.mu) ** (1 / 12) - 1;
  deterministic[0] = contributed[0] = inp.start;
  for (let m = 1; m <= n; m++) {
    deterministic[m] = Math.max(0, deterministic[m - 1] * (1 + r) + inp.monthly);
    contributed[m] = Math.max(0, contributed[m - 1] + inp.monthly);
  }
  const finals = cols[n].slice().sort();
  const goalHit = inp.goal ? finals.filter((v) => v >= inp.goal!).length / P : null;
  return { months: n, bands, deterministic, contributed, finals, ruin: ruin / P, goalHit, samples };
}

/** Value in today's money. */
export const deflate = (v: number, years: number, inflation: number) => v / (1 + inflation) ** years;

/**
 * Sequence-of-returns risk: the same yearly returns in two orders, with a yearly withdrawal.
 * With no withdrawals the order does not matter; with them, early losses hurt far more.
 */
export function sequenceDemo(returns: number[], start: number, withdrawal: number): { forward: number[]; reverse: number[] } {
  const run = (rs: number[]) => {
    const out = [start];
    let v = start;
    for (const r of rs) { v = Math.max(0, (v - withdrawal) * (1 + r)); out.push(v); }
    return out;
  };
  return { forward: run(returns), reverse: run([...returns].reverse()) };
}
