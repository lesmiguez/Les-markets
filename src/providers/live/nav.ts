/**
 * Mutual fund net asset value.
 *
 * A mutual fund is not a stock with a slower ticker. It has no continuous
 * market, no bid, no ask, no intraday high, and no volume in the sense a stock
 * has one. Orders placed during the day all execute at the same price — the NAV
 * struck after the close, from the fund's own holdings. Any interface element
 * that implies otherwise is describing something that does not exist.
 *
 * So this adapter is deliberately narrow. It answers one question — what was
 * the most recent NAV, and on what date — and refuses to answer anything else.
 * There is no `series` at intraday resolution, no session, no feed, and no code
 * path that can produce `live`.
 *
 * **On the provider.** Tiingo was selected: it covers roughly 33,000 US mutual
 * funds and closed-end funds including the Fidelity index funds this was built
 * for, carries NAV history back to the 1970s in both adjusted and unadjusted
 * form, and has a free non-commercial tier. `docs/MUTUAL_FUNDS.md` records the
 * alternatives and why each was rejected.
 *
 * **On being unconfigured.** Without a key this adapter does not exist and
 * mutual funds report unavailable. That is the intended behaviour: the demo
 * engine has no mutual fund universe, and inventing a NAV for a fund the owner
 * actually holds would produce a portfolio total that is wrong by an amount
 * nobody could see.
 */

import type { PriceSeries, Quote, Timeframe } from '../../domain/types.ts'
import type { Provenance } from '../../domain/provenance.ts'
import { describe, type InstrumentDefinition } from '../../domain/instruments.ts'
import { ProviderError, type HealthReport, type ProviderIdentity } from '../types.ts'
import { RateLimiter, scrub } from './http.ts'

const BASE = 'https://api.tiingo.com/tiingo'

export const NAV_PROVIDER_NAME = 'Tiingo'

export const NAV_IDENTITY: ProviderIdentity = {
  id: 'tiingo-nav',
  name: NAV_PROVIDER_NAME,
  isDemo: false,
  attribution: 'Mutual fund NAV data provided by Tiingo.',
  termsUrl: 'https://www.tiingo.com/about/terms',
}

/**
 * Tiingo's free tier is metered in requests per hour rather than per second,
 * and the published ceiling has moved more than once. One request a second is
 * far below any of the figures it has carried, and a NAV that changes once a
 * day does not reward going faster.
 */
const REQUESTS_PER_SECOND = 1

const DEFAULT_TIMEOUT_MS = 12_000

/** Trading days to request for a timeframe. NAV history is one point per day. */
export const NAV_LOOKBACK_DAYS: Record<Timeframe, number> = {
  '1D': 10,
  '5D': 12,
  '1M': 40,
  '6M': 190,
  YTD: 400,
  '1Y': 380,
  '5Y': 1850,
  MAX: 7300,
}

/** One row of Tiingo's end-of-day response. */
export interface TiingoDailyRow {
  date: string
  close?: number
  adjClose?: number
  open?: number
  high?: number
  low?: number
  volume?: number
}

export interface NavObservation {
  /** The date the NAV was struck, `YYYY-MM-DD`. */
  date: string
  nav: number
}

// -----------------------------------------------------------------------------
// Pure helpers
// -----------------------------------------------------------------------------

/**
 * Tiingo rows become NAV observations.
 *
 * The unadjusted close is the NAV as struck and published that day, and that is
 * what a fund's own statement and a brokerage account will show. `adjClose`
 * back-adjusts history for distributions, which is right for computing a return
 * and wrong for displaying "the NAV on Tuesday" — so it is deliberately not
 * used here.
 *
 * `open`, `high`, `low` and `volume` are discarded rather than mapped. Tiingo
 * populates them for funds, but for a once-daily NAV they are an artefact of a
 * shared schema, not four facts about the fund's day.
 */
