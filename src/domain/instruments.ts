/**
 * The instrument registry.
 *
 * LES | Markets knows what a thing *is* before it asks anyone what it is
 * worth. That ordering is the whole point of this file.
 *
 * Without it, routing degrades into "ask each provider until one answers",
 * which is how an application ends up showing SPY's price under the heading
 * "S&P 500": Alpaca answers `GET /v2/stocks/SPY/snapshot` perfectly happily,
 * and nothing downstream knows that the answer is a fund rather than an index.
 * The refusal has to happen *before* the request, on the basis of what the
 * symbol means — not afterwards, on the basis of whether a call happened to
 * fail.
 *
 * So each instrument declares three things that together determine everything
 * else:
 *
 *  - **What it is** (`assetClass`) — a stock, a fund, an index, a fixing.
 *  - **What a price means for it** (`quoteBehaviour`) — a continuously traded
 *    last sale, a once-daily NAV, or a daily reference level. This is what
 *    stops a mutual fund being given a bid/ask, or a London gold fixing being
 *    labelled with a market session.
 *  - **Who is allowed to answer** (`route`) — one provider, named. Not a list
 *    to try in order.
 *
 * An instrument with `route: 'unavailable'` is a deliberate, documented gap:
 * we know exactly what it is and we have no legitimate source for it. That is
 * a better answer than a plausible number, and it is why the Russell 2000 and
 * the ICE Dollar Index appear here with no provider attached.
 */

import type { AssetClass, Instrument } from './types.ts'

// -----------------------------------------------------------------------------
// Vocabulary
// -----------------------------------------------------------------------------

/**
 * What "the current price" means for this instrument.
 *
 * The distinction the interface cannot do without. A stock's price is the last
 * trade and moves second to second. A mutual fund's is a NAV struck once, after
 * the close, and does not move at all during the day — showing it with a
 * session, a feed, an intraday high or a volume would be describing something
 * that does not exist.
 */
export type QuoteBehaviour =
  /** Continuously traded. Last sale, session, volume, intraday range all apply. */
  | 'continuous'
  /** Net asset value, struck once per business day after the close. */
  | 'nav'
  /** A once-daily published level or fixing — an index close, a benchmark fix. */
  | 'daily_reference'

/**
 * Which provider is permitted to answer for this instrument.
 *
 * Named, not discovered. `unavailable` means we have no legitimate source and
 * will say so; `demo` means the demo engine answers and the value is labelled
 * synthetic wherever it appears.
 */
export type QuoteRoute =
  /** US stocks and ETFs, via Alpaca. */
  | 'alpaca'
  /** Daily index levels, fixings and reference prices, via FRED. */
  | 'fred'
  /** Mutual fund NAV, via the configured NAV provider. */
  | 'nav'
  /** The Treasury par curve and the rates derived from it. */
  | 'treasury'
  /** No legitimate source. The interface says so rather than inventing one. */
  | 'unavailable'
  /** The demo engine, always labelled DEMO. */
  | 'demo'

/**
 * Which calendar governs the instrument's observations.
 *
 * A US equity session does not describe a London gold fixing or a Federal
 * Reserve release, so an instrument that is not exchange-traded must not be
 * given a market session — `describeSession` would answer confidently and
 * wrongly.
 */
export type InstrumentCalendar =
  /** NYSE/Nasdaq hours, including pre- and post-market. */
  | 'us_equity'
  /** Published once per US business day; no intraday session applies. */
  | 'us_business_day'
  /** No calendar we model. */
  | 'none'

export interface InstrumentDefinition {
  /** What the application routes on. Uppercase, stable, provider-independent. */
  symbol: string
  /** What the interface shows. Usually the same; `BRK.B` differs from `BRK-B`. */
  displaySymbol: string
  name: string
  /** The ribbon and table label. Must be unambiguous on its own — see NDX. */
  shortName: string
  assetClass: AssetClass
  quoteBehaviour: QuoteBehaviour
  route: QuoteRoute
  /**
   * What the route's provider calls it, where that differs from our symbol.
   * `SPX` is `SP500` at FRED; `VIX` is `VIXCLS`.
   */
  providerSymbol?: string
  currency: string
  exchange?: string
  calendar: InstrumentCalendar
  /** Decimal places. A yield wants three; an index level wants two. */
  decimals: number
  /** Rendered before the number, where the instrument is quoted in one. */
  currencySymbol?: string
  /** Rendered after the number — `%` for a yield. */
  unit?: string
  /**
   * What this instrument actually is, precisely enough to settle an argument.
   *
   * Written for the data dictionary, which is generated from this file. "Gold"
   * is not a definition; "the LBMA Gold Price PM auction, USD per troy ounce"
   * is.
   */
  definition: string
  /** Why this is not, and must not be confused with, a nearby instrument. */
  notTheSameAs?: string
  /** For `unavailable`: what it would take to serve this honestly. */
  unavailableReason?: string
}

