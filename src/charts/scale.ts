/**
 * Scales and tick generation.
 *
 * Axis quality is most of what separates a chart that reads like a terminal
 * from one that reads like a spreadsheet. Ticks should land on numbers a human
 * would choose — 4.20, not 4.1873 — and there should be as few of them as the
 * reader needs, not as many as fit.
 */

export interface LinearScale {
  (value: number): number
  invert: (pixel: number) => number
  domain: [number, number]
  range: [number, number]
}

export function linear(domain: [number, number], range: [number, number]): LinearScale {
  const [d0, d1] = domain
  const [r0, r1] = range
  const span = d1 - d0 || 1

  const scale = ((value: number) => r0 + ((value - d0) / span) * (r1 - r0)) as LinearScale
  scale.invert = (pixel: number) => d0 + ((pixel - r0) / (r1 - r0 || 1)) * span
  scale.domain = domain
  scale.range = range
  return scale
}

/**
 * A "nice" step at or above `rough`, drawn from the 1 / 2 / 2.5 / 5 / 10
 * family that people actually read.
 */
export function niceStep(rough: number): number {
  if (!Number.isFinite(rough) || rough <= 0) return 1
  const exponent = Math.floor(Math.log10(rough))
  const magnitude = 10 ** exponent
  const normalised = rough / magnitude
  const step =
    normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 2.5 ? 2.5 : normalised <= 5 ? 5 : 10
  return step * magnitude
}

/**
 * Tick values covering `domain` with approximately `count` divisions.
 * Returns values inside the domain only — no ticks floating off the axis.
 */
export function ticks(domain: [number, number], count: number): number[] {
  const [lo, hi] = domain
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo || count < 1) return []

  const step = niceStep((hi - lo) / count)
  const start = Math.ceil(lo / step) * step
  const out: number[] = []
  // Accumulate by index rather than by repeated addition to avoid drift.
  for (let i = 0; start + i * step <= hi + step * 1e-9; i++) {
    const value = start + i * step
    if (value >= lo - step * 1e-9) out.push(round(value, decimalsFor(step)))
  }
  return out
}

function decimalsFor(step: number): number {
  if (step >= 1) return 0
  return Math.min(6, Math.ceil(-Math.log10(step)))
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/**
 * Pad a domain by a fraction of its span so the series never touches the
 * frame. `minPadding` guarantees breathing room for a flat series.
 */
export function padDomain(
  domain: [number, number],
  fraction = 0.06,
  minPadding = 0.0001,
): [number, number] {
  const [lo, hi] = domain
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1]
  const span = hi - lo
  const pad = Math.max(span * fraction, Math.abs(hi) * minPadding, minPadding)
  return [lo - pad, hi + pad]
}

/**
 * Include a reference value (typically the previous close) inside a domain,
 * so the baseline is always visible on a 1D chart.
 */
export function includeValue(domain: [number, number], value: number): [number, number] {
  if (!Number.isFinite(value)) return domain
  return [Math.min(domain[0], value), Math.max(domain[1], value)]
}

// -----------------------------------------------------------------------------
// Time axis
// -----------------------------------------------------------------------------

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export interface TimeTick {
  t: number
  label: string
  /** Major ticks get a brighter label — a month boundary inside a daily series. */
  major: boolean
}

const hhmm = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
const dayMonth = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const monthOnly = new Intl.DateTimeFormat('en-US', { month: 'short' })
const monthYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit' })
const yearOnly = new Intl.DateTimeFormat('en-US', { year: 'numeric' })

/**
 * Time ticks chosen from the span, not from a fixed count: an intraday chart
 * gets hourly marks, a five-year chart gets years. Label format follows.
 */
export function timeTicks(times: readonly number[], targetCount: number): TimeTick[] {
  if (times.length === 0) return []
  const first = times[0] as number
  const last = times[times.length - 1] as number
  const span = last - first
  if (span <= 0) return [{ t: first, label: hhmm.format(new Date(first)), major: true }]

  const out: TimeTick[] = []
  const seen = new Set<string>()

  if (span <= 2 * DAY) {
    // Intraday: mark whole hours.
    const stepHours = span <= 8 * HOUR ? 1 : 4
    const cursor = new Date(first)
    cursor.setMinutes(0, 0, 0)
    for (let t = cursor.getTime(); t <= last; t += stepHours * HOUR) {
      if (t < first) continue
      out.push({ t, label: hhmm.format(new Date(t)), major: new Date(t).getHours() === 12 })
    }
    return thin(out, targetCount)
  }

  if (span <= 70 * DAY) {
    // Weeks to a couple of months: day-and-month labels.
    const stepDays = span <= 10 * DAY ? 1 : span <= 35 * DAY ? 7 : 14
    for (let i = 0; i < times.length; i++) {
      const t = times[i] as number
      const date = new Date(t)
      const key = `${date.getUTCFullYear()}-${date.getUTCMonth()}-${Math.floor(date.getUTCDate() / stepDays)}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ t, label: dayMonth.format(date), major: date.getUTCDate() <= stepDays })
    }
    return thin(out, targetCount)
  }

  if (span <= 400 * DAY) {
    // Up to a year: month boundaries.
    for (const t of times) {
      const date = new Date(t)
      const key = `${date.getUTCFullYear()}-${date.getUTCMonth()}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ t, label: monthOnly.format(date), major: date.getUTCMonth() === 0 })
    }
    return thin(out, targetCount)
  }

  // Multi-year: quarters or years depending on span.
  const useYears = span > 3 * 365 * DAY
  for (const t of times) {
    const date = new Date(t)
    const key = useYears
      ? String(date.getUTCFullYear())
      : `${date.getUTCFullYear()}-${Math.floor(date.getUTCMonth() / 3)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      t,
      label: useYears ? yearOnly.format(date) : monthYear.format(date),
      major: date.getUTCMonth() === 0,
    })
  }
  return thin(out, targetCount)
}

/** Keep at most `target` ticks, preferring major ones and even spacing. */
function thin(ticksIn: TimeTick[], target: number): TimeTick[] {
  if (ticksIn.length <= target) return ticksIn
  const stride = Math.ceil(ticksIn.length / target)
  return ticksIn.filter((_, i) => i % stride === 0)
}
