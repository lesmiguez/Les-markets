/**
 * Alpaca market-data provider.
 *
 * Composes with the demo engine rather than replacing it, in the same shape the
 * Treasury adapter uses to compose with FRED: this provider answers what Alpaca
 * can genuinely answer and delegates the rest, so the slot is partly real
 * without any part of it being overstated.
 *
 * **What Alpaca can answer.** The `/v2/stocks` API covers US stocks and ETFs.
 * For those it gives real trades, real quotes and real bars, and Company
 * Intelligence, Watchlists, Portfolio marks and equity charts run on them.
 *
 * **What it cannot, and why those stay synthetic.**
 *
 *  - *Index levels.* SPX, NDX, RUT, DJI and VIX are licensed products of S&P,
 *    Nasdaq, FTSE Russell and CBOE. Alpaca does not carry them. SPY is not the
 *    S&P 500 — it is a fund that tracks it, priced differently, and labelling
 *    one as the other is the exact substitution this codebase refuses to make.
 *  - *Futures and FX.* WTI, gold and the dollar index are not equities.
 *  - *Market-wide statistics.* Breadth, sector performance, the heat map and
 *    "top movers" are claims about the whole market. This application follows
 *    89 companies; the biggest riser among 89 names is not the day's top mover,
 *    and computing one from the other would be inventing a statistic. These
 *    delegate wholesale.
 *
 * Every delegated answer keeps the demo engine's own `demo` provenance, so the
 * interface marks it synthetic exactly as it did before — a live slot does not
 * make a delegated panel look live.
 */

import type {
  HeatMapNode,
  Instrument,
  MarketBreadth,
  MarketStatus,
  Mover,
  MoverCategory,
  PriceSeries,
  Quote,
  QuoteWithSpark,
  SectorPerformance,
  Timeframe,
} from '../../domain/types.ts'
import {
  ProviderError,
  type HealthReport,
  type MarketDataProvider,
  type ProviderIdentity,
} from '../types.ts'
import { AlpacaClient, MAX_SYMBOLS_PER_REQUEST } from './alpacaClient.ts'
import type { AlpacaFeed } from './alpacaFeed.ts'
import {
  BAR_POLICY,
  barsToSeries,
  marketProvenance,
  readSnapshots,
  snapshotToQuote,
  toBar,
  windowBars,
  type BarsResponse,
  type SnapshotsResponse,
} from './alpacaNormalise.ts'
import { describeSession, nextSessionChange, sessionAt } from './marketSession.ts'

const IDENTITY: ProviderIdentity = {
  id: 'alpaca',
  name: 'Alpaca Market Data',
  isDemo: false,
  attribution: 'Market data provided by Alpaca Markets.',
  termsUrl: 'https://alpaca.markets/terms',
}

/**
 * Symbols this provider must not attempt.
 *
 * Not a performance optimisation — a guard. Alpaca would answer `GET
 * /v2/stocks/DIA/snapshot` perfectly happily, and that answer must never reach
 * a tile labelled "Dow Jones". Listing the instruments by name makes the
 * refusal explicit rather than leaving it to whether a request happens to fail.
 */
const NOT_EQUITIES: ReadonlySet<string> = new Set([
  // Index levels — licensed, and not what an ETF on the same theme is worth.
  'SPX',
  'NDX',
  'RUT',
  'DJI',
  'VIX',
  // Futures.
  'CL',
  'GC',
  // Rates and FX.
  'US10Y',
  'DXY',
])

/**
 * Whether Alpaca is the right source for a symbol.
 *
 * Deliberately conservative: anything on the exclusion list, anything that does
 * not look like a US equity ticker, and anything the caller has told us is not
 * an equity goes to the demo engine instead.
 */
export function isAlpacaEligible(symbol: string, assetClass?: Instrument['assetClass']): boolean {
  const upper = symbol.toUpperCase()
  if (NOT_EQUITIES.has(upper)) return false
  if (assetClass && assetClass !== 'equity' && assetClass !== 'etf') return false
  // US tickers: letters, optionally a class suffix such as BRK.B.
  return /^[A-Z]{1,5}(\.[A-Z])?$/.test(upper)
}

export class AlpacaMarketProvider implements MarketDataProvider {
  readonly identity = IDENTITY

  private readonly client: AlpacaClient
  /** Everything Alpaca cannot serve falls to this, keeping its own provenance. */
  private readonly fallback: MarketDataProvider

  constructor(client: AlpacaClient, fallback: MarketDataProvider) {
    this.client = client
    this.fallback = fallback
  }

  /** The feed currently in use, for the provider status row. */
  get currentFeed(): AlpacaFeed {
    return this.client.feedFor('current')
  }