// -----------------------------------------------------------------------------
// The ribbon and its neighbours
// -----------------------------------------------------------------------------

/**
 * Instruments that are not ordinary equities.
 *
 * Ordinary US stocks and ETFs are not enumerated — there are thousands and they
 * all behave the same way. Everything whose behaviour or routing is *special*
 * is listed here explicitly, by name, so the special case is a fact in a table
 * rather than an implicit consequence of a regular expression.
 */
export const INSTRUMENTS: readonly InstrumentDefinition[] = [
  // ---------------------------------------------------------------------------
  // Equity indices
  // ---------------------------------------------------------------------------
  {
    symbol: 'SPX',
    displaySymbol: 'SPX',
    name: 'S&P 500 Index',
    shortName: 'S&P 500',
    assetClass: 'index',
    quoteBehaviour: 'daily_reference',
    route: 'fred',
    providerSymbol: 'SP500',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    definition:
      'The S&P 500 index level at the close, as published by S&P Dow Jones Indices and redistributed by FRED. A float-adjusted market-cap weighted index of 500 large US companies.',
    notTheSameAs:
      'SPY, IVV or VOO. Those are funds that track this index; they trade at their own prices, carry expense ratios, and are worth roughly a tenth of the index level.',
  },
  {
    symbol: 'NDX',
    displaySymbol: 'NDX',
    name: 'Nasdaq-100 Index',
    // Deliberately not "NASDAQ". That label is ambiguous between the Nasdaq-100
    // (100 large non-financial names) and the Nasdaq Composite (every Nasdaq
    // listing, ~3,000 names), which are different numbers that move differently.
    // The previous label read "NASDAQ" while the instrument was the Nasdaq-100.
    shortName: 'Nasdaq 100',
    assetClass: 'index',
    quoteBehaviour: 'daily_reference',
    route: 'fred',
    providerSymbol: 'NASDAQ100',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    definition:
      'The Nasdaq-100 index level at the close: the 100 largest non-financial companies listed on Nasdaq, modified market-cap weighted. Published by Nasdaq, redistributed by FRED.',
    notTheSameAs:
      'The Nasdaq Composite (COMP), which covers every Nasdaq listing and sits at a different level, nor QQQ, which is a fund tracking this index.',
  },
  {
    symbol: 'COMP',
    displaySymbol: 'COMP',
    name: 'Nasdaq Composite Index',
    shortName: 'Nasdaq Composite',
    assetClass: 'index',
    quoteBehaviour: 'daily_reference',
    route: 'fred',
    providerSymbol: 'NASDAQCOM',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    definition:
      'The Nasdaq Composite index level at the close: all common equities listed on the Nasdaq Stock Market, market-cap weighted. Published by Nasdaq, redistributed by FRED.',
    notTheSameAs: 'The Nasdaq-100 (NDX), a 100-name subset at a different level.',
  },
  {
    symbol: 'DJI',
    displaySymbol: 'DJI',
    name: 'Dow Jones Industrial Average',
    shortName: 'Dow Jones',
    assetClass: 'index',
    quoteBehaviour: 'daily_reference',
    route: 'fred',
    providerSymbol: 'DJIA',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    definition:
      'The Dow Jones Industrial Average at the close: 30 large US companies, price-weighted. Published by S&P Dow Jones Indices, redistributed by FRED.',
    notTheSameAs: 'DIA, the fund that tracks it.',
  },
  {
    symbol: 'RUT',
    displaySymbol: 'RUT',
    name: 'Russell 2000 Index',
    shortName: 'Russell 2000',
    assetClass: 'index',
    quoteBehaviour: 'daily_reference',
    route: 'unavailable',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    definition:
      'The Russell 2000 index level: the smallest 2,000 companies in the Russell 3000, market-cap weighted. Published by FTSE Russell.',
    notTheSameAs: 'IWM, the fund that tracks it.',
    unavailableReason:
      'FTSE Russell withdrew all 36 Russell series from FRED on 4 October 2019, and licenses index levels commercially. No free, redistribution-safe source exists. A licensed FTSE Russell feed, or a vendor that resells one, would be needed. IWM is not a substitute.',
  },

  // ---------------------------------------------------------------------------
  // Volatility
  // ---------------------------------------------------------------------------
  {
    symbol: 'VIX',
    displaySymbol: 'VIX',
    name: 'CBOE Volatility Index',
    shortName: 'VIX',
    assetClass: 'volatility',
    quoteBehaviour: 'daily_reference',
    route: 'fred',
    providerSymbol: 'VIXCLS',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    definition:
      "CBOE's Volatility Index at the close: 30-day expected volatility of the S&P 500, implied by SPX option prices, in annualised percentage points. Published by CBOE, redistributed by FRED.",
    notTheSameAs:
      'VIXY, VXX or UVXY. Those hold VIX futures and decay over time; they do not track the index level.',
  },

  // ---------------------------------------------------------------------------
  // Commodities
  //
  // Both of these are renamed relative to the demo engine's labels, which said
  // "front month". The available data is a spot assessment and an auction fix
  // respectively — near neighbours of the futures, but not the same contract.
  // The label moves with the data rather than the data being bent to the label.
  // ---------------------------------------------------------------------------
  {
    symbol: 'CL',
    displaySymbol: 'WTI',
    name: 'WTI Crude Oil — Cushing spot',
    shortName: 'WTI Crude',
    assetClass: 'commodity',
    quoteBehaviour: 'daily_reference',
    route: 'fred',
    providerSymbol: 'DCOILWTICO',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    currencySymbol: '$',
    definition:
      'Cushing, Oklahoma WTI spot price FOB, US dollars per barrel, as assessed daily by the U.S. Energy Information Administration and redistributed by FRED.',
    notTheSameAs:
      'The NYMEX front-month WTI futures contract, which is a dated contract with its own roll behaviour, nor USO, which is a fund holding those futures.',
  },
  {
    symbol: 'GC',
    displaySymbol: 'XAU',
    name: 'Gold — LBMA PM auction price',
    shortName: 'Gold',
    assetClass: 'commodity',
    quoteBehaviour: 'daily_reference',
    // Was `fred` with series GOLDPMGBD228NLBM until live verification returned
    // HTTP 400 for it. See `unavailableReason`: the series is not merely stale,
    // it no longer exists, and FRED answers 400 for a series id it does not
    // hold. Nothing replaces it, so this tile shows a dash.
    route: 'unavailable',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    currencySymbol: '$',
    definition:
      'The LBMA Gold Price PM auction result, US dollars per troy ounce, administered by ICE Benchmark Administration. Struck once daily in London at 15:00 BST.',
    notTheSameAs:
      'COMEX front-month gold futures, spot XAU/USD as quoted intraday, or GLD, which is a fund holding bullion.',
    unavailableReason:
      "ICE Benchmark Administration withdrew its data from FRED — the daily LBMA Gold Price series went in January 2022 and the remaining history was removed in March 2025 at IBA's request. GOLDPMGBD228NLBM now returns HTTP 400 because the series no longer exists. FRED carries no daily gold price to replace it; the monthly IMF/World Bank commodity series is a different instrument at a different cadence and is not substituted here. A licensed LBMA or World Gold Council feed would be needed. GLD is not a substitute.",
  },

  // ---------------------------------------------------------------------------
  // Currency
  // ---------------------------------------------------------------------------
  {
    symbol: 'DXY',
    displaySymbol: 'DXY',
    name: 'ICE U.S. Dollar Index',
    shortName: 'Dollar (DXY)',
    assetClass: 'currency',
    quoteBehaviour: 'continuous',
    route: 'unavailable',
    currency: 'USD',
    calendar: 'none',
    decimals: 2,
    definition:
      'The ICE U.S. Dollar Index: the dollar against six currencies — euro 57.6%, yen 13.6%, sterling 11.9%, Canadian dollar 9.1%, Swedish krona 4.2%, Swiss franc 3.6% — with weights unchanged since 1973.',
    notTheSameAs:
      "The Federal Reserve's Broad Dollar Index (DTWEXBGS), which covers 26 currencies with annually updated weights and sits at a different level, nor UUP, a fund tracking DXY futures.",
    unavailableReason:
      'ICE licenses the index commercially and there is no free, redistribution-safe source. The Federal Reserve Broad Dollar Index is available under its own name (DTWEXBGS) and is a genuinely different index, so it is offered as a distinct instrument rather than substituted for this one.',
  },
  {
    symbol: 'DTWEXBGS',
    displaySymbol: 'USD',
    name: 'Nominal Broad U.S. Dollar Index',
    shortName: 'Broad Dollar',
    assetClass: 'currency',
    quoteBehaviour: 'daily_reference',
    route: 'fred',
    providerSymbol: 'DTWEXBGS',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 2,
    definition:
      "The Federal Reserve Board's nominal broad trade-weighted dollar index: the dollar against 26 partner currencies, weighted by each partner's share of US goods and services trade, reweighted annually. Index, January 2006 = 100.",
    notTheSameAs:
      'The ICE U.S. Dollar Index (DXY), which uses six currencies with weights frozen in 1973 and sits at a materially different level.',
  },

  // ---------------------------------------------------------------------------
  // Rates
  // ---------------------------------------------------------------------------
  {
    symbol: 'US10Y',
    displaySymbol: 'US10Y',
    name: 'U.S. 10-Year Treasury Par Yield',
    shortName: '10Y Treasury',
    assetClass: 'rate',
    quoteBehaviour: 'daily_reference',
    route: 'treasury',
    currency: 'USD',
    calendar: 'us_business_day',
    decimals: 3,
    unit: '%',
    definition:
      'The 10-year point on the U.S. Treasury daily par yield curve, published each business day by the Treasury from bid-side quotes at approximately 15:30 ET.',
    notTheSameAs:
      "The 10-year note's traded price, or a constant-maturity yield from a different vendor's curve.",
  },
]

