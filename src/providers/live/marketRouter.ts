/**
 * The market slot's front door.
 *
 * Every request for a price arrives here, is classified, and is sent to exactly
 * one provider. There is no fallthrough and no "try the next one": the
 * instrument registry decides, before any request is made, who is allowed to
 * answer.
 *
 * That ordering is the load-bearing part. An equity API will answer for `SPY`,
 * `DIA` and `GLD` perfectly happily, and a router that discovered its source by
 * trying providers in turn would end up serving those answers under the labels
 * "S&P 500", "Dow Jones" and "Gold". Classifying first makes the refusal a
 * property of the symbol rather than an accident of which call failed.
 *
 * Four real sources, composed:
 *
 *  - **Alpaca** — US stocks and ETFs, continuously traded.
 *  - **FRED** — daily index closes, the VIX, the EIA's WTI assessment, the LBMA
 *    gold auction, the Fed's broad dollar index. All `EOD`, never `live`.
 *  - **NAV** — mutual funds, priced once a business day.
 *  - **Treasury** — the 10-year par yield, from the curve the macro slot
 *    already serves. No second source for a number we already have officially.
 *
 * Everything a source cannot answer keeps the demo engine's own `demo`
 * provenance, and everything nobody can answer is simply absent — which the
 * interface renders as unavailable. A missing row is a true statement; a
 * fabricated one is not.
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
  YieldCurveSet,
} from '../../domain/types.ts'
import {
  INSTRUMENTS,
  describe,
  routeFor,
  toInstrument,
  type QuoteRoute,
} from '../../domain/instruments.ts'
import {
  ProviderError,
  type HealthReport,
  type MarketDataProvider,
  type ProviderIdentity,
} from '../types.ts'
import type { AlpacaMarketProvider } from './alpaca.ts'
import type { FredMarketProvider } from './fredMarket.ts'
import type { NavProvider } from './nav.ts'
import { describeSession, nextSessionChange, sessionAt } from './marketSession.ts'
import { curveProvenanceFor, tenYearQuote } from './rateQuote.ts'

const IDENTITY: ProviderIdentity = {
  id: 'market-router',
  name: 'LES Markets composite',
  isDemo: false,
  attribution: 'See each figure for its own source.',
}

/** Supplies the Treasury par curve the 10-year tile is taken from. */
export type CurveSource = () => Promise<YieldCurveSet>

export interface MarketRoutes {
  alpaca?: AlpacaMarketProvider
  fred?: FredMarketProvider
  nav?: NavProvider
  curve?: CurveSource
  /** Always present. Answers the market-wide statistics, and nothing else. */
  demo: MarketDataProvider
}

/**
 * Which routes actually have a provider behind them.
 *
 * Reported to Settings so the reader is told *why* a tile is empty — "no NAV
 * provider is configured" is actionable, "unavailable" alone is not.
 */
export interface RouteAvailability {
  route: QuoteRoute
  configured: boolean
  detail: string
}

export class MarketRouter implements MarketDataProvider {
  readonly identity = IDENTITY

  private readonly routes: MarketRoutes

  constructor(routes: MarketRoutes) {
    this.routes = routes
  }

  /** Whether a route has a provider. `demo` always does; `unavailable` never. */
  has(route: QuoteRoute): boolean {
    switch (route) {
      case 'alpaca':
        return this.routes.alpaca !== undefined
      case 'fred':
        return this.routes.fred !== undefined
      case 'nav':
        return this.routes.nav !== undefined
      case 'treasury':
        return this.routes.curve !== undefined
      case 'demo':
        return true
      case 'unavailable':
        return false
    }
  }

  availability(): RouteAvailability[] {
    return [
      {
        route: 'alpaca',
        configured: this.has('alpaca'),
        detail: 'US stocks and ETFs — live trades',
      },
      {
        route: 'fred',
        configured: this.has('fred'),
        detail: 'Index closes, VIX, WTI, gold, broad dollar — published daily',
      },
      {
        route: 'nav',
        configured: this.has('nav'),
        detail: 'Mutual fund NAV — once per business day',
      },
      {
        route: 'treasury',
        configured: this.has('treasury'),
        detail: '10-year par yield — official daily curve',
      },
    ]
  }