  async health(): Promise<HealthReport> {
    try {
      // One liquid, always-present symbol. A snapshot is the cheapest request
      // that proves credentials, entitlement and parsing all work.
      await this.client.get<SnapshotsResponse>('/stocks/snapshots', { symbols: 'AAPL' }, 'current')
      return { ok: true, checkedAt: new Date().toISOString() }
    } catch (err) {
      return {
        ok: false,
        checkedAt: new Date().toISOString(),
        message: err instanceof Error ? err.message : String(err),
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Quotes
  // ---------------------------------------------------------------------------

  /**
   * Quotes for a mixed symbol list.
   *
   * The list routinely contains both — a watchlist of stocks beside the S&P
   * tile — so it is split, each half goes to the source that can answer it, and
   * the results are recombined in the caller's original order.
   */
  async quotes(symbols: readonly string[]): Promise<Quote[]> {
    const eligible = symbols.filter((s) => isAlpacaEligible(s))
    const delegated = symbols.filter((s) => !isAlpacaEligible(s))

    const [live, demo] = await Promise.all([
      this.snapshotQuotes(eligible),
      delegated.length > 0 ? this.fallback.quotes(delegated) : Promise.resolve([]),
    ])

    const bySymbol = new Map<string, Quote>()
    for (const quote of [...live, ...demo]) bySymbol.set(quote.symbol.toUpperCase(), quote)
    return symbols
      .map((s) => bySymbol.get(s.toUpperCase()))
      .filter((q): q is Quote => q !== undefined)
  }

  /**
   * Snapshot quotes, batched.
   *
   * One request per hundred symbols rather than one per symbol — a fifty-name
   * watchlist is one round trip. A symbol Alpaca has no data for is simply
   * absent from the response and therefore absent from the result, which is the
   * correct outcome: the row shows unavailable rather than a fabricated price.
   */
  private async snapshotQuotes(symbols: readonly string[]): Promise<Quote[]> {
    if (symbols.length === 0) return []

    const batches: string[][] = []
    for (let i = 0; i < symbols.length; i += MAX_SYMBOLS_PER_REQUEST) {
      batches.push(symbols.slice(i, i + MAX_SYMBOLS_PER_REQUEST).map((s) => s.toUpperCase()))
    }

    // One failing batch must not cost the others. A partly-populated watchlist
    // is far better than an empty one.
    const settled = await Promise.allSettled(
      batches.map(async (batch) => {
        const retrievedAt = new Date().toISOString()
        const { data, feed } = await this.client.get<SnapshotsResponse>(
          '/stocks/snapshots',
          { symbols: batch.join(',') },
          'current',
        )
        return Object.entries(readSnapshots(data))
          .map(([symbol, snapshot]) => snapshotToQuote(symbol, snapshot, feed, retrievedAt))
          .filter((q): q is Quote => q !== null)
      }),
    )

    return settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  }

  /**
   * The market strip.
   *
   * Every symbol on the strip is an index, a future or a rate, so in practice
   * this delegates entirely. It is written to route per symbol anyway, so that
   * adding an eligible ticker to the strip works without touching this file.
   */
  async strip(symbols: readonly string[]): Promise<QuoteWithSpark[]> {
    const eligible = symbols.filter((s) => isAlpacaEligible(s))
    if (eligible.length === 0) return this.fallback.strip(symbols)

    const [quotes, delegated] = await Promise.all([
      this.snapshotQuotes(eligible),
      this.fallback.strip(symbols.filter((s) => !isAlpacaEligible(s))),
    ])

    // A spark needs a series each; only fetch them for symbols Alpaca served.
    const sparks = await Promise.all(
      quotes.map(async (q) => {
        const series = await this.series(q.symbol, '5D').catch(() => null)
        return [q.symbol, series?.bars.map((b) => b.c) ?? []] as const
      }),
    )
    const sparkBySymbol = new Map(sparks)

    const combined: QuoteWithSpark[] = [
      ...quotes.map((q) => ({ ...q, spark: sparkBySymbol.get(q.symbol) ?? [] })),
      ...delegated,
    ]

    const bySymbol = new Map(combined.map((q) => [q.symbol.toUpperCase(), q]))
    return symbols
      .map((s) => bySymbol.get(s.toUpperCase()))
      .filter((q): q is QuoteWithSpark => q !== undefined)
  }

  // ---------------------------------------------------------------------------
  // History
  // ---------------------------------------------------------------------------

  async series(symbol: string, timeframe: Timeframe): Promise<PriceSeries> {
    if (!isAlpacaEligible(symbol)) return this.fallback.series(symbol, timeframe)

    const policy = BAR_POLICY[timeframe]
    const retrievedAt = new Date().toISOString()
    const start = new Date(Date.now() - policy.lookbackDays * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10)

    const { data, feed } = await this.client.get<BarsResponse>(
      '/stocks/bars',
      {
        symbols: symbol.toUpperCase(),
        timeframe: policy.timeframe,
        start,
        limit: policy.limit,
        adjustment: 'split',
      },
      policy.intent,
    )

    const raw = data.bars?.[symbol.toUpperCase()] ?? []
    if (raw.length === 0) {
      throw new ProviderError({
        code: 'no_bars',
        message: `Alpaca returned no ${timeframe} bars for ${symbol}.`,
        provider: IDENTITY.name,
        impact: 'This chart cannot be drawn.',
        retryable: false,
      })
    }

    const all = raw.map(toBar).filter((b): b is NonNullable<typeof b> => b !== null)
    const windowed = windowBars(all, timeframe)

    // The baseline anchors a 1D chart's zero line: the close of the session
    // before the one being drawn, taken from the bars we already have rather
    // than fetched again.
    const firstShown = windowed[0]
    const baseline =
      timeframe === '1D' && firstShown ? all.filter((b) => b.t < firstShown.t).at(-1)?.c : undefined

    const series = barsToSeries(symbol.toUpperCase(), timeframe, [], feed, retrievedAt, baseline)
    return { ...series, bars: windowed }
  }

  // ---------------------------------------------------------------------------
  // Market status
  // ---------------------------------------------------------------------------

  /**
   * The session, from the clock rather than from a provider.
   *
   * Alpaca publishes a clock endpoint, but the session is a property of the US
   * exchange calendar, not of a vendor — computing it locally means the status
   * chip keeps working when the vendor is unreachable, and one fewer request
   * runs on every poll.
   */
  async status(): Promise<MarketStatus> {
    const now = new Date().toISOString()
    const session = sessionAt(now)
    return {
      session,
      nextChangeAt: nextSessionChange(now),
      label: describeSession(session, now),
      provenance: {
        provider: 'LES Markets',
        source: 'US equity market calendar',
        retrievedAt: now,
        asOf: now,
        quality: 'calculated',
        session,
        formula: 'NYSE and Nasdaq trading calendar, evaluated in US Eastern time',
        note: 'Computed from the exchange calendar rather than requested from a vendor, so it stays correct when a data provider is unreachable.',
      },
    }
  }

  // ---------------------------------------------------------------------------
  // Delegated: everything that would be a claim about the whole market.
  // ---------------------------------------------------------------------------

  /**
   * The biggest movers in the market.
   *
   * Delegated, and this is the most important refusal in the file. Alpaca's
   * free tier has no market-wide screener; the only movers computable here are
   * the biggest among the 89 names this application happens to follow. That is
   * a different statistic wearing the same name, and a reader looking at a
   * panel headed "Top Movers" would reasonably believe it meant the market.
   */
  movers(category: MoverCategory, limit?: number): Promise<Mover[]> {
    return this.fallback.movers(category, limit)
  }

  /** Sector performance is an index-weighted aggregate. Same reasoning. */
  sectors(): Promise<SectorPerformance[]> {
    return this.fallback.sectors()
  }

  /** The heat map needs real index constituents and weights. Same reasoning. */
  heatmap(level: 'sector' | 'industry' | 'constituent'): Promise<HeatMapNode> {
    return this.fallback.heatmap(level)
  }

  /** Advance/decline counts across a universe we do not have. Same reasoning. */
  breadth(): Promise<MarketBreadth> {
    return this.fallback.breadth
      ? this.fallback.breadth()
      : Promise.reject(
          new ProviderError({
            code: 'unsupported',
            message: 'Market breadth requires whole-market coverage.',
            provider: IDENTITY.name,
            retryable: false,
          }),
        )
  }

  /**
   * Search and symbol resolution stay with the demo engine, which holds the
   * company names, sectors and industries this application displays. Alpaca's
   * asset endpoint carries tickers and exchanges, not the descriptive metadata
   * the interface needs.
   */
  search(query: string, limit?: number): Promise<Instrument[]> {
    return this.fallback.search(query, limit)
  }

  resolve(symbol: string): Promise<Instrument | null> {
    return this.fallback.resolve(symbol)
  }

  /**
   * Exposed for the live verification script.
   *
   * It carries the same eligibility guard as every other path rather than a
   * direct line to the API, so that "does Alpaca answer for SPX?" is a question
   * the verification script can ask and get the application's real answer to.
   */
  async probe(symbol: string): Promise<{ quote: Quote | null; feed: AlpacaFeed }> {
    if (!isAlpacaEligible(symbol)) {
      throw new ProviderError({
        code: 'not_an_equity',
        message: `${symbol.toUpperCase()} is not a US stock or ETF. Alpaca does not carry it, and an instrument that tracks it is not it.`,
        provider: IDENTITY.name,
        impact: 'This instrument is served by the demo engine and labelled DEMO.',
        retryable: false,
      })
    }

    const retrievedAt = new Date().toISOString()
    const { data, feed } = await this.client.get<SnapshotsResponse>(
      '/stocks/snapshots',
      { symbols: symbol.toUpperCase() },
      'current',
    )
    const snapshot = readSnapshots(data)[symbol.toUpperCase()]
    return {
      quote: snapshot ? snapshotToQuote(symbol.toUpperCase(), snapshot, feed, retrievedAt) : null,
      feed,
    }
  }
}

export { marketProvenance }