const BY_SYMBOL = new Map(INSTRUMENTS.map((d) => [d.symbol, d]))

// -----------------------------------------------------------------------------
// Classification
// -----------------------------------------------------------------------------

/**
 * A US mutual fund ticker.
 *
 * Five letters ending in X is the convention the NASDAQ Mutual Fund Quotation
 * Service assigns, and it is near-universal among US open-end funds: FXAIX,
 * FSKAX, FZROX, VTSAX, SWPPX. It is a convention rather than a law, so the
 * registry always wins where a symbol is listed explicitly — this only decides
 * symbols nobody has classified by hand.
 *
 * The cost of the two mistakes is asymmetric, which is why the rule is narrow.
 * Misreading a stock as a fund shows "no NAV available" for something that has
 * a price; misreading a fund as a stock sends it to Alpaca, which answers for
 * some fund tickers with data for an entirely different instrument.
 */
const MUTUAL_FUND_TICKER = /^[A-Z]{4}X$/

/** An ordinary US listing: letters, optionally a class suffix such as BRK.B. */
const US_LISTING = /^[A-Z]{1,5}(\.[A-Z])?$/

/**
 * What we believe a symbol is.
 *
 * Order matters. An explicit registry entry is the truth; a naming convention
 * is a guess; and a symbol matching nothing at all is refused rather than
 * assumed to be a stock.
 */
