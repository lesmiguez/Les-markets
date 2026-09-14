/**
 * The Alpaca transport, against a substituted `fetch`.
 *
 * These are the cases that cannot be reached with fixtures alone, because what
 * is being tested is not the shape of an answer but the handling of a refusal:
 * a rejected credential, a rate limit, a socket that never opens, a feed the
 * subscription does not cover. Each of those has a different correct response,
 * and conflating any two of them produces a specific user-visible lie — a
 * misconfigured key reported as "market closed", a free account's normal
 * downgrade reported as an outage.
 *
 * The credential handling is tested here too, and it is the part that matters
 * most: a secret that reaches a degradation message reaches the browser, and
 * there is no taking it back.
 */

import { test, describe, afterEach } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import assert from 'node:assert/strict'

import { AlpacaClient } from '../src/providers/live/alpacaClient.ts'
import { AlpacaMarketProvider, isAlpacaEligible } from '../src/providers/live/alpaca.ts'
import { SIP_RETRY_AFTER_MS } from '../src/providers/live/alpacaFeed.ts'
import { ProviderError } from '../src/providers/types.ts'
import type { MarketDataProvider } from '../src/providers/types.ts'
import type { Quote } from '../src/domain/types.ts'

// Deliberately distinctive so a leak is unambiguous when grepping an error.
const KEY_ID = 'PKTESTKEYID0000ALPHA'
const SECRET = 'zzSECRETzzTESTVALUEzz9999'

const credentials = { keyId: KEY_ID, secretKey: SECRET }

// -----------------------------------------------------------------------------
// A scriptable fetch.

interface Call {
  url: string
  headers: Record<string, string>
}

const realFetch = globalThis.fetch
let calls: Call[] = []

type Responder = (url: string, call: number) => Response | Promise<Response>

function stubFetch(responder: Responder): void {
  calls = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const headers = (init?.headers ?? {}) as Record<string, string>
    const index = calls.length
    calls.push({ url, headers })
    return responder(url, index)
  }) as typeof fetch
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const text = (body: string, status: number): Response => new Response(body, { status })

/** A snapshot payload for one symbol, enough to parse without being realistic. */
const snapshotFor = (symbol: string) => ({
  snapshots: {
    [symbol]: {
      latestTrade: { t: '2026-06-15T19:59:00Z', p: 100, s: 100 },
      prevDailyBar: { t: '2026-06-12T04:00:00Z', o: 95, h: 99, l: 94, c: 98, v: 1 },
    },
  },
})

afterEach(() => {
  globalThis.fetch = realFetch
})

// -----------------------------------------------------------------------------

describe('credentials never leave the process', () => {
  test('both credentials are refused as missing rather than sent empty', () => {
    assert.throws(
      () => new AlpacaClient({ keyId: '', secretKey: SECRET }),
      (err: unknown) => err instanceof ProviderError && err.code === 'missing_credentials',
    )
    assert.throws(
      () => new AlpacaClient({ keyId: KEY_ID, secretKey: '' }),
      (err: unknown) => err instanceof ProviderError && err.code === 'missing_credentials',
    )
  })

  test('they travel as headers and never appear in the URL', async () => {
    stubFetch(() => json(snapshotFor('AAPL')))
    const client = new AlpacaClient(credentials)
    await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')

    const call = calls[0]
    assert.ok(call)
    assert.equal(call.headers['APCA-API-KEY-ID'], KEY_ID)
    assert.equal(call.headers['APCA-API-SECRET-KEY'], SECRET)
    assert.ok(!call.url.includes(KEY_ID), 'the key id must not be a query parameter')
    assert.ok(!call.url.includes(SECRET), 'the secret must not be a query parameter')
  })

  test('an upstream that echoes the credentials back does not get them into an error', async () => {
    // A vendor reflecting a header into its error body is not hypothetical, and
    // this message becomes the degradation reason shown in the interface.
    stubFetch(() => text(`bad request for key ${KEY_ID} secret ${SECRET}`, 400))
    const client = new AlpacaClient(credentials)

    await assert.rejects(
      () => client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.ok(!err.message.includes(KEY_ID), 'key id leaked into the error message')
        assert.ok(!err.message.includes(SECRET), 'secret leaked into the error message')
        assert.match(err.message, /redacted/i)
        return true
      },
    )
  })

  test('a network failure carrying the credentials is scrubbed too', async () => {
    stubFetch(() => {
      throw new Error(`connect ECONNREFUSED while sending ${SECRET}`)
    })
    const client = new AlpacaClient(credentials)

    await assert.rejects(
      () => client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'network')
        assert.ok(!err.message.includes(SECRET))
        return true
      },
    )
  })
})

