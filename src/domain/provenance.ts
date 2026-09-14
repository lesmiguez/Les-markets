/**
 * Data provenance.
 *
 * The single most dangerous failure mode in financial software is a number
 * that looks authoritative and is not. A delayed quote rendered identically
 * to a live one, a vendor estimate rendered identically to a reported figure,
 * a demo value rendered identically to either — each of those is a decision
 * made on a false premise.
 *
 * So every value that reaches a screen carries where it came from, when it
 * was retrieved, what instant it describes, and what kind of thing it is.
 * This is a property of the data model, not a UI afterthought: you cannot
 * construct a `DataPoint` without saying where it came from.
 */

/**
 * US equity trading sessions.
 *
 * Declared here rather than imported from the domain types to keep provenance
 * free of dependencies on the rest of the model; the two are kept identical by
 * a test.
 */
export type MarketSession = 'pre' | 'open' | 'post' | 'closed' | 'holiday'

export type DataQuality =
  /** Real-time from an authorised feed. */
  | 'live'
  /** Real but delayed (typically 15 minutes for US equities). */
  | 'delayed'
  /** End-of-day settled value. */
  | 'eod'
  /** Vendor or consensus estimate — not a reported figure. */
  | 'estimated'
  /** Derived in our own code from other data points. */
  | 'calculated'
  /** Synthetic data from the demo engine. Never to be presented as real. */
  | 'demo'

export interface Provenance {
  /** Who supplied it: 'FRED', 'U.S. Treasury', 'SEC EDGAR', 'LES Demo Engine'. */
  provider: string
  /** What identifies it at the source: a series id, a filing accession, a symbol. */
  source: string
  /** Deep link to the authoritative record, where one exists. */
  sourceUrl?: string
  /** When we fetched it (ISO 8601). */
  retrievedAt: string
  /** The instant the value describes (ISO 8601) — a market close, a release date. */
  asOf: string
  quality: DataQuality
  /**
   * The venue or feed the observation came from, where one feed among several
   * could have answered.
   *
   * Exists because `LIVE` is true of an IEX print and of a consolidated SIP
   * print, and they are not the same claim: IEX is one exchange carrying
   * roughly 2% of US volume, while SIP is every exchange. Rendered as the
   * second half of `LIVE · IEX`, so a reader is never left to assume which.
   */
  feed?: string
  /** What that feed actually covers, for the provenance popover. */
  coverage?: 'consolidated' | 'single-venue'
  /** Declared feed delay, if any. */
  delayMinutes?: number
  /**
   * The market session the observation falls in.
   *
   * From the observation's own timestamp, never from when we retrieved it —
   * otherwise Friday's closing print reads as a Sunday move.
   */
  session?: MarketSession
  /** For calculated values: the formula, in plain terms. */
  formula?: string
  /** For calculated values: the provenance of every input. */
  derivedFrom?: Provenance[]
  /** Anything a reader needs in order to not misread the number. */
  note?: string
}

export interface DataPoint<T> {
  value: T
  provenance: Provenance
}

export function point<T>(value: T, provenance: Provenance): DataPoint<T> {
  return { value, provenance }
}

/**
 * Build the provenance for a figure this application computed itself.
 * Deterministic maths is always attributed to us, never to a vendor, and it
 * carries its inputs so a reader can audit the chain.
 */
export function calculated<T>(
  value: T,
  formula: string,
  inputs: Array<DataPoint<unknown> | Provenance>,
  note?: string,
): DataPoint<T> {
  const derivedFrom = inputs.map((i) =>
    'provenance' in (i as DataPoint<unknown>)
      ? (i as DataPoint<unknown>).provenance
      : (i as Provenance),
  )
  const asOf = derivedFrom.reduce<string>(
    (oldest, p) => (p.asOf < oldest ? p.asOf : oldest),
    new Date().toISOString(),
  )
  return {
    value,
    provenance: {
      provider: 'LES Markets',
      source: formula,
      retrievedAt: new Date().toISOString(),
      asOf,
      quality: 'calculated',
      formula,
      derivedFrom,
      ...(note ? { note } : {}),
    },
  }
}

