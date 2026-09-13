/**
 * Series statistics.
 *
 * Used by charts (scaling, baselines), by the comparison workspace
 * (normalisation), and by the narrative engine (percentile ranks and
 * dispersion). All pure, all tested.
 */

const finite = (xs: readonly number[]): number[] => xs.filter((x) => Number.isFinite(x))

export function min(values: readonly number[]): number | null {
  const xs = finite(values)
  return xs.length ? Math.min(...xs) : null
}

export function max(values: readonly number[]): number | null {
  const xs = finite(values)
  return xs.length ? Math.max(...xs) : null
}

export function extent(values: readonly number[]): [number, number] | null {
  const xs = finite(values)
  if (!xs.length) return null
  let lo = xs[0] as number
  let hi = lo
  for (const x of xs) {
    if (x < lo) lo = x
    if (x > hi) hi = x
  }
  return [lo, hi]
}

export function mean(values: readonly number[]): number | null {
  const xs = finite(values)
  if (!xs.length) return null
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

export function median(values: readonly number[]): number | null {
  const xs = finite(values).sort((a, b) => a - b)
  if (!xs.length) return null
  const mid = Math.floor(xs.length / 2)
  if (xs.length % 2 === 1) return xs[mid] as number
  return ((xs[mid - 1] as number) + (xs[mid] as number)) / 2
}

/** Sample standard deviation (n−1). */
export function stdev(values: readonly number[]): number | null {
  const xs = finite(values)
  if (xs.length < 2) return null
  const m = mean(xs) as number
  const variance = xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1)
  return Math.sqrt(variance)
}

/**
 * Percentile rank of `value` within `values`, 0..100.
 * Answers "how unusual is this?" — the backbone of the anomaly flags.
 */
export function percentileRank(values: readonly number[], value: number): number | null {
  const xs = finite(values)
  if (!xs.length || !Number.isFinite(value)) return null
  const below = xs.filter((x) => x < value).length
  const equal = xs.filter((x) => x === value).length
  return ((below + 0.5 * equal) / xs.length) * 100
}

/** Z-score of `value` against the distribution of `values`. */
export function zScore(values: readonly number[], value: number): number | null {
  const m = mean(values)
  const sd = stdev(values)
  if (m === null || sd === null || sd === 0 || !Number.isFinite(value)) return null
  return (value - m) / sd
}

/** Pearson correlation. Null when either series is constant or lengths differ. */
export function correlation(a: readonly number[], b: readonly number[]): number | null {
  const n = Math.min(a.length, b.length)
  if (n < 3) return null
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < n; i++) {
    const x = a[i]
    const y = b[i]
    if (Number.isFinite(x) && Number.isFinite(y)) {
      xs.push(x as number)
      ys.push(y as number)
    }
  }
  if (xs.length < 3) return null
  const mx = mean(xs) as number
  const my = mean(ys) as number
  let num = 0
  let dx = 0
  let dy = 0
  for (let i = 0; i < xs.length; i++) {
    const a1 = (xs[i] as number) - mx
    const b1 = (ys[i] as number) - my
    num += a1 * b1
    dx += a1 * a1
    dy += b1 * b1
  }
  const den = Math.sqrt(dx * dy)
  return den === 0 ? null : num / den
}

/** Simple moving average; leading positions are null until the window fills. */
export function rollingMean(values: readonly number[], window: number): Array<number | null> {
  if (window <= 0) return values.map(() => null)
  const out: Array<number | null> = []
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i] as number
    if (i >= window) sum -= values[i - window] as number
    out.push(i >= window - 1 ? sum / window : null)
  }
  return out
}

/** Period-over-period percentage changes. */
export function pctChanges(values: readonly number[]): number[] {
  const out: number[] = []
  for (let i = 1; i < values.length; i++) {
    const prev = values[i - 1] as number
    const curr = values[i] as number
    out.push(prev === 0 ? 0 : ((curr - prev) / prev) * 100)
  }
  return out
}

/** Rebase a series so its first observation equals `base` (default 100). */
export function normalise(values: readonly number[], base = 100): number[] {
  const first = values.find((v) => Number.isFinite(v) && v !== 0)
  if (first === undefined) return values.map(() => base)
  return values.map((v) => (Number.isFinite(v) ? (v / first) * base : base))
}

/** Maximum peak-to-trough drawdown, in percent (returned as a negative number). */
export function maxDrawdown(values: readonly number[]): number | null {
  const xs = finite(values)
  if (xs.length < 2) return null
  let peak = xs[0] as number
  let worst = 0
  for (const x of xs) {
    if (x > peak) peak = x
    if (peak > 0) {
      const dd = ((x - peak) / peak) * 100
      if (dd < worst) worst = dd
    }
  }
  return worst
}

/** Annualised volatility from a series of periodic returns, in percent. */
export function annualisedVol(returnsPct: readonly number[], periodsPerYear = 252): number | null {
  const sd = stdev(returnsPct)
  return sd === null ? null : sd * Math.sqrt(periodsPerYear)
}

/** Total return between first and last observation, in percent. */
export function totalReturn(values: readonly number[]): number | null {
  const xs = finite(values)
  if (xs.length < 2) return null
  const first = xs[0] as number
  const last = xs[xs.length - 1] as number
  if (first === 0) return null
  return ((last - first) / first) * 100
}

/** Linear-fit slope per observation. Used to characterise short trends. */
export function trendSlope(values: readonly number[]): number | null {
  const xs = finite(values)
  const n = xs.length
  if (n < 3) return null
  const meanX = (n - 1) / 2
  const meanY = mean(xs) as number
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * ((xs[i] as number) - meanY)
    den += (i - meanX) ** 2
  }
  return den === 0 ? null : num / den
}

/**
 * Down-sample to at most `target` points while preserving visual shape by
 * keeping the extremes of each bucket. Charts stay readable and fast when a
 * five-year daily series meets a 400-pixel panel.
 */
export function downsample(values: readonly number[], target: number): number[] {
  if (target <= 0 || values.length <= target) return [...values]
  const bucketSize = values.length / target
  const out: number[] = []
  for (let i = 0; i < target; i++) {
    const start = Math.floor(i * bucketSize)
    const end = Math.min(values.length, Math.floor((i + 1) * bucketSize))
    let lo = Infinity
    let hi = -Infinity
    let loIdx = start
    let hiIdx = start
    for (let j = start; j < end; j++) {
      const v = values[j] as number
      if (v < lo) {
        lo = v
        loIdx = j
      }
      if (v > hi) {
        hi = v
        hiIdx = j
      }
    }
    if (!Number.isFinite(lo)) continue
    // Emit in chronological order so the line does not zig-zag.
    if (loIdx <= hiIdx) out.push(lo, hi)
    else out.push(hi, lo)
  }
  return out
}

/** Clamp a value into a range. */
export function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value))
}

/** Linear interpolation. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}