describe('a failure is classified by what the user must do about it', () => {
  test('a rejected key is a configuration problem, named as one', async () => {
    stubFetch(() => text('{"message":"access key verification failed"}', 401))
    const client = new AlpacaClient(credentials)

    await assert.rejects(
      () => client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'bad_credentials')
        assert.match(err.message, /ALPACA_API_KEY_ID/)
        assert.equal(err.retryable, false, 'retrying a wrong key forever helps nobody')
        return true
      },
    )
  })

  test('a 403 that is not about a feed is also a credential problem', async () => {
    stubFetch(() => text('{"message":"forbidden"}', 403))
    const client = new AlpacaClient(credentials)

    await assert.rejects(
      () => client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      (err: unknown) => err instanceof ProviderError && err.code === 'bad_credentials',
    )
  })

  test('a rate limit is retryable and says the data is merely late', async () => {
    stubFetch(() => text('too many requests', 429))
    const client = new AlpacaClient(credentials)

    await assert.rejects(
      () => client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'rate_limited')
        assert.equal(err.retryable, true)
        return true
      },
    )
  })

  test('a server fault is retryable; a client fault is not', async () => {
    stubFetch(() => text('upstream unavailable', 503))
    const client = new AlpacaClient(credentials)
    await assert.rejects(
      () => client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      (err: unknown) => err instanceof ProviderError && err.code === 'http_503' && err.retryable,
    )

    stubFetch(() => text('unprocessable', 422))
    await assert.rejects(
      () => new AlpacaClient(credentials).get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      (err: unknown) => err instanceof ProviderError && err.code === 'http_422' && !err.retryable,
    )
  })

  test('an unreachable host degrades rather than crashing', async () => {
    stubFetch(() => {
      throw new TypeError('fetch failed')
    })
    const client = new AlpacaClient(credentials)

    await assert.rejects(
      () => client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'network')
        assert.match(err.impact, /cannot be refreshed/i)
        return true
      },
    )
  })
})

describe('the feed is stated on every request and downgraded only on refusal', () => {
  test('no request is ever sent without a feed', async () => {
    stubFetch(() => json(snapshotFor('AAPL')))
    const client = new AlpacaClient(credentials)
    await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')

    const call = calls[0]
    assert.ok(call)
    assert.match(call.url, /[?&]feed=/, 'an unlabelled answer cannot be caveated')
  })

  test('SIP is tried once, refused, and the fallback answer is returned', async () => {
    stubFetch((url) => {
      if (url.includes('feed=sip')) {
        return text('{"message":"subscription does not permit querying recent SIP data"}', 403)
      }
      return json(snapshotFor('AAPL'))
    })

    const client = new AlpacaClient(credentials)
    const result = await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')

    assert.equal(calls.length, 2, 'one refused SIP attempt, one IEX answer')
    assert.equal(result.feed, 'iex', 'the feed reported is the one that answered')
    assert.ok(result.data, 'the fallback answer is real data, not an error')
  })

  test('the refusal is not repeated on every subsequent request', async () => {
    stubFetch((url) =>
      url.includes('feed=sip')
        ? text('{"message":"subscription does not permit this feed"}', 403)
        : json(snapshotFor('AAPL')),
    )

    const client = new AlpacaClient(credentials)
    await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')
    await client.get('/stocks/snapshots', { symbols: 'MSFT' }, 'current')
    await client.get('/stocks/snapshots', { symbols: 'NVDA' }, 'current')

    const sipAttempts = calls.filter((c) => c.url.includes('feed=sip')).length
    assert.equal(sipAttempts, 1, 'an endpoint that has said no is not asked again')
    assert.equal(client.entitlementState.sip, false)
    assert.ok(client.entitlementState.sipDeniedAt)
  })

  test('an entitled account keeps SIP and is never downgraded', async () => {
    stubFetch(() => json(snapshotFor('AAPL')))
    const client = new AlpacaClient(credentials)

    const result = await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')
    assert.equal(result.feed, 'sip')
    assert.equal(calls.length, 1)
    assert.equal(client.entitlementState.sip, true)
  })

  test('the retry window is long enough not to be a poll', () => {
    assert.ok(
      SIP_RETRY_AFTER_MS >= 60 * 60 * 1000,
      'reprobing an entitlement more than hourly is hammering',
    )
  })

  test('history and current prices can ask for different feeds', async () => {
    stubFetch((url) =>
      url.includes('feed=sip')
        ? text('{"message":"subscription does not permit this feed"}', 403)
        : json(snapshotFor('AAPL')),
    )

    const client = new AlpacaClient(credentials)
    await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')
    calls = []
    await client.get('/stocks/bars', { symbols: 'AAPL' }, 'context')

    const call = calls[0]
    assert.ok(call)
    // A chart wants consolidated coverage more than it wants the last second.
    assert.match(call.url, /feed=delayed_sip/)
  })
})