/** Any part of the derivation touched demo data ⇒ the result is demo data. */
export function isDemo(provenance: Provenance): boolean {
  if (provenance.quality === 'demo') return true
  return provenance.derivedFrom?.some(isDemo) ?? false
}

export type Freshness = 'fresh' | 'aging' | 'stale' | 'unknown'

/**
 * How much to trust the age of a value. Budgets differ by kind: a live quote
 * is stale in a minute, a monthly CPI print is fresh for weeks.
 */
export function freshness(provenance: Provenance, now: number = Date.now()): Freshness {
  const retrieved = Date.parse(provenance.retrievedAt)
  if (!Number.isFinite(retrieved)) return 'unknown'
  const ageMs = now - retrieved

  const budget = FRESHNESS_BUDGET_MS[provenance.quality]
  if (ageMs < budget.fresh) return 'fresh'
  if (ageMs < budget.stale) return 'aging'
  return 'stale'
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const FRESHNESS_BUDGET_MS: Record<DataQuality, { fresh: number; stale: number }> = {
  live: { fresh: 30_000, stale: 2 * MINUTE },
  delayed: { fresh: 5 * MINUTE, stale: 30 * MINUTE },
  eod: { fresh: 12 * HOUR, stale: 4 * DAY },
  estimated: { fresh: 7 * DAY, stale: 45 * DAY },
  calculated: { fresh: 5 * MINUTE, stale: HOUR },
  demo: { fresh: 5 * MINUTE, stale: HOUR },
}

/** Short human label for a quality tag — what the provenance chip shows. */
/**
 * The label shown on a provenance chip.
 *
 * The quality alone is not always a complete claim. `LIVE` is true of a print
 * from a single exchange and of one from the consolidated tape, and a reader
 * who assumes the second when they have the first is being misled by us rather
 * than by the data. Where a feed is known it is appended — `LIVE · IEX`,
 * `DELAYED · SIP` — so the chip states coverage as well as freshness.
 */
export function provenanceLabel(provenance: Provenance): string {
  const quality = QUALITY_LABEL[provenance.quality]
  return provenance.feed ? `${quality} · ${provenance.feed}` : quality
}

export const QUALITY_LABEL: Record<DataQuality, string> = {
  live: 'LIVE',
  delayed: 'DELAYED',
  eod: 'EOD',
  estimated: 'EST',
  calculated: 'CALC',
  demo: 'DEMO',
}

export const QUALITY_DESCRIPTION: Record<DataQuality, string> = {
  live: 'Real-time from an authorised market feed.',
  delayed: 'Real market data, delayed by the exchange or vendor.',
  eod: 'End-of-day settled value.',
  estimated: 'An estimate or consensus figure, not a reported result.',
  calculated: 'Computed by LES Markets from the inputs listed below.',
  demo: 'Synthetic demonstration data. Not real market data, and must not be traded on.',
}

/** Flatten a derivation tree into a de-duplicated list of upstream sources. */
export function sourceChain(provenance: Provenance): Provenance[] {
  const seen = new Set<string>()
  const out: Provenance[] = []
  const walk = (p: Provenance): void => {
    const key = `${p.provider}::${p.source}::${p.asOf}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push(p)
    }
    p.derivedFrom?.forEach(walk)
  }
  walk(provenance)
  return out
}

/** Provenance for a value the demo engine produced. */
export function demoProvenance(source: string, asOf: string, note?: string): Provenance {
  return {
    provider: 'LES Demo Engine',
    source,
    retrievedAt: new Date().toISOString(),
    asOf,
    quality: 'demo',
    note: note ?? 'Synthetic data generated deterministically for interface development.',
  }
}