export function parseNav(rows: readonly TiingoDailyRow[]): NavObservation[] {
  return rows
    .filter((r) => typeof r.close === 'number' && Number.isFinite(r.close) && Boolean(r.date))
    .map((r) => ({ date: String(r.date).slice(0, 10), nav: r.close as number }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * Provenance for one NAV.
 *
 * Always `eod`, because that is what a NAV is. No `feed` and no `session`: a
 * fund does not trade on a venue, and `LIVE · IEX` beside a mutual fund would
 * be false twice over.
 */
export function navProvenance(
  definition: InstrumentDefinition,
  observation: NavObservation,
  retrievedAt: string,
  extra?: { note?: string },
): Provenance {
  const notes = [
    `Net asset value struck after the close on ${observation.date}. A mutual fund is priced once per business day; it has no intraday price, no bid or ask, and no trading volume.`,
    extra?.note,
  ].filter((n): n is string => Boolean(n))

  return {
    provider: NAV_PROVIDER_NAME,
    source: `${definition.symbol} — net asset value`,
    sourceUrl: `https://www.tiingo.com/${encodeURIComponent(definition.symbol.toLowerCase())}`,
    retrievedAt,
    asOf: `${observation.date}T21:00:00Z`,
    quality: 'eod',
    note: notes.join(' '),
  }
}

/**
 * Two NAVs become a quote.
 *
 * Only `last`, `change` and `previousClose` are populated. A mutual fund quote
 * with a `dayRange` or a `volume` would be inventing an intraday life the
 * instrument does not have, and every consumer treats a missing field as
 * "unavailable" rather than filling it in.
 */
export function toNavQuote(
  definition: InstrumentDefinition,
  observations: readonly NavObservation[],
  retrievedAt: string,
): Quote | null {
  const latest = observations[observations.length - 1]
  const prior = observations[observations.length - 2]
  if (!latest || !prior || prior.nav === 0) return null

  const change = latest.nav - prior.nav

  return {
    symbol: definition.symbol,
    last: latest.nav,
    change: round(change, 4),
    changePct: round((change / prior.nav) * 100, 2),
    previousClose: prior.nav,
    currency: definition.currency,
    provenance: navProvenance(definition, latest, retrievedAt, {
      note: `Change is against the previous NAV, ${prior.date}.`,
    }),
  }
}

const round = (value: number, places: number): number => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

// -----------------------------------------------------------------------------

export class NavProvider {
  readonly identity = NAV_IDENTITY

  private readonly apiKey: string
  private readonly limiter = new RateLimiter(REQUESTS_PER_SECOND)
  private readonly inFlight = new Map<string, Promise<NavObservation[]>>()

  constructor(apiKey: string) {
    if (!apiKey) {
      throw new ProviderError({
        code: 'missing_credentials',
        message: 'TIINGO_API_KEY is not set, so mutual fund NAV cannot be served.',
        provider: NAV_PROVIDER_NAME,
        impact: 'Mutual funds report no price rather than a fabricated one.',
        retryable: false,
      })
    }
    this.apiKey = apiKey
  }

  async health(): Promise<HealthReport> {
    try {
      // A Fidelity index fund: large, long-established, and certain to exist.
      await this.history('FXAIX', 5)
      return { ok: true, checkedAt: new Date().toISOString() }
    } catch (err) {
      return {
        ok: false,
        checkedAt: new Date().toISOString(),
        message: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async quotes(symbols: readonly string[]): Promise<Quote[]> {
    const retrievedAt = new Date().toISOString()
    const settled = await Promise.allSettled(
      symbols.map(async (symbol) => {
        const definition = describe(symbol)
        if (!definition) return null
        // Eight days covers a long holiday weekend and still finds a prior NAV.
        const observations = await this.history(definition.symbol, 8)
        return toNavQuote(definition, observations, retrievedAt)
      }),
    )
    return settled.flatMap((r) => (r.status === 'fulfilled' && r.value !== null ? [r.value] : []))
  }

  /**
   * A NAV history.
   *
   * Intraday timeframes collapse to the same thing a daily one produces, and
   * deliberately so: there is no five-minute NAV to draw, and interpolating one
   * between two daily points would be drawing a line through data that does not
   * exist. `1D` therefore yields the most recent handful of daily NAVs, and the
   * chart is honest about being a step rather than a tick.
   */
  async series(symbol: string, timeframe: Timeframe): Promise<PriceSeries> {
    const definition = describe(symbol)
    if (!definition) {
      throw new ProviderError({
        code: 'unsupported',
        message: `${symbol} is not a recognised mutual fund.`,
        provider: NAV_PROVIDER_NAME,
        retryable: false,
      })
    }

    const retrievedAt = new Date().toISOString()
    const observations = await this.history(definition.symbol, NAV_LOOKBACK_DAYS[timeframe])
    const latest = observations[observations.length - 1]
    if (!latest) {
      throw new ProviderError({
        code: 'no_observations',
        message: `No NAV history was returned for ${definition.symbol}.`,
        provider: NAV_PROVIDER_NAME,
        impact: 'This chart cannot be drawn.',
        retryable: false,
      })
    }

    return {
      symbol: definition.symbol,
      timeframe,
      bars: observations.map((o) => ({
        t: Date.parse(`${o.date}T21:00:00Z`),
        o: o.nav,
        h: o.nav,
        l: o.nav,
        c: o.nav,
      })),
      provenance: navProvenance(definition, latest, retrievedAt, {
        note: `${observations.length} daily NAV observations. Each bar is one day's NAV, not an intraday range.`,
      }),
    }
  }

  private async history(symbol: string, days: number): Promise<NavObservation[]> {
    const key = `${symbol}:${days}`
    const pending = this.inFlight.get(key)
    if (pending) return pending

    const promise = this.fetchHistory(symbol, days).finally(() => {
      this.inFlight.delete(key)
    })
    this.inFlight.set(key, promise)
    return promise
  }

  private async fetchHistory(symbol: string, days: number): Promise<NavObservation[]> {
    await this.limiter.acquire()

    // Calendar days, padded for weekends and holidays: a request for eight
    // trading days that asked for eight calendar days would come back short
    // over a long weekend.
    const start = new Date(Date.now() - Math.ceil(days * 1.6) * 86_400_000)
      .toISOString()
      .slice(0, 10)

    const url = new URL(`${BASE}/daily/${encodeURIComponent(symbol.toLowerCase())}/prices`)
    url.searchParams.set('startDate', start)
    url.searchParams.set('format', 'json')

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)

    let response: Response
    try {
      response = await fetch(url.toString(), {
        // The token travels as a header, never as the `token=` query parameter
        // Tiingo also accepts — a URL reaches logs, error messages and the
        // browser's network panel in ways a header does not.
        headers: {
          authorization: `Token ${this.apiKey}`,
          accept: 'application/json',
        },
        signal: controller.signal,
      })
    } catch (err) {
      throw new ProviderError({
        code: 'network',
        message: scrub(
          `${NAV_PROVIDER_NAME} is unreachable: ${err instanceof Error ? err.message : String(err)}`,
          [this.apiKey],
        ),
        provider: NAV_PROVIDER_NAME,
        impact: 'Mutual fund NAV cannot be refreshed.',
      })
    } finally {
      clearTimeout(timer)
    }

    if (!response.ok) throw await this.describeFailure(response, symbol)
    return parseNav((await response.json()) as TiingoDailyRow[])
  }

  /**
   * A failed response becomes an error the registry can act on.
   *
   * The distinction that matters is between "your key is wrong" — which the
   * owner must fix — and "this fund is not covered", which is a fact about the
   * symbol and not a fault. Reporting the second as an outage would send
   * someone looking for a problem in their configuration.
   */
  private async describeFailure(response: Response, symbol: string): Promise<ProviderError> {
    const body = scrub((await response.text().catch(() => '')).slice(0, 300), [this.apiKey])

    if (response.status === 401 || response.status === 403) {
      return new ProviderError({
        code: 'bad_credentials',
        message: 'Tiingo rejected the credentials. Check TIINGO_API_KEY in .env.',
        provider: NAV_PROVIDER_NAME,
        impact: 'Mutual funds report no price rather than a fabricated one.',
        retryable: false,
      })
    }

    if (response.status === 404) {
      return new ProviderError({
        code: 'not_covered',
        message: `${symbol.toUpperCase()} is not in Tiingo's mutual fund coverage.`,
        provider: NAV_PROVIDER_NAME,
        impact: 'This fund shows no NAV rather than an estimated one.',
        retryable: false,
      })
    }

    if (response.status === 429) {
      return new ProviderError({
        code: 'rate_limited',
        message:
          "Tiingo's request allowance is exhausted. NAV updates once a day, so the cached value remains correct.",
        provider: NAV_PROVIDER_NAME,
        impact: 'The last retrieved NAV is served until the allowance resets.',
        retryable: true,
      })
    }

    return new ProviderError({
      code: `http_${response.status}`,
      message: scrub(`Tiingo returned ${response.status}. ${body}`, [this.apiKey]),
      provider: NAV_PROVIDER_NAME,
      impact: 'Mutual fund NAV cannot be refreshed.',
      retryable: response.status >= 500,
    })
  }
}