export function classify(symbol: string): AssetClass | null {
  const upper = symbol.toUpperCase()
  const known = BY_SYMBOL.get(upper)
  if (known) return known.assetClass
  if (MUTUAL_FUND_TICKER.test(upper)) return 'mutual_fund'
  if (US_LISTING.test(upper)) return 'equity'
  return null
}

/** The registry entry for a symbol, where one is declared. */
export function definitionFor(symbol: string): InstrumentDefinition | undefined {
  return BY_SYMBOL.get(symbol.toUpperCase())
}

/**
 * The full definition for any symbol, declared or inferred.
 *
 * Ordinary equities and unlisted mutual funds are not in the table, so a
 * definition is synthesised for them from their class. Everything downstream
 * can then rely on having one, rather than branching on whether a symbol
 * happened to be enumerated.
 */
export function describe(symbol: string): InstrumentDefinition | null {
  const upper = symbol.toUpperCase()
  const known = BY_SYMBOL.get(upper)
  if (known) return known

  const assetClass = classify(upper)
  if (assetClass === 'mutual_fund') {
    return {
      symbol: upper,
      displaySymbol: upper,
      name: upper,
      shortName: upper,
      assetClass: 'mutual_fund',
      quoteBehaviour: 'nav',
      route: 'nav',
      currency: 'USD',
      calendar: 'us_business_day',
      decimals: 2,
      currencySymbol: '$',
      definition:
        'A US open-end mutual fund, priced once per business day at net asset value after the close.',
    }
  }
  if (assetClass === 'equity') {
    return {
      symbol: upper,
      displaySymbol: upper,
      name: upper,
      shortName: upper,
      assetClass: 'equity',
      quoteBehaviour: 'continuous',
      route: 'alpaca',
      currency: 'USD',
      calendar: 'us_equity',
      decimals: 2,
      currencySymbol: '$',
      definition: 'A US-listed stock or exchange-traded fund.',
    }
  }
  return null
}

