/**
 * Alpaca Market Data transport.
 *
 * Server-side only. The two credentials go out as request headers and must
 * never reach a browser: this module is imported by the provider registry,
 * which runs in the Node process, and `tools/build-artifact.mjs` fails the
 * build if any of these hosts appear in browser-delivered JavaScript.
 *
 * Three things this does beyond issuing requests:
 *
 *  - **It never lets the feed default.** Every request states which feed it
 *    wants, because an unlabelled answer is an answer nobody can caveat.
 *  - **It learns the account's entitlement by being refused.** There is no
 *    endpoint that reports what a subscription covers, so SIP is attempted and
 *    a 403 is recorded. After that the request is not repeated until the retry
 *    window elapses — hammering an endpoint that has already said no is both
 *    rude and pointless.
 *  - **It coalesces.** The company page, the watchlist and the portfolio can
 *    all want AAPL within the same tick. One upstream request serves all three.
 */

import { ProviderError } from '../types.ts'
import { RateLimiter, scrub } from './http.ts'
import {
  createEntitlementState,
  denySip,
  feedParam,
  preferredFeed,
  shouldReprobeSip,
  type AlpacaFeed,
  type EntitlementState,
  type FeedIntent,
} from './alpacaFeed.ts'

const BASE = 'https://data.alpaca.markets/v2'

export const ALPACA_PROVIDER_NAME = 'Alpaca Market Data'

/**
 * Alpaca's published limit on the free tier is 200 requests a minute. Running
 * at three a second leaves headroom for the burst a first paint produces
 * without ever approaching it.
 */
const REQUESTS_PER_SECOND = 3

/** How many symbols to put in one multi-symbol request. */
export const MAX_SYMBOLS_PER_REQUEST = 100

const DEFAULT_TIMEOUT_MS = 12_000

export interface AlpacaCredentials {
  keyId: string
  secretKey: string
}

/** One response, and the feed that actually produced it. */
export interface FeedResult<T> {
  data: T
  feed: AlpacaFeed
}

export class AlpacaClient {
  readonly providerName = ALPACA_PROVIDER_NAME

  private readonly credentials: AlpacaCredentials
  private readonly limiter = new RateLimiter(REQUESTS_PER_SECOND)
  private readonly entitlement: EntitlementState = createEntitlementState()
  /** In-flight requests by URL, so concurrent callers share one round trip. */
  private readonly inFlight = new Map<string, Promise<unknown>>()

  constructor(credentials: AlpacaCredentials) {
    this.credentials = credentials
    if (!credentials.keyId || !credentials.secretKey) {
      throw new ProviderError({
        code: 'missing_credentials',
        message:
          'ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY must both be set to serve live market data.',
        provider: ALPACA_PROVIDER_NAME,
        impact: 'Equity prices fall back to the demo engine.',
        retryable: false,
      })
    }
  }

  /** What the account has been shown to be entitled to, for the status page. */
  get entitlementState(): Readonly<EntitlementState> {
    return this.entitlement
  }

  /**
   * The feed this client would use for a given intent, right now.
   *
   * Exposed so Settings can say `LIVE · IEX` before any request has been made,
   * rather than leaving the reader to infer it from a figure.
   */
  feedFor(intent: FeedIntent): AlpacaFeed {
    return preferredFeed(intent, this.entitlement)
  }

