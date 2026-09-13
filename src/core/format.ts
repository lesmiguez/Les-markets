/**
 * Number and date formatting.
 *
 * Every figure in the terminal passes through here, which is what keeps
 * "1.24T", "+1.83%" and "18.4x" looking identical on every screen. These are
 * pure functions and are unit-tested — formatting bugs in financial software
 * read as data bugs.
 */

export type Direction = 'up' | 'down' | 'flat'

const NBSP = ' '
const MINUS = '−' // true minus sign; the hyphen is too short next to tabular digits

/** Values whose magnitude is below this are treated as unchanged. */
const FLAT_EPSILON = 1e-9

export function direction(value: number | null | undefined): Direction {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'flat'
  if (value > FLAT_EPSILON) return 'up'
  if (value < -FLAT_EPSILON) return 'down'
  return 'flat'
}

export function directionClass(value: number | null | undefined): string {
  return direction(value)
}

function isBad(v: number | null | undefined): v is null | undefined {
  return v === null || v === undefined || !Number.isFinite(v)
}

/** The single placeholder used anywhere a value is genuinely absent. */
export const EMPTY = '—'

interface NumOptions {
  decimals?: number
  /** Force a leading + on positive values. */
  signed?: boolean
  /** Rendered when the value is missing. */
  fallback?: string
}

function group(value: number, decimals: number): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

function withSign(formatted: string, value: number, signed: boolean): string {
  if (value < 0) return MINUS + formatted
  if (signed && value > 0) return '+' + formatted
  return formatted
}

/**
 * Price-style number. Decimal precision adapts to magnitude the way a trading
 * screen does: sub-dollar instruments need more places than an index level.
 */
export function fmtPrice(value: number | null | undefined, opts: NumOptions = {}): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  return withSign(
    group(Math.abs(value), opts.decimals ?? priceDecimals(value)),
    value,
    opts.signed ?? false,
  )
}

/**
 * The precision `fmtPrice` would choose for a level.
 *
 * Exported because a change belongs at the precision of the level it moved:
 * "65.28 −0.9100" reads as two different instruments.
 */
export function priceDecimals(value: number | null | undefined): number {
  if (isBad(value)) return 2
  const abs = Math.abs(value)
  return abs === 0 ? 2 : abs < 1 ? 4 : abs < 10 ? 3 : abs < 100_000 ? 2 : 0
}

/** Absolute change. Always signed — a change without a sign is meaningless. */
export function fmtChange(value: number | null | undefined, opts: NumOptions = {}): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  const abs = Math.abs(value)
  const decimals = opts.decimals ?? (abs === 0 ? 2 : abs < 1 ? 3 : 2)
  return withSign(group(abs, decimals), value, true)
}

/**
 * Percentage. Input is a percentage value (1.83 → "+1.83%"), not a fraction —
 * that matches how the providers deliver change figures and avoids a class of
 * hundred-fold errors.
 */
export function fmtPct(value: number | null | undefined, opts: NumOptions = {}): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  const decimals = opts.decimals ?? 2
  return withSign(group(Math.abs(value), decimals), value, opts.signed ?? true) + '%'
}

/** Percentage from a fraction (0.0183 → "+1.83%"). */
export function fmtPctFromFraction(
  value: number | null | undefined,
  opts: NumOptions = {},
): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  return fmtPct(value * 100, opts)
}

/** Basis points. 0.25 (pct points) → "+25 bps". */
export function fmtBps(value: number | null | undefined, opts: NumOptions = {}): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  const bps = value * 100
  return withSign(group(Math.abs(bps), opts.decimals ?? 0), bps, true) + NBSP + 'bps'
}

const COMPACT_TIERS = [
  { limit: 1e12, suffix: 'T' },
  { limit: 1e9, suffix: 'B' },
  { limit: 1e6, suffix: 'M' },
  { limit: 1e3, suffix: 'K' },
] as const

/**
 * Compact magnitude for market caps, revenue, volume: 1.24T, 486.2B, 12.4M.
 * Three significant figures is the sweet spot — enough to compare, not so
 * much that a column becomes noise.
 */
export function fmtCompact(value: number | null | undefined, opts: NumOptions = {}): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  const abs = Math.abs(value)
  if (abs < 1000) {
    return withSign(
      group(abs, opts.decimals ?? (abs < 10 ? 2 : abs < 100 ? 1 : 0)),
      value,
      opts.signed ?? false,
    )
  }
  for (const tier of COMPACT_TIERS) {
    if (abs >= tier.limit) {
      const scaled = abs / tier.limit
      const decimals = opts.decimals ?? (scaled < 10 ? 2 : scaled < 100 ? 1 : 0)
      return withSign(group(scaled, decimals), value, opts.signed ?? false) + tier.suffix
    }
  }
  return withSign(group(abs, 0), value, opts.signed ?? false)
}