describe('concurrent callers share one request', () => {
  test('three panels wanting the same symbol produce one round trip', async () => {
    let resolveIt: ((r: Response) => void) | undefined
    stubFetch(
      () =>
        new Promise<Response>((resolve) => {
          resolveIt = resolve
        }),
    )

    const client = new AlpacaClient(credentials)
    const all = Promise.all([
      client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
    ])

    await tick()
    assert.equal(calls.length, 1, 'the company page, the watchlist and the portfolio share one')

    resolveIt?.(json(snapshotFor('AAPL')))
    const results = await all
    assert.equal(results.length, 3)
    for (const r of results) assert.ok(r.data)
  })

  test('different symbols are not coalesced together', async () => {
    stubFetch(() => json(snapshotFor('AAPL')))
    const client = new AlpacaClient(credentials)

    await Promise.all([
      client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'),
      client.get('/stocks/snapshots', { symbols: 'MSFT' }, 'current'),
    ])
    assert.equal(calls.length, 2)
  })

  test('a completed request is not cached as one — the next poll refetches', async () => {
    stubFetch(() => json(snapshotFor('AAPL')))
    const client = new AlpacaClient(credentials)

    await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')
    await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')
    assert.equal(calls.length, 2, "coalescing is not caching; freshness is the cache layer's job")
  })

  test('a failure is not left behind to poison the next attempt', async () => {
    let first = true
    stubFetch(() => {
      if (first) {
        first = false
        return text('upstream unavailable', 503)
      }
      return json(snapshotFor('AAPL'))
    })

    const client = new AlpacaClient(credentials)
    await assert.rejects(() => client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current'))
    const second = await client.get('/stocks/snapshots', { symbols: 'AAPL' }, 'current')
    assert.ok(second.data, 'the retry succeeds rather than replaying the rejection')
  })
})

// -----------------------------------------------------------------------------
// Provider composition.

/** Records what was delegated, and answers it the way the demo engine would. */
function stubFallback(): MarketDataProvider & { delegated: string[] } {
  const delegated: string[] = []
  const demoQuote = (symbol: string): Quote => ({
    symbol,
    last: 1,
    change: 0,
    changePct: 0,
    provenance: {
      provider: 'LES Markets Demo',
      source: 'synthetic',
      retrievedAt: '2026-06-15T20:00:00Z',
      asOf: '2026-06-15T20:00:00Z',
      quality: 'demo',
    },
  })

  return {
    delegated,
    identity: { id: 'demo', name: 'LES Markets Demo', isDemo: true },
    async health() {
      return { ok: true, checkedAt: '2026-06-15T20:00:00Z' }
    },
    async quotes(symbols: readonly string[]) {
      delegated.push(`quotes:${symbols.join(',')}`)
      return symbols.map(demoQuote)
    },
    async strip(symbols: readonly string[]) {
      delegated.push(`strip:${symbols.join(',')}`)
      return symbols.map((s) => ({ ...demoQuote(s), spark: [1, 1, 1] }))
    },
    async series(symbol: string, timeframe) {
      delegated.push(`series:${symbol}`)
      return {
        symbol,
        timeframe,
        bars: [],
        provenance: demoQuote(symbol).provenance,
      }
    },
    async movers(category) {
      delegated.push(`movers:${category}`)
      return []
    },
    async sectors() {
      delegated.push('sectors')
      return []
    },
    async heatmap(level) {
      delegated.push(`heatmap:${level}`)
      return { key: 'market', label: 'Market', value: 0, changePct: 0, children: [] }
    },
    async breadth() {
      delegated.push('breadth')
      return { advancers: 0, decliners: 0, unchanged: 0, advancingWeightPct: 0 }
    },
    async status() {
      delegated.push('status')
      return {
        session: 'closed' as const,
        nextChangeAt: '2026-06-15T08:00:00Z',
        label: 'Market closed',
        provenance: demoQuote('MKT').provenance,
      }
    },
    async search(query: string) {
      delegated.push(`search:${query}`)
      return []
    },
    async resolve(symbol: string) {
      delegated.push(`resolve:${symbol}`)
      return null
    },
  }
}

describe('what the provider answers itself and what it refuses to', () => {
  test('a market-wide statistic is never computed from the watchlist', async () => {
    stubFetch(() => json(snapshotFor('AAPL')))
    const fallback = stubFallback()
    const provider = new AlpacaMarketProvider(new AlpacaClient(credentials), fallback)

    await provider.movers('gainers')
    await provider.sectors()
    await provider.heatmap('sector')
    await provider.breadth()

    assert.deepEqual(fallback.delegated, ['movers:gainers', 'sectors', 'heatmap:sector', 'breadth'])
    assert.equal(calls.length, 0, 'no Alpaca request is made for a claim about the whole market')
  })

  test('an index tile is served by the demo engine and keeps demo provenance', async () => {
    stubFetch(() => json(snapshotFor('AAPL')))
    const fallback = stubFallback()
    const provider = new AlpacaMarketProvider(new AlpacaClient(credentials), fallback)

    const [spx] = await provider.quotes(['SPX'])
    assert.ok(spx)
    assert.equal(spx.provenance.quality, 'demo', 'never an ETF wearing an index name')
    assert.equal(calls.length, 0)
  })

  test('a mixed list is split and recombined in the order asked for', async () => {
    stubFetch(() =>
      json({
        snapshots: {
          AAPL: snapshotFor('AAPL').snapshots.AAPL,
          MSFT: snapshotFor('MSFT').snapshots.MSFT,
        },
      }),
    )
    const provider = new AlpacaMarketProvider(new AlpacaClient(credentials), stubFallback())

    const quotes = await provider.quotes(['AAPL', 'SPX', 'MSFT'])
    assert.deepEqual(
      quotes.map((q) => q.symbol),
      ['AAPL', 'SPX', 'MSFT'],
    )
    assert.equal(quotes[0]?.provenance.quality !== 'demo', true, 'AAPL is a real print')
    assert.equal(quotes[1]?.provenance.quality, 'demo', 'SPX is not')
  })

  test('one failing batch does not empty the whole watchlist', async () => {
    // 150 symbols is two batches; the second fails. Letters only — a ticker
    // with a digit in it is not eligible and would never reach the wire.
    const letter = (n: number) => String.fromCharCode(65 + n)
    const symbols = Array.from(
      { length: 150 },
      (_, i) => `Z${letter(Math.floor(i / 26))}${letter(i % 26)}`,
    )
    const last = symbols[symbols.length - 1]
    stubFetch((url) => {
      if (last && url.includes(last)) return text('upstream unavailable', 503)
      return json({ snapshots: { ZAA: snapshotFor('ZAA').snapshots.ZAA } })
    })

    const provider = new AlpacaMarketProvider(new AlpacaClient(credentials), stubFallback())
    const quotes = await provider.quotes(symbols)

    assert.equal(calls.length, 2, 'batched at a hundred rather than one request per symbol')
    assert.equal(quotes.length, 1, 'the surviving batch still answers')
    assert.equal(quotes[0]?.symbol, 'ZAA')
  })

  test('a symbol Alpaca has no data for yields nothing rather than a placeholder', async () => {
    stubFetch(() => json({ snapshots: {} }))
    const provider = new AlpacaMarketProvider(new AlpacaClient(credentials), stubFallback())

    assert.deepEqual(await provider.quotes(['ZZZZ']), [])
  })

  test('the session is computed locally, so it survives the vendor being down', async () => {
    stubFetch(() => {
      throw new TypeError('fetch failed')
    })
    const provider = new AlpacaMarketProvider(new AlpacaClient(credentials), stubFallback())

    const status = await provider.status()
    assert.equal(calls.length, 0)
    assert.equal(status.provenance.quality, 'calculated')
    assert.ok(status.label.length > 0)
  })

  test('health reports a bad key as unhealthy without leaking it', async () => {
    stubFetch(() => text(`unauthorized ${SECRET}`, 401))
    const provider = new AlpacaMarketProvider(new AlpacaClient(credentials), stubFallback())

    const report = await provider.health()
    assert.equal(report.ok, false)
    assert.ok(!(report.message ?? '').includes(SECRET))
  })

  test('the eligibility guard and the delegation agree', async () => {
    // Whatever `isAlpacaEligible` refuses must be what the provider delegates;
    // a disagreement between them is how an index reaches a live request.
    stubFetch(() => json({ snapshots: {} }))
    const fallback = stubFallback()
    const provider = new AlpacaMarketProvider(new AlpacaClient(credentials), fallback)

    for (const symbol of ['SPX', 'NDX', 'DJI', 'VIX', 'CL', 'GC', 'DXY', 'US10Y']) {
      assert.equal(isAlpacaEligible(symbol), false, symbol)
    }
    await provider.quotes(['SPX', 'NDX', 'DJI', 'VIX', 'CL', 'GC', 'DXY', 'US10Y'])
    assert.equal(calls.length, 0, 'not one of them reached the wire')
    assert.equal(fallback.delegated.length, 1)
  })
})