  /**
   * Issue a request, choosing the feed and downgrading on refusal.
   *
   * The returned feed is the one that answered, which is not always the one
   * asked for — that difference is exactly what the caller must record on the
   * observation's provenance.
   */
  async get<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    intent: FeedIntent,
  ): Promise<FeedResult<T>> {
    let feed = preferredFeed(intent, this.entitlement)

    // A prior refusal has aged out: it costs one request to find out whether
    // the account has since been upgraded.
    if (feed !== 'sip' && shouldReprobeSip(this.entitlement)) {
      this.entitlement.sip = true
      feed = 'sip'
    }

    try {
      return { data: await this.request<T>(path, params, feed), feed }
    } catch (err) {
      if (feed === 'sip' && err instanceof ProviderError && err.code === 'entitlement') {
        // Not an error the user needs to see — it is the normal state of a free
        // account, and the fallback answer is a real one.
        denySip(this.entitlement)
        const fallback = preferredFeed(intent, this.entitlement)
        return { data: await this.request<T>(path, params, fallback), feed: fallback }
      }
      throw err
    }
  }

  private async request<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    feed: AlpacaFeed,
  ): Promise<T> {
    const url = new URL(`${BASE}${path}`)
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
    }
    url.searchParams.set('feed', feedParam(feed))

    const key = url.toString()
    const pending = this.inFlight.get(key)
    if (pending) return pending as Promise<T>

    const promise = this.fetchOnce<T>(url).finally(() => {
      this.inFlight.delete(key)
    })
    this.inFlight.set(key, promise)
    return promise
  }

  private async fetchOnce<T>(url: URL): Promise<T> {
    await this.limiter.acquire()

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)

    let response: Response
    try {
      response = await fetch(url.toString(), {
        headers: {
          'APCA-API-KEY-ID': this.credentials.keyId,
          'APCA-API-SECRET-KEY': this.credentials.secretKey,
          accept: 'application/json',
        },
        signal: controller.signal,
      })
    } catch (err) {
      // The URL carries no credential — they travel as headers — but the error
      // is scrubbed anyway, because a failure message reaches the browser as
      // the degradation reason and one leaked secret is unrecoverable.
      throw new ProviderError({
        code: 'network',
        message: scrub(
          `${ALPACA_PROVIDER_NAME} is unreachable: ${err instanceof Error ? err.message : String(err)}`,
          this.secrets,
        ),
        provider: ALPACA_PROVIDER_NAME,
        impact: 'Live prices cannot be refreshed.',
      })
    } finally {
      clearTimeout(timer)
    }

    if (!response.ok) throw await this.describeFailure(response)
    return (await response.json()) as T
  }

  /**
   * Turn a failed response into an error the rest of the application can act
   * on differently per cause.
   *
   * Each of these needs its own handling upstream: an entitlement refusal
   * downgrades the feed silently, a rate limit backs off, bad credentials are a
   * configuration problem the user must fix, and a network fault degrades to
   * the last good observation.
   */
  private async describeFailure(response: Response): Promise<ProviderError> {
    const body = await response.text().catch(() => '')
    const detail = scrub(body.slice(0, 300), this.secrets)

    if (response.status === 401 || response.status === 403) {
      // Alpaca answers both a wrong key and an unsubscribed feed in the 40x
      // range, and they are opposite problems: one is the user's to fix, the
      // other is normal and handled by falling back. The body distinguishes them.
      const isEntitlement = /subscription|not authorized|feed/i.test(body)
      if (isEntitlement && response.status === 403) {
        return new ProviderError({
          code: 'entitlement',
          message: 'This Alpaca subscription does not include the requested feed.',
          provider: ALPACA_PROVIDER_NAME,
          retryable: false,
        })
      }
      return new ProviderError({
        code: 'bad_credentials',
        message:
          'Alpaca rejected the credentials. Check ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY in .env.',
        provider: ALPACA_PROVIDER_NAME,
        impact: 'Equity prices fall back to the demo engine.',
        retryable: false,
      })
    }

    if (response.status === 429) {
      return new ProviderError({
        code: 'rate_limited',
        message: 'Alpaca rate limit reached.',
        provider: ALPACA_PROVIDER_NAME,
        impact: 'Prices will refresh on the next poll.',
        retryable: true,
      })
    }

    return new ProviderError({
      code: `http_${response.status}`,
      message: scrub(`Alpaca returned ${response.status}. ${detail}`, this.secrets),
      provider: ALPACA_PROVIDER_NAME,
      impact: 'Live prices cannot be refreshed.',
      retryable: response.status >= 500,
    })
  }

  private get secrets(): readonly string[] {
    return [this.credentials.keyId, this.credentials.secretKey]
  }
}