/** Currency-prefixed compact magnitude. */
export function fmtMoneyCompact(
  value: number | null | undefined,
  opts: NumOptions & { currency?: string } = {},
): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  const symbol = opts.currency ?? '$'
  // Format the magnitude: the sign belongs outside the currency symbol, so the
  // body must not carry one of its own.
  const body = fmtCompact(Math.abs(value), { ...opts, signed: false })
  const sign = value < 0 ? MINUS : opts.signed && value > 0 ? '+' : ''
  return sign + symbol + body
}

/** Full currency with grouping: $1,284.32 */
export function fmtMoney(
  value: number | null | undefined,
  opts: NumOptions & { currency?: string } = {},
): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  const symbol = opts.currency ?? '$'
  const decimals = opts.decimals ?? 2
  const sign = value < 0 ? MINUS : opts.signed && value > 0 ? '+' : ''
  return sign + symbol + group(Math.abs(value), decimals)
}

/** Valuation multiple: 18.4x. Negative multiples render as "nm" (not meaningful). */
export function fmtMultiple(value: number | null | undefined, opts: NumOptions = {}): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  if (value < 0) return 'nm'
  return group(value, opts.decimals ?? 1) + 'x'
}

/** A ratio rendered to two decimals: 1.24 */
export function fmtRatio(value: number | null | undefined, opts: NumOptions = {}): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  return withSign(group(Math.abs(value), opts.decimals ?? 2), value, opts.signed ?? false)
}

/** Yield / rate, always two decimals: 4.18% */
export function fmtYield(value: number | null | undefined, opts: NumOptions = {}): string {
  if (isBad(value)) return opts.fallback ?? EMPTY
  return group(value, opts.decimals ?? 2) + '%'
}

/** Share counts and volume: 12.4M */
export function fmtVolume(value: number | null | undefined): string {
  if (isBad(value)) return EMPTY
  return fmtCompact(value, { decimals: value >= 1e9 ? 2 : 1 })
}

// -----------------------------------------------------------------------------
// Dates and times
// -----------------------------------------------------------------------------

const timeFmt = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const timeSecFmt = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const dateFmt = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
})

const dateYearFmt = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const monthYearFmt = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' })

function toDate(value: Date | string | number): Date {
  return value instanceof Date ? value : new Date(value)
}

export function fmtTime(value: Date | string | number, withSeconds = false): string {
  const d = toDate(value)
  if (Number.isNaN(d.getTime())) return EMPTY
  return (withSeconds ? timeSecFmt : timeFmt).format(d)
}

export function fmtDate(value: Date | string | number, withYear = false): string {
  const d = toDate(value)
  if (Number.isNaN(d.getTime())) return EMPTY
  return (withYear ? dateYearFmt : dateFmt).format(d)
}

export function fmtMonthYear(value: Date | string | number): string {
  const d = toDate(value)
  if (Number.isNaN(d.getTime())) return EMPTY
  return monthYearFmt.format(d)
}

/** ISO date (YYYY-MM-DD) in UTC — the form used as a series key. */
export function isoDate(value: Date | string | number): string {
  const d = toDate(value)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

/**
 * Relative age, tuned for market data: "12s", "4m", "2h", "3d".
 * Terse on purpose — this appears in provenance chips next to prices.
 */
export function fmtAge(from: Date | string | number, now: number = Date.now()): string {
  const d = toDate(from)
  if (Number.isNaN(d.getTime())) return EMPTY
  const seconds = Math.max(0, Math.round((now - d.getTime()) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d`
  const months = Math.round(days / 30)
  if (months < 12) return `${months}mo`
  return `${Math.round(months / 12)}y`
}

/** Longer relative phrasing for headlines: "4 minutes ago". */
export function fmtAgo(from: Date | string | number, now: number = Date.now()): string {
  const d = toDate(from)
  if (Number.isNaN(d.getTime())) return EMPTY
  const minutes = Math.round((now - d.getTime()) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes === 1) return '1 minute ago'
  if (minutes < 60) return `${minutes} minutes ago`
  const hours = Math.round(minutes / 60)
  if (hours === 1) return '1 hour ago'
  if (hours < 24) return `${hours} hours ago`
  const days = Math.round(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  return fmtDate(d, true)
}

/** Range position as a 0..1 fraction, clamped. Used by 52-week range bars. */
export function rangePosition(value: number, low: number, high: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(low) || !Number.isFinite(high)) return 0
  if (high <= low) return 0
  return Math.min(1, Math.max(0, (value - low) / (high - low)))
}

/** Title-case a sector or industry string coming from a provider. */
export function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(' ')
    .map((word) =>
      word.length <= 2 && word !== 'it'
        ? word.toUpperCase()
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(' ')
}
