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
 * **On the provider.** Tiingo, live-verified on 2026-09-14 against production:
 * FXAIX, FSKAX and FZROX all returned real EOD NAVs on the free tier. That
 * confirms those three symbols on that account — not every Fidelity fund, which
 * is why routing goes through the provider abstraction rather than assuming
 * coverage. A fund Tiingo does not carry reports no NAV and says why.
 * `docs/MUTUAL_FUNDS.md` records the alternatives and why each was rejected.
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
// Failure classification
// -----------------------------------------------------------------------------

/**
 * What Tiingo said, as opposed to what we inferred from the status code.
 *
 * Tiingo returns its explanation in a JSON `detail`, `message` or `error`
 * field, and that sentence is usually the whole answer. Discarding it — which
 * this adapter originally did — turns every diagnosis into guesswork.
 */
export function explain(body: string): string {
  try {
    const parsed = JSON.parse(body) as { detail?: unknown; message?: unknown; error?: unknown }
    const said = parsed.detail ?? parsed.message ?? parsed.error
    if (typeof said === 'string' && said.trim().length > 0) return said.trim()
  } catch {
    // Not JSON. The raw text is still better than nothing.
  }
  return body.trim()
}

export type FailureKind =
  | 'bad_credentials'
  | 'not_permitted'
  | 'not_covered'
  | 'rate_limited'
  | 'unclassified'

/**
 * Signals in an upstream message, in the order they are trusted.
 *
 * Order is the whole design. A message saying "invalid token" is a credential
 * problem whatever status it arrives under, and must not be read as an
 * entitlement problem merely because it happens to mention access. Reading
 * them the other way round is the defect this exists to prevent.
 *
 * Deliberately a handful of broad signals rather than exact strings: a vendor
 * rewording "Invalid token." to "The supplied token is invalid" should not
 * silently reclassify the failure. Anything unrecognised falls through to the
 * status code, which is the safe default.
 */
const SIGNALS: ReadonlyArray<{ kind: FailureKind; patterns: readonly RegExp[] }> = [
  {
    // The owner's key is wrong, missing or expired. They must fix it.
    kind: 'bad_credentials',
    patterns: [
      /\b(invalid|bad|missing|expired|incorrect|malformed)\b[^.]{0,30}\b(api[\s-]?key|token|credential)/i,
      /\b(api[\s-]?key|token|credential)\b[^.]{0,30}\b(invalid|not valid|expired|missing|incorrect|required)/i,
      /authentication failed/i,
      /not authenticated/i,
    ],
  },
  {
    // The key is fine; this request is outside what the plan covers.
    kind: 'not_permitted',
    patterns: [
      /permission/i,
      /not permitted/i,
      /\bentitle/i,
      /subscription/i,
      /\bplan\b/i,
      /upgrade/i,
      /\bpaid\b/i,
      /exceeded your.{0,30}\blimit\b/i,
    ],
  },
  {
    // A fact about the symbol, not a fault in the configuration.
    kind: 'not_covered',
    patterns: [
      /not found/i,
      /unknown (ticker|symbol)/i,
      /no such (ticker|symbol)/i,
      /unsupported ticker/i,
    ],
  },
  {
    kind: 'rate_limited',
    patterns: [/rate limit/i, /too many requests/i, /throttl/i],
  },
]

/**
 * Decide what a failed request actually means.
 *
 * Upstream meaning wins where it is unambiguous; the status code decides
 * everything else. The case that forced this: Tiingo answers a bad token with
 * `403 {"detail":"Invalid token."}`, and classifying by status alone reported a
 * wrong key as a plan limitation — sending the owner to check an entitlement
 * that was never the problem.
 */
export function classifyFailure(status: number, message: string): FailureKind {
  const said = message.trim()

  if (said.length > 0) {
    for (const { kind, patterns } of SIGNALS) {
      if (patterns.some((p) => p.test(said))) return kind
    }
  }

  // Nothing recognisable was said. Fall back to what the status implies, which
  // is the reading that was correct before the body was available.
  if (status === 401) return 'bad_credentials'
  if (status === 403) return 'not_permitted'
  if (status === 404) return 'not_covered'
  if (status === 429) return 'rate_limited'
  return 'unclassified'
}

// -----------------------------------------------------------------------------

export class NavProvider {
  readonly identity = NAV_IDENTITY

  private readonly apiKey: string
  private readonly limiter = new RateLimiter(REQUESTS_PER_SECOND)
  private readonly inFlight = new Map<string, Promise<NavObservation[]>>()
  /**
   * Why each fund last failed.
   *
   * `quotes` settles its symbols independently so one uncovered fund does not
   * empty a watchlist — which is right, and which used to mean the reason was
   * discarded along with the rejection. A row that shows no NAV has to be able
   * to say why, and "none of them returned a NAV" is not a diagnosis.
   */
  private readonly failures = new Map<string, string>()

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

  /** Why this fund has no NAV, if it was asked for and refused. */
  lastFailure(symbol: string): string | undefined {
    return this.failures.get(symbol.toUpperCase())
  }

  async quotes(symbols: readonly string[]): Promise<Quote[]> {
    const retrievedAt = new Date().toISOString()
    const settled = await Promise.all(
      symbols.map(async (symbol) => {
        const definition = describe(symbol)
        if (!definition) return null
        try {
          // Eight days covers a long holiday weekend and still finds a prior NAV.
          const observations = await this.history(definition.symbol, 8)
          this.failures.delete(definition.symbol)
          return toNavQuote(definition, observations, retrievedAt)
        } catch (err) {
          this.failures.set(definition.symbol, err instanceof Error ? err.message : String(err))
          return null
        }
      }),
    )
    return settled.filter((q): q is Quote => q !== null)
  }

