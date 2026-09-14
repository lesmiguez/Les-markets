/**
 * Daily index levels, fixings and reference prices, from FRED.
 *
 * FRED is not a market-data vendor and this adapter does not pretend otherwise.
 * What it provides is the published daily *close* of a handful of series that
 * are otherwise licensed and expensive: the S&P 500, the Nasdaq-100, the Dow,
 * the VIX, the EIA's WTI spot assessment, the LBMA gold auction, and the
 * Federal Reserve's broad dollar index.
 *
 * That is a real observation with a real date, and it is worth having. It is
 * also emphatically **not a live price**, and everything here is arranged so
 * that nothing downstream can mistake it for one:
 *
 *  - Quality is always `eod`. There is no code path that produces `live`.
 *  - `asOf` is the date FRED reports for the observation, never today's date
 *    and never the retrieval time.
 *  - No session is attached. A London gold fixing does not happen inside a
 *    Nasdaq session, and `describeSession` would answer that question
 *    confidently and wrongly.
 *  - No volume, no bid, no ask, no intraday range. FRED publishes one number a
 *    day and this adapter reports exactly that number.
 *
 * **On the publication lag.** FRED posts a day's close on the following
 * business morning, so during Monday's session the newest S&P observation is
 * Friday's close. The change shown is therefore Friday-against-Thursday: a true
 * statement about a completed session, not a stale statement about today. The
 * provenance note says so in as many words, because a reader who assumes
 * otherwise has been misled by us rather than by the data.
 */

import type { Bar, PriceSeries, Quote, QuoteWithSpark, Timeframe } from '../../domain/types.ts'
import type { Provenance } from '../../domain/provenance.ts'
import { describe, type InstrumentDefinition } from '../../domain/instruments.ts'
import { ProviderError, type HealthReport, type ProviderIdentity } from '../types.ts'
import { fetchJson } from './http.ts'

const BASE = 'https://api.stlouisfed.org/fred'

export const FRED_MARKET_PROVIDER_NAME = 'FRED — Federal Reserve Bank of St. Louis'

export const FRED_MARKET_IDENTITY: ProviderIdentity = {
  id: 'fred-market',
  name: FRED_MARKET_PROVIDER_NAME,
  isDemo: false,
  attribution: 'Data retrieved from FRED®, Federal Reserve Bank of St. Louis.',
  termsUrl: 'https://fred.stlouisfed.org/legal/',
}

/**
 * Who actually produces each series, as opposed to who redistributes it.
 *
 * FRED is the pipe. Attributing the S&P 500 to the Federal Reserve Bank of St.
 * Louis would be wrong in a way that matters: the index is S&P Dow Jones
 * Indices' product, and the provenance chip names the originator.
 */
export const SERIES_ATTRIBUTION: Record<string, string> = {
  SP500: 'S&P Dow Jones Indices LLC',
  DJIA: 'S&P Dow Jones Indices LLC',
  NASDAQ100: 'Nasdaq OMX Group',
  NASDAQCOM: 'Nasdaq OMX Group',
  VIXCLS: 'CBOE',
  DCOILWTICO: 'U.S. Energy Information Administration',
  DTWEXBGS: 'Board of Governors of the Federal Reserve System',
}

/**
 * Series this adapter used to carry and no longer can.
 *
 * Kept as a record rather than deleted, because the useful fact is not that the
 * identifier is absent from a table — it is *why*, and that a future reader
 * should not add it back. FRED answers HTTP 400 for a series id it does not
 * hold, which is what live verification caught.
 */
export const WITHDRAWN_SERIES: Record<string, string> = {
  GOLDPMGBD228NLBM:
    'LBMA Gold Price PM. ICE Benchmark Administration withdrew its data from FRED — the daily series in January 2022, the remaining history in March 2025. FRED returns HTTP 400 for it. No FRED series replaces it at daily frequency.',
  GOLDAMGBD228NLBM: 'LBMA Gold Price AM. Withdrawn alongside the PM auction series.',
  RU2000PR:
    'Russell 2000. FTSE Russell withdrew all 36 Russell series from FRED on 4 October 2019.',
}

/**
 * Series whose history FRED may only redistribute for a limited window.
 *
 * S&P Dow Jones licenses FRED to carry ten years of daily history and no more.
 * A `MAX` chart of the S&P therefore reaches back ten years, not to 1957, and
 * the chart says so rather than leaving a reader to conclude the index began
 * in 2016.
 */
export const HISTORY_LIMIT_YEARS: Record<string, number> = {
  SP500: 10,
  DJIA: 10,
  NASDAQ100: 10,
  NASDAQCOM: 10,
}

interface FredObservationResponse {
  observations: Array<{ date: string; value: string }>
}

export interface DailyObservation {
  /** The date FRED reports, `YYYY-MM-DD`. */
  date: string
  value: number
}

// -----------------------------------------------------------------------------
// Pure helpers — exported so every rule below is testable without a network.
// -----------------------------------------------------------------------------

