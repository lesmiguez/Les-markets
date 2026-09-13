/**
 * Provider interfaces.
 *
 * The entire application is written against these six interfaces and never
 * against a vendor. Swapping equity pricing from one vendor to another is a
 * new file in `providers/live/` plus one line in the registry — no view, no
 * calculation and no type changes.
 *
 * Two rules every adapter must honour:
 *
 *  1. Translate into the domain model. Vendor field names, vendor units and
 *     vendor sign conventions stop at the adapter boundary.
 *  2. Attach honest provenance. If a feed is fifteen minutes delayed, say
 *     `delayed` with `delayMinutes: 15`. If a figure is a vendor estimate,
 *     say `estimated`. Never claim `live`.
 *
 * An adapter that cannot serve a request throws `ProviderError`. The registry
 * decides what to do about it — usually fall back to demo data and mark the
 * response `degraded` so the UI can say so out loud.
 */

import type {
  CompanyFundamentals,
  CurveComparison,
  Filing,
  HeatMapNode,
  Instrument,
  MacroCategory,
  MacroSeries,
  MarketBreadth,
  MarketNarrative,
  MarketStatus,
  Mover,
  MoverCategory,
  NewsItem,
  PriceSeries,
  Quote,
  QuoteWithSpark,
  SectorPerformance,
  Timeframe,
  YieldCurveSet,
  AskResult,
} from '../domain/types.ts'

export class ProviderError extends Error {
  readonly code: string
  readonly provider: string
  /** What the user loses because of this failure. */
  readonly impact: string
  readonly retryable: boolean

  constructor(options: {
    code: string
    message: string
    provider: string
    impact?: string
    retryable?: boolean
    cause?: unknown
  }) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'ProviderError'
    this.code = options.code
    this.provider = options.provider
    this.impact = options.impact ?? 'This panel cannot be displayed.'
    this.retryable = options.retryable ?? true
  }
}

/** Every provider declares itself, which is what the status bar reports. */
export interface ProviderIdentity {
  /** Stable id used in configuration: 'demo', 'fred', 'edgar'. */
  id: string
  /** Human name shown in the UI and in provenance chips. */
  name: string
  /** True when the data is synthetic and must be labelled as such. */
  isDemo: boolean
  /** Declared feed delay for real-time-ish data. */
  delayMinutes?: number
  /** Attribution the provider's terms require us to display. */
  attribution?: string
  /** Link to the provider's terms, shown in Settings. */
  termsUrl?: string
}

export interface HealthReport {
  ok: boolean
  checkedAt: string
  message?: string
}

export interface Provider {
  readonly identity: ProviderIdentity
  health(): Promise<HealthReport>
}

// -----------------------------------------------------------------------------

export interface MarketDataProvider extends Provider {
  /** Quotes for an arbitrary symbol list. Must tolerate unknown symbols. */
  quotes(symbols: readonly string[]): Promise<Quote[]>
  /** Quotes plus a short spark series — one round trip for the market strip. */
  strip(symbols: readonly string[]): Promise<QuoteWithSpark[]>
  series(symbol: string, timeframe: Timeframe): Promise<PriceSeries>
  movers(category: MoverCategory, limit?: number): Promise<Mover[]>
  sectors(): Promise<SectorPerformance[]>
  /** Heat map at a requested granularity. */
  heatmap(level: 'sector' | 'industry' | 'constituent'): Promise<HeatMapNode>
  status(): Promise<MarketStatus>
  /** Advance/decline counts across the covered universe, where the provider can supply them. */
  breadth?(): Promise<MarketBreadth>
  search(query: string, limit?: number): Promise<Instrument[]>
  resolve(symbol: string): Promise<Instrument | null>
}

export interface FundamentalsProvider extends Provider {
  fundamentals(symbol: string): Promise<CompanyFundamentals>
  /** Annual dividend per share, used by the portfolio income view. */
  dividendPerShare?(symbol: string): Promise<number | null>
}

export interface MacroDataProvider extends Provider {
  /** Every series this provider can serve in a category. */
  catalogue(category?: MacroCategory): Promise<MacroSeries[]>
  series(id: string): Promise<MacroSeries>
  /** The Treasury par curve, plus historical comparisons. */
  yieldCurve(comparisons?: readonly CurveComparison[]): Promise<YieldCurveSet>
}

export interface NewsProvider extends Provider {
  latest(options?: { limit?: number; symbols?: readonly string[] }): Promise<NewsItem[]>
}

export interface FilingsProvider extends Provider {
  filings(
    symbol: string,
    options?: { forms?: readonly string[]; limit?: number },
  ): Promise<Filing[]>
}

/**
 * The AI layer.
 *
 * It receives a grounded context assembled from the other providers and is
 * permitted to interpret it. It is NOT permitted to compute metrics that this
 * codebase computes deterministically, and it is not permitted to assert a
 * price, a filing, a financial result or an economic release that was not in
 * the context it was handed. Output is typed as claims so the interface can
 * show the reader which sentences are grounded and which are inference.
 */
export interface AIProvider extends Provider {
  /** The morning briefing that anchors the home page. */
  narrative(context: NarrativeContext): Promise<MarketNarrative>
  /** The command bar. */
  ask(question: string, context: AskContext): Promise<AskResult>
}

export interface NarrativeContext {
  asOf: string
  indices: readonly QuoteWithSpark[]
  sectors: readonly SectorPerformance[]
  rates: readonly { tenor: string; yield: number; change: number }[]
  commodities: readonly QuoteWithSpark[]
  volatility?: QuoteWithSpark
  breadth?: { advancers: number; decliners: number }
  headlines: readonly NewsItem[]
}

export interface AskContext {
  asOf: string
  /** Where the user asked from, so the answer can be contextual. */
  route?: string
  symbol?: string
  narrative?: MarketNarrative
}

// -----------------------------------------------------------------------------

/** The full set of provider slots the application resolves at start-up. */
export interface ProviderSet {
  market: MarketDataProvider
  fundamentals: FundamentalsProvider
  macro: MacroDataProvider
  news: NewsProvider
  filings: FilingsProvider
  ai: AIProvider
}

export type ProviderSlot = keyof ProviderSet

export const PROVIDER_SLOTS: readonly ProviderSlot[] = [
  'market',
  'fundamentals',
  'macro',
  'news',
  'filings',
  'ai',
]