  /**
   * One fund, with nothing swallowed.
   *
   * `quotes` is deliberately forgiving because a watchlist should survive one
   * bad symbol. Diagnosis needs the opposite: the exact status, and Tiingo's
   * own sentence about it. This is what `npm run verify:live` calls, and it is
   * the only path that lets an owner find out whether a fund is uncovered,
   * outside their plan, or merely absent from the window.
   */
  async probe(symbol: string): Promise<{ quote: Quote; observations: number }> {
    const definition = describe(symbol)
    if (!definition) {
      throw new ProviderError({
        code: 'unsupported',
        message: `${symbol} is not a symbol LES Markets classifies as a mutual fund.`,
        provider: NAV_PROVIDER_NAME,
        retryable: false,
      })
    }

    const retrievedAt = new Date().toISOString()
    const observations = await this.history(definition.symbol, 8)
    const quote = toNavQuote(definition, observations, retrievedAt)
    if (!quote) {
      throw new ProviderError({
        code: 'single_observation',
        message: `Tiingo returned only ${observations.length} NAV row(s) for ${definition.symbol}; a change needs two.`,
        provider: NAV_PROVIDER_NAME,
        impact: 'This fund shows no NAV rather than a change of zero.',
        retryable: false,
      })
    }
    return { quote, observations: observations.length }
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
    // over a long weekend. The padding is generous because the cost of asking
    // for too much is a few extra rows, and the cost of asking for too little
    // is an empty response that looks like missing coverage.
    const startDate = new Date(Date.now() - Math.ceil(days * 2) * 86_400_000)
      .toISOString()
      .slice(0, 10)

    const url = new URL(`${BASE}/daily/${encodeURIComponent(symbol.toLowerCase())}/prices`)
    url.searchParams.set('startDate', startDate)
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

    const observations = parseNav((await response.json()) as TiingoDailyRow[])

    // An empty 200 is its own failure, and used to be invisible: the array
    // parsed to nothing, the quote came back null, and the fund simply vanished
    // from the watchlist with no error anywhere. Tiingo answers this way for a
    // ticker it recognises but holds no rows for in the window — which is a
    // different problem from a 404, and the two need telling apart.
    if (observations.length === 0) {
      throw new ProviderError({
        code: 'no_data',
        message: `Tiingo returned no NAV rows for ${symbol.toUpperCase()} since ${startDate}. The ticker was accepted, so this is a coverage or date-window problem rather than an unknown symbol.`,
        provider: NAV_PROVIDER_NAME,
        impact: 'This fund shows no NAV rather than an estimated one.',
        retryable: false,
      })
    }

    return observations
  }

  /**
   * A failed response becomes an error the registry can act on.
   *
   * The distinction that matters is between "your key is wrong" — which the
   * owner must fix — and "this fund is not covered", which is a fact about the
   * symbol and not a fault. Reporting the second as an outage would send
   * someone looking for a problem in their configuration.
   *
   * The status code alone cannot make that distinction, which live diagnosis
   * proved: Tiingo answers a *bad token* with `403 {"detail":"Invalid token."}`,
   * and this adapter called that an entitlement limit and told the owner their
   * plan was at fault. `classifyFailure` reads what Tiingo actually said and
   * lets it override the status where the meaning is unambiguous.
   */
  private async describeFailure(response: Response, symbol: string): Promise<ProviderError> {
    const raw = scrub((await response.text().catch(() => '')).slice(0, 400), [this.apiKey])
    const said = explain(raw)
    const suffix = said ? ` Tiingo said: "${said}"` : ''

    switch (classifyFailure(response.status, said)) {
      case 'bad_credentials':
        return new ProviderError({
          code: 'bad_credentials',
          message: `Tiingo rejected the credentials. Check TIINGO_API_KEY in .env.${suffix}`,
          provider: NAV_PROVIDER_NAME,
          impact: 'Mutual funds report no price rather than a fabricated one.',
          retryable: false,
        })

      case 'not_permitted':
        // Deliberately not called "bad credentials". A key that works elsewhere
        // and is refused here means the plan does not cover the request, and
        // telling the owner to check their key sends them to fix something that
        // is already correct.
        return new ProviderError({
          code: 'not_permitted',
          message: `Tiingo refused ${symbol.toUpperCase()} with ${response.status}. The key was accepted but this request is not permitted — a plan or entitlement limit rather than a wrong key.${suffix}`,
          provider: NAV_PROVIDER_NAME,
          impact: 'Mutual funds report no price rather than a fabricated one.',
          retryable: false,
        })

      case 'not_covered':
        return new ProviderError({
          code: 'not_covered',
          message: `${symbol.toUpperCase()} is not in Tiingo's coverage.${suffix}`,
          provider: NAV_PROVIDER_NAME,
          impact: 'This fund shows no NAV rather than an estimated one.',
          retryable: false,
        })

      case 'rate_limited':
        return new ProviderError({
          code: 'rate_limited',
          message: `Tiingo's request allowance is exhausted. NAV updates once a day, so the cached value remains correct.${suffix}`,
          provider: NAV_PROVIDER_NAME,
          impact: 'The last retrieved NAV is served until the allowance resets.',
          retryable: true,
        })
    }

    return new ProviderError({
      code: `http_${response.status}`,
      message: `Tiingo returned ${response.status}.${suffix || ` ${raw}`}`,
      provider: NAV_PROVIDER_NAME,
      impact: 'Mutual fund NAV cannot be refreshed.',
      retryable: response.status >= 500,
    })
  }
}