/** FRED marks a missing observation with a single period. */
export function parseObservations(response: FredObservationResponse): DailyObservation[] {
  return response.observations
    .filter((o) => o.value !== '.' && o.value !== '')
    .map((o) => ({ date: o.date, value: Number(o.value) }))
    .filter((o) => Number.isFinite(o.value))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * A reported date becomes an instant.
 *
 * FRED dates an observation by the day it describes, with no time. Placing it
 * at 21:00 UTC — the US equity close — is a deliberate approximation, and the
 * only one in this file: it keeps ordering correct against intraday data
 * without implying a precision the source does not have. The provenance note
 * carries the reported date itself, which is the fact.
 */
export function observationInstant(date: string): string {
  return `${date}T21:00:00Z`
}

/**
 * How many days back to ask for, per timeframe.
 *
 * Generous relative to the window, because these are business-day series: a
 * month of calendar days is about 21 observations, and holidays thin that
 * further. The extra observations also supply the prior close the change is
 * measured against.
 */
export const LOOKBACK_DAYS: Record<Timeframe, number> = {
  '1D': 14,
  '5D': 21,
  '1M': 45,
  '6M': 200,
  YTD: 400,
  '1Y': 400,
  '5Y': 1900,
  MAX: 3700,
}

/** The window a timeframe actually displays, measured back from the last bar. */
export function windowStart(timeframe: Timeframe, lastDate: string): string {
  const last = new Date(`${lastDate}T00:00:00Z`)
  const back = (days: number): string =>
    new Date(last.getTime() - days * 86_400_000).toISOString().slice(0, 10)

  switch (timeframe) {
    case '1D':
    case '5D':
      return back(9)
    case '1M':
      return back(31)
    case '6M':
      return back(184)
    case 'YTD':
      return `${last.getUTCFullYear()}-01-01`
    case '1Y':
      return back(365)
    case '5Y':
      return back(1826)
    case 'MAX':
      return '1900-01-01'
  }
}

/**
 * Provenance for one daily observation.
 *
 * Always `eod`, always dated by the observation rather than the request, and
 * always naming the originating agency rather than FRED alone.
 */
export function referenceProvenance(
  definition: InstrumentDefinition,
  seriesId: string,
  observation: DailyObservation,
  retrievedAt: string,
  extra?: { note?: string },
): Provenance {
  const agency = SERIES_ATTRIBUTION[seriesId] ?? 'Federal Reserve Bank of St. Louis'
  const limit = HISTORY_LIMIT_YEARS[seriesId]

  const notes = [
    `Published daily close for ${observation.date}, as reported by ${agency} and redistributed by FRED. Not an intraday price: FRED posts a session's close on the following business morning, so during a live session this is the previous close.`,
    extra?.note,
    limit
      ? `Licensing limits FRED to ${limit} years of daily history for this series, so charts do not reach further back.`
      : undefined,
  ].filter((n): n is string => Boolean(n))

  return {
    provider: FRED_MARKET_PROVIDER_NAME,
    source: `${seriesId} — ${definition.name} (${agency})`,
    sourceUrl: `https://fred.stlouisfed.org/series/${seriesId}`,
    retrievedAt,
    asOf: observationInstant(observation.date),
    quality: 'eod',
    // Deliberately no `session` and no `feed`. This did not come from an
    // exchange feed and does not sit inside a US equity session.
    note: notes.join(' '),
  }
}

/**
 * Two consecutive observations become a quote.
 *
 * Returns null rather than a change of zero when there is no prior observation:
 * zero is a claim, and it would be the wrong one.
 */
export function toQuote(
  definition: InstrumentDefinition,
  seriesId: string,
  observations: readonly DailyObservation[],
  retrievedAt: string,
): Quote | null {
  const latest = observations[observations.length - 1]
  const prior = observations[observations.length - 2]
  if (!latest || !prior || prior.value === 0) return null

  const change = latest.value - prior.value

  return {
    symbol: definition.symbol,
    last: latest.value,
    change: round(change, 4),
    changePct: round((change / prior.value) * 100, 2),
    previousClose: prior.value,
    currency: definition.currency,
    // No open/high/low/volume: FRED publishes one number a day. Inventing an
    // intraday range from a daily close is exactly the kind of plausible
    // fabrication this codebase exists to refuse.
    provenance: referenceProvenance(definition, seriesId, latest, retrievedAt, {
      note: `Change is against the prior published observation, ${prior.date}.`,
    }),
  }
}

/** Daily observations become bars. A daily close has no true OHLC. */
export function toBars(observations: readonly DailyObservation[]): Bar[] {
  return observations.map((o) => ({
    t: Date.parse(observationInstant(o.date)),
    o: o.value,
    h: o.value,
    l: o.value,
    c: o.value,
  }))
}

const round = (value: number, places: number): number => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

// -----------------------------------------------------------------------------

/**
 * The adapter.
 *
 * Not a `MarketDataProvider` — it answers for a named set of instruments rather
 * than for the market, and the router composes it with the others. Giving it
 * the full interface would invite someone to ask it for movers or breadth,
 * which it has no business answering.
 */
export class FredMarketProvider {
  readonly identity = FRED_MARKET_IDENTITY

  private readonly apiKey: string
  /** In-flight requests by URL, so concurrent panels share one round trip. */
  private readonly inFlight = new Map<string, Promise<DailyObservation[]>>()

  constructor(apiKey: string) {
    if (!apiKey) {
      throw new ProviderError({
        code: 'missing_credentials',
        message: 'FRED_API_KEY is not set.',
        provider: FRED_MARKET_PROVIDER_NAME,
        impact: 'Index levels, volatility and reference prices fall back to the demo engine.',
        retryable: false,
      })
    }
    this.apiKey = apiKey
  }

  async health(): Promise<HealthReport> {
    try {
      await this.observations('SP500', 5)
      return { ok: true, checkedAt: new Date().toISOString() }
    } catch (err) {
      return {
        ok: false,
        checkedAt: new Date().toISOString(),
        message: err instanceof Error ? err.message : String(err),
      }
    }
  }

  /** Quotes for symbols the registry routes here. One request per symbol. */
  async quotes(symbols: readonly string[]): Promise<Quote[]> {
    const retrievedAt = new Date().toISOString()
    const settled = await Promise.allSettled(
      symbols.map(async (symbol) => {
        const definition = describe(symbol)
        if (!definition?.providerSymbol) return null
        const observations = await this.observations(definition.providerSymbol, 8)
        return toQuote(definition, definition.providerSymbol, observations, retrievedAt)
      }),
    )
    return settled.flatMap((r) => (r.status === 'fulfilled' && r.value !== null ? [r.value] : []))
  }

  /** Quotes plus a spark. The spark is the recent daily closes — no synthesis. */
  async strip(symbols: readonly string[]): Promise<QuoteWithSpark[]> {
    const retrievedAt = new Date().toISOString()
    const settled = await Promise.allSettled(
      symbols.map(async (symbol) => {
        const definition = describe(symbol)
        if (!definition?.providerSymbol) return null
        const observations = await this.observations(definition.providerSymbol, 45)
        const quote = toQuote(definition, definition.providerSymbol, observations, retrievedAt)
        if (!quote) return null
        return { ...quote, spark: observations.slice(-30).map((o) => o.value) }
      }),
    )
    return settled.flatMap((r) => (r.status === 'fulfilled' && r.value !== null ? [r.value] : []))
  }

  async series(symbol: string, timeframe: Timeframe): Promise<PriceSeries> {
    const definition = describe(symbol)
    if (!definition?.providerSymbol) {
      throw new ProviderError({
        code: 'unsupported',
        message: `${symbol} is not a FRED-routed instrument.`,
        provider: FRED_MARKET_PROVIDER_NAME,
        retryable: false,
      })
    }

    const retrievedAt = new Date().toISOString()
    const seriesId = definition.providerSymbol
    const all = await this.observations(seriesId, LOOKBACK_DAYS[timeframe])

    const last = all[all.length - 1]
    if (!last) {
      throw new ProviderError({
        code: 'no_observations',
        message: `FRED returned no observations for ${seriesId}.`,
        provider: FRED_MARKET_PROVIDER_NAME,
        impact: 'This chart cannot be drawn.',
        retryable: false,
      })
    }

    const from = windowStart(timeframe, last.date)
    const windowed = all.filter((o) => o.date >= from)
    const priorClose = all.filter((o) => o.date < from).at(-1)?.value

    return {
      symbol: definition.symbol,
      timeframe,
      bars: toBars(windowed),
      ...(priorClose !== undefined ? { baseline: priorClose } : {}),
      provenance: referenceProvenance(definition, seriesId, last, retrievedAt, {
        note: `${windowed.length} daily observations.`,
      }),
    }
  }

  /**
   * Observations for one series, newest last.
   *
   * Coalesced by URL: the ribbon, the index panel and a chart can all want the
   * S&P within one tick, and FRED should see one request.
   */
  private async observations(seriesId: string, limit: number): Promise<DailyObservation[]> {
    const url = new URL(`${BASE}/series/observations`)
    url.searchParams.set('series_id', seriesId)
    url.searchParams.set('api_key', this.apiKey)
    url.searchParams.set('file_type', 'json')
    url.searchParams.set('sort_order', 'desc')
    url.searchParams.set('limit', String(limit))

    const key = `${seriesId}:${limit}`
    const pending = this.inFlight.get(key)
    if (pending) return pending

    const promise = (async () => {
      const response = await fetchJson<FredObservationResponse>(url.toString(), {
        provider: FRED_MARKET_PROVIDER_NAME,
        impact: 'This reference price is unavailable.',
        // The key is a query parameter FRED requires. It must never reach a log
        // or a degradation message, both of which a reader can see.
        redact: [this.apiKey],
      })
      return parseObservations(response)
    })().finally(() => {
      this.inFlight.delete(key)
    })

    this.inFlight.set(key, promise)
    return promise
  }
}