  /**
   * Why a symbol has no price, in terms a reader can act on.
   *
   * Two different situations, and conflating them is unhelpful: an instrument
   * nobody licenses freely (the Russell 2000) will not be fixed by configuring
   * anything, while a mutual fund with no NAV key will.
   */
  unavailableReason(symbol: string): string | null {
    const decision = routeFor(symbol)
    if (decision.route === 'unavailable') {
      return decision.reason ?? `No source is available for ${decision.symbol}.`
    }
    if (!this.has(decision.route)) {
      return decision.route === 'nav'
        ? `No mutual fund NAV provider is configured. Set TIINGO_API_KEY in .env to price ${decision.symbol}.`
        : `The ${decision.route} source is not configured, so ${decision.symbol} has no price.`
    }
    return null
  }

  async health(): Promise<HealthReport> {
    const checkedAt = new Date().toISOString()
    const checks = await Promise.all([
      this.routes.alpaca?.health(),
      this.routes.fred?.health(),
      this.routes.nav?.health(),
    ])
    const failures = checks.filter((c) => c && !c.ok)
    if (failures.length === 0) return { ok: true, checkedAt }
    return {
      ok: false,
      checkedAt,
      message: failures
        .map((f) => f?.message)
        .filter(Boolean)
        .join('; '),
    }
  }

  // ---------------------------------------------------------------------------
  // Quotes
  // ---------------------------------------------------------------------------

  async quotes(symbols: readonly string[]): Promise<Quote[]> {
    const grouped = this.group(symbols)

    const [alpaca, fred, nav, rate, demo] = await Promise.all([
      this.fromAlpaca(grouped.alpaca),
      this.fromFred(grouped.fred),
      this.fromNav(grouped.nav),
      this.fromCurve(grouped.treasury),
      grouped.demo.length > 0 ? this.routes.demo.quotes(grouped.demo) : Promise.resolve([]),
    ])

    return order(symbols, [...alpaca, ...fred, ...nav, ...rate, ...demo])
  }

  /**
   * The ribbon.
   *
   * Only the equity route produces a real spark — the others publish one
   * observation a day, so their "spark" is a line through daily closes, which
   * the FRED adapter supplies directly. A route with no history simply has no
   * spark, and the tile renders without one rather than with a straight line
   * implying flatness.
   */
  async strip(symbols: readonly string[]): Promise<QuoteWithSpark[]> {
    const grouped = this.group(symbols)

    const [alpaca, fred, nav, rate, demo] = await Promise.all([
      grouped.alpaca.length > 0 && this.routes.alpaca
        ? this.routes.alpaca.strip(grouped.alpaca).catch(() => [])
        : Promise.resolve([]),
      grouped.fred.length > 0 && this.routes.fred
        ? this.routes.fred.strip(grouped.fred).catch(() => [])
        : Promise.resolve([]),
      this.fromNav(grouped.nav).then((qs) => qs.map((q) => ({ ...q, spark: [] }))),
      this.fromCurve(grouped.treasury).then((qs) => qs.map((q) => ({ ...q, spark: [] }))),
      grouped.demo.length > 0 ? this.routes.demo.strip(grouped.demo) : Promise.resolve([]),
    ])

    return order(symbols, [...alpaca, ...fred, ...nav, ...rate, ...demo])
  }

  async series(symbol: string, timeframe: Timeframe): Promise<PriceSeries> {
    const decision = routeFor(symbol)

    switch (decision.route) {
      case 'alpaca':
        if (this.routes.alpaca) return this.routes.alpaca.series(symbol, timeframe)
        break
      case 'fred':
        if (this.routes.fred) return this.routes.fred.series(symbol, timeframe)
        break
      case 'nav':
        if (this.routes.nav) return this.routes.nav.series(symbol, timeframe)
        break
      case 'demo':
        return this.routes.demo.series(symbol, timeframe)
      case 'treasury':
      case 'unavailable':
        break
    }

    throw new ProviderError({
      code: 'unavailable',
      message: this.unavailableReason(symbol) ?? `No price history is available for ${symbol}.`,
      provider: IDENTITY.name,
      impact: 'This chart cannot be drawn.',
      retryable: false,
    })
  }

  // ---------------------------------------------------------------------------