// -----------------------------------------------------------------------------
// Routing
// -----------------------------------------------------------------------------

export interface RoutingDecision {
  symbol: string
  route: QuoteRoute
  /** What to ask the provider for, which is not always our symbol. */
  providerSymbol: string
  behaviour: QuoteBehaviour
  assetClass: AssetClass
  /** Present when the route is `unavailable` — what the interface should say. */
  reason?: string
}

/**
 * Where a symbol's price comes from.
 *
 * Deterministic and total: every symbol gets exactly one answer, decided by
 * what the instrument is. There is no fallthrough, no "try the next provider",
 * and no path by which an index reaches an equity API.
 */
export function routeFor(symbol: string): RoutingDecision {
  const upper = symbol.toUpperCase()
  const definition = describe(upper)

  if (!definition) {
    return {
      symbol: upper,
      route: 'unavailable',
      providerSymbol: upper,
      behaviour: 'continuous',
      assetClass: 'equity',
      reason: `${upper} is not a symbol LES Markets recognises as a US instrument.`,
    }
  }

  return {
    symbol: definition.symbol,
    route: definition.route,
    providerSymbol: definition.providerSymbol ?? definition.symbol,
    behaviour: definition.quoteBehaviour,
    assetClass: definition.assetClass,
    ...(definition.unavailableReason ? { reason: definition.unavailableReason } : {}),
  }
}

/** Whether Alpaca is the declared route for this symbol. Nothing else may ask. */
export function isAlpacaRouted(symbol: string): boolean {
  return routeFor(symbol).route === 'alpaca'
}

/** Whether this instrument is priced at NAV rather than traded continuously. */
export function isNavPriced(symbol: string): boolean {
  return routeFor(symbol).behaviour === 'nav'
}

/**
 * Whether a US equity market session describes this instrument's observations.
 *
 * A London gold fixing and a Federal Reserve index release do not happen in a
 * Nasdaq session, and attaching one to them would put "Market open" beside a
 * number struck at 15:00 in London.
 */
export function hasEquitySession(symbol: string): boolean {
  return describe(symbol)?.calendar === 'us_equity'
}

/** The registry as `Instrument`s, for search, resolution and reference panels. */
export function toInstrument(definition: InstrumentDefinition): Instrument {
  return {
    symbol: definition.symbol,
    name: definition.name,
    assetClass: definition.assetClass,
    currency: definition.currency,
    ...(definition.exchange ? { exchange: definition.exchange } : {}),
  }
}

/**
 * The market ribbon, in display order.
 *
 * Kept here rather than in the demo engine because the ribbon is a statement
 * about which instruments the product considers important, which is not a
 * property of any one data source. Instruments whose route is `unavailable`
 * stay on it: the tile reports honestly that there is no source, which is more
 * useful than quietly dropping the S&P's small-cap counterpart off the screen.
 */
export const RIBBON_SYMBOLS: readonly string[] = [
  'SPX',
  'NDX',
  'RUT',
  'DJI',
  'US10Y',
  'VIX',
  'CL',
  'GC',
  'DTWEXBGS',
]

/** The equity index table on the home page. */
export const HOME_INDEX_SYMBOLS: readonly string[] = ['SPX', 'NDX', 'DJI', 'RUT', 'VIX']
