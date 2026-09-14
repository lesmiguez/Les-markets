/**
 * Freshness policy.
 *
 * How long a retrieved value may be served before it is fetched again, declared
 * once, per class of data, with the reason. A single cache TTL applied to
 * everything is wrong in both directions at once: fifteen seconds for a
 * quarterly GDP release hammers an upstream that publishes four times a year,
 * and an hour for an intraday quote shows a price that moved forty minutes ago.
 *
 * The governing question for each number below is not "how fresh would be
 * nice?" but **how often does the source actually publish?** Caching a Treasury
 * curve for five minutes does not make it fresher: the Treasury publishes it
 * once a business day, and every request in between returns the same file.
 * Matching the cache to the publication cadence is what makes "retrieved at
 * 09:14" an honest statement rather than an arbitrary one.
 *
 * A macro series is the clearest case, and is handled specially: the FRED
 * registry already declares each series' observation frequency, so the policy
 * is derived from it rather than guessed at.
 */

import type { MacroFrequency } from '../src/domain/types.ts'

const MINUTE = 60
const HOUR = 60 * MINUTE

export type DataClass =
  | 'quote'
  | 'quoteClosed'
  | 'nav'
  | 'referencePrice'
  | 'series'
  | 'marketStructure'
  | 'macroCurve'
  | 'macroSeries'
  | 'fundamentals'
  | 'filings'
  | 'news'
  | 'narrative'
  | 'reference'

export interface FreshnessPolicy {
  id: DataClass
  label: string
  /** Seconds a retrieved value may be served before it is fetched again. */
  ttl: number
  /** How often the source behind this class actually publishes. */
  cadence: string
  /** Why this number and not another. */
  rationale: string
}

export const FRESHNESS: Record<DataClass, FreshnessPolicy> = {
  quote: {
    id: 'quote',
    label: 'Quotes',
    ttl: 15,
    cadence: 'continuous during market hours',
    rationale:
      'The only class where the source genuinely changes second to second. Short enough that a displayed price is current, long enough that a page with eight panels does not make eight identical requests.',
  },
  quoteClosed: {
    id: 'quoteClosed',
    label: 'Quotes, market closed',
    ttl: 10 * MINUTE,
    cadence: 'not at all — the last print is final until the next session',
    rationale:
      'Once the session has closed the last trade cannot change, so polling every fifteen seconds spends an entire rate-limit budget re-fetching a number that is settled. Ten minutes is enough to notice the next session opening.',
  },
  nav: {
    id: 'nav',
    label: 'Mutual fund NAV',
    ttl: HOUR,
    cadence: 'once per business day, struck after the close',
    rationale:
      "A fund computes its NAV once, in the evening, from that day's closing holdings. Polling it like an equity quote would make 240 requests a day against a number that changes once — and against a provider whose free tier is metered in requests per hour. An hour is short enough that the evening strike appears the same evening.",
  },
  referencePrice: {
    id: 'referencePrice',
    label: 'Index levels and daily fixings',
    ttl: 30 * MINUTE,
    cadence: 'once per business day, published the following morning',
    rationale:
      "FRED posts a session's close on the next business morning, so the value is settled and cannot change until then. Half an hour exists only so the morning publication appears without a restart — refetching faster returns an identical number.",
  },
  series: {
    id: 'series',
    label: 'Price history',
    ttl: 5 * MINUTE,
    cadence: 'continuous, but only the last bar moves',
    rationale:
      'Everything before the current bar is settled history. Only the most recent bar can change, and not by enough to matter inside five minutes.',
  },
  marketStructure: {
    id: 'marketStructure',
    label: 'Sectors, movers, breadth',
    ttl: 2 * MINUTE,
    cadence: 'continuous during market hours',
    rationale:
      'Aggregates over many instruments. They move, but a ranking that reshuffles every fifteen seconds is noise rather than information.',
  },
  macroCurve: {
    id: 'macroCurve',
    label: 'Treasury par curve',
    ttl: 30 * MINUTE,
    cadence: 'once each business day, published around 18:00 ET',
    rationale:
      'The Treasury publishes one file a day. Refetching more often than this returns the identical file; the half hour exists only so the evening publication appears without a restart.',
  },
  macroSeries: {
    id: 'macroSeries',
    label: 'Macro series',
    ttl: HOUR,
    cadence: 'varies by series — see the per-series policy',
    rationale:
      'A default for series whose release cadence is not declared. Where the registry knows the frequency, `macroSeriesTtl` is used instead.',
  },
  fundamentals: {
    id: 'fundamentals',
    label: 'Financial statements',
    ttl: 6 * HOUR,
    cadence: 'quarterly, when a 10-K or 10-Q is filed',
    rationale:
      'Statements change four times a year. Six hours means a filing appears the same day without asking the SEC for a multi-megabyte document on every page view.',
  },
  filings: {
    id: 'filings',
    label: 'Filing index',
    ttl: HOUR,
    cadence: 'continuously, but any one company files rarely',
    rationale:
      'EDGAR accepts filings through the day. An hour is responsive enough for an 8-K while keeping request volume proportionate to how often a given company actually files.',
  },
  news: {
    id: 'news',
    label: 'Headlines',
    ttl: 3 * MINUTE,
    cadence: 'continuous',
    rationale: 'Headlines are only useful while they are current, and arrive in bursts.',
  },
  narrative: {
    id: 'narrative',
    label: 'Market briefing',
    ttl: 5 * MINUTE,
    cadence: 'derived from everything above',
    rationale:
      'Regenerated from whatever the other classes are currently serving. Shorter than its inputs would be pointless; longer would let it describe a market that has moved on.',
  },
  reference: {
    id: 'reference',
    label: 'Reference data',
    ttl: 24 * HOUR,
    cadence: 'occasionally — listings, delistings, index changes',
    rationale:
      'Ticker indexes and instrument metadata. Stable for weeks at a time; a day is already conservative.',
  },
}

/** Per-class overrides, as read from the environment. */
export type FreshnessOverrides = Partial<Record<DataClass, number>>

export function ttlFor(cls: DataClass, overrides: FreshnessOverrides = {}): number {
  return overrides[cls] ?? FRESHNESS[cls].ttl
}

/**
 * Freshness for one macro series, from its own release frequency.
 *
 * Asking FRED hourly for a quarterly GDP series is not diligence; it is 2,190
 * requests a year for four new numbers. The cache window is set to a fraction
 * of the publication interval — short enough that a release appears the day it
 * lands, long enough that the request rate is proportionate to it.
 */
export function macroSeriesTtl(
  frequency: MacroFrequency | undefined,
  overrides: FreshnessOverrides = {},
): number {
  if (overrides.macroSeries !== undefined) return overrides.macroSeries
  switch (frequency) {
    case 'daily':
      return 30 * MINUTE
    case 'weekly':
      return 2 * HOUR
    case 'monthly':
      return 6 * HOUR
    case 'quarterly':
    case 'annual':
      return 12 * HOUR
    default:
      return FRESHNESS.macroSeries.ttl
  }
}

/** The policy table, for the Settings page and the data dictionary. */
export function freshnessPolicies(): FreshnessPolicy[] {
  return Object.values(FRESHNESS)
}