  private group(symbols: readonly string[]): Record<QuoteRoute, string[]> {
    const grouped: Record<QuoteRoute, string[]> = {
      alpaca: [],
      fred: [],
      nav: [],
      treasury: [],
      demo: [],
      unavailable: [],
    }
    for (const symbol of symbols) {
      const decision = routeFor(symbol)
      // A route with no provider behind it is not silently downgraded to the
      // demo engine: a synthetic S&P 500 rendered beside real prices is exactly
      // the mixture this application refuses. It goes unanswered instead.
      const route = this.has(decision.route) ? decision.route : 'unavailable'
      grouped[route].push(decision.symbol)
    }
    return grouped
  }

  private async fromAlpaca(symbols: readonly string[]): Promise<Quote[]> {
    if (symbols.length === 0 || !this.routes.alpaca) return []
    return this.routes.alpaca.quotes(symbols).catch(() => [])
  }

  private async fromFred(symbols: readonly string[]): Promise<Quote[]> {
    if (symbols.length === 0 || !this.routes.fred) return []
    return this.routes.fred.quotes(symbols).catch(() => [])
  }

  private async fromNav(symbols: readonly string[]): Promise<Quote[]> {
    if (symbols.length === 0 || !this.routes.nav) return []
    return this.routes.nav.quotes(symbols).catch(() => [])
  }

  /**
   * The 10-year tile, from the Treasury curve the macro slot already holds.
   *
   * Reusing the curve rather than adding a source means the number on the
   * ribbon and the number on the curve chart cannot disagree — they are the
   * same observation, read twice.
   */
  private async fromCurve(symbols: readonly string[]): Promise<Quote[]> {
    if (symbols.length === 0 || !this.routes.curve) return []
    try {
      const curve = await this.routes.curve()
      return symbols.flatMap((symbol) => {
        const quote = tenYearQuote(symbol, curve)
        return quote ? [quote] : []
      })
    } catch {
      return []
    }
  }

  // ---------------------------------------------------------------------------
  // Market status
  // ---------------------------------------------------------------------------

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
  // Market-wide statistics — delegated, deliberately.
  //
  // None of the configured sources covers the US market. Alpaca's free tier has
  // no screener, FRED publishes index levels rather than constituents, and a
  // NAV provider knows nothing about breadth. What could be computed here is a
  // statistic about the 89 companies this application follows, which is a
  // different thing wearing the same name. The views label the universe; these
  // keep the demo engine's own synthetic provenance.
  // ---------------------------------------------------------------------------

  movers(category: MoverCategory, limit?: number): Promise<Mover[]> {
    return this.routes.demo.movers(category, limit)
  }

  sectors(): Promise<SectorPerformance[]> {
    return this.routes.demo.sectors()
  }

  heatmap(level: 'sector' | 'industry' | 'constituent'): Promise<HeatMapNode> {
    return this.routes.demo.heatmap(level)
  }

  breadth(): Promise<MarketBreadth> {
    return this.routes.demo.breadth
      ? this.routes.demo.breadth()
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
   * Search spans the registry as well as the demo universe, so an index or a
   * fund the owner holds is findable even though neither is a company.
   */
  async search(query: string, limit?: number): Promise<Instrument[]> {
    const q = query.trim().toUpperCase()
    if (q.length === 0) return this.routes.demo.search(query, limit)

    const registry = INSTRUMENTS.filter(
      (d) =>
        d.symbol.includes(q) ||
        d.displaySymbol.includes(q) ||
        d.name.toUpperCase().includes(q) ||
        d.shortName.toUpperCase().includes(q),
    ).map(toInstrument)

    const demo = await this.routes.demo.search(query, limit)
    const seen = new Set(registry.map((i) => i.symbol))
    return [...registry, ...demo.filter((i) => !seen.has(i.symbol))].slice(0, limit ?? 20)
  }

  async resolve(symbol: string): Promise<Instrument | null> {
    const definition = describe(symbol)
    if (definition && definition.assetClass !== 'equity') return toInstrument(definition)
    return this.routes.demo.resolve(symbol)
  }
}

/** Recombine mixed-route results into the order the caller asked for. */
function order<T extends { symbol: string }>(
  symbols: readonly string[],
  results: readonly T[],
): T[] {
  const bySymbol = new Map(results.map((r) => [r.symbol.toUpperCase(), r]))
  return symbols
    .map((s) => bySymbol.get(routeFor(s).symbol.toUpperCase()))
    .filter((r): r is T => r !== undefined)
}

export { curveProvenanceFor }
