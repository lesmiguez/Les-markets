/**
 * Provider routing.
 *
 * One question, asked many ways: can a request for an instrument ever reach a
 * provider that has no business answering it?
 *
 * The answer has to be no *structurally* rather than by convention, because the
 * wrong answers are all plausible. An equity API returns a perfectly good price
 * for `SPY`, `GLD` and `DIA`; a NAV provider would happily be asked for `AAPL`.
 * Nothing fails loudly. The only defence is that the router classifies before
 * it dispatches, and never falls through from one provider to the next.
 *
 * The stubs below record what they were asked for and answer with recognisable
 * numbers, so a misroute shows up as the wrong provider's fingerprint on a
 * quote rather than as an error.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { MarketRouter, type MarketRoutes } from '../src/providers/live/marketRouter.ts'
import type { MarketDataProvider } from '../src/providers/types.ts'
import type { Quote, YieldCurveSet } from '../src/domain/types.ts'
import type { DataQuality } from '../src/domain/provenance.ts'

// -----------------------------------------------------------------------------
// Stubs. Each stamps its own name on every quote it returns.

function quoteFrom(symbol: string, provider: string, quality: DataQuality, last: number): Quote {
  return {
    symbol,
    last,
    change: 1,
    changePct: 1,
    provenance: {
      provider,
      source: symbol,
      retrievedAt: '2026-06-15T14:00:00Z',
      asOf: '2026-06-15T13:59:00Z',
      quality,
    },
  }
}

function recorder(provider: string, quality: DataQuality, last: number) {
  const asked: string[][] = []
  return {
    asked,
    quotes: async (symbols: readonly string[]) => {
      asked.push([...symbols])
      return symbols.map((s) => quoteFrom(s, provider, quality, last))
    },
    strip: async (symbols: readonly string[]) => {
      asked.push([...symbols])
      return symbols.map((s) => ({ ...quoteFrom(s, provider, quality, last), spark: [1, 2] }))
    },
    series: async (symbol: string) => {
      asked.push([symbol])
      return {
        symbol,
        timeframe: '1M' as const,
        bars: [],
        provenance: quoteFrom(symbol, provider, quality, last).provenance,
      }
    },
    health: async () => ({ ok: true, checkedAt: '2026-06-15T14:00:00Z' }),
  }
}

function demoProvider(): MarketDataProvider & { asked: string[] } {
  const asked: string[] = []
  const demo = (symbol: string): Quote => quoteFrom(symbol, 'LES Markets Demo', 'demo', 999)

  return {
    asked,
    identity: { id: 'demo', name: 'LES Markets Demo', isDemo: true },
    async health() {
      return { ok: true, checkedAt: '2026-06-15T14:00:00Z' }
    },
    async quotes(symbols: readonly string[]) {
      asked.push(`quotes:${symbols.join(',')}`)
      return symbols.map(demo)
    },
    async strip(symbols: readonly string[]) {
      asked.push(`strip:${symbols.join(',')}`)
      return symbols.map((s) => ({ ...demo(s), spark: [1] }))
    },
    async series(symbol: string, timeframe) {
      asked.push(`series:${symbol}`)
      return { symbol, timeframe, bars: [], provenance: demo(symbol).provenance }
    },
    async movers(category) {
      asked.push(`movers:${category}`)
      return []
    },
    async sectors() {
      asked.push('sectors')
      return []
    },
    async heatmap(level) {
      asked.push(`heatmap:${level}`)
      return { key: 'm', label: 'Market', value: 0, changePct: 0, children: [] }
    },
    async breadth() {
      asked.push('breadth')
      return { advancers: 0, decliners: 0, unchanged: 0, advancingWeightPct: 0 }
    },
    async status() {
      asked.push('status')
      return {
        session: 'closed' as const,
        nextChangeAt: '2026-06-16T08:00:00Z',
        label: 'Market closed',
        provenance: demo('MKT').provenance,
      }
    },
    async search(query: string) {
      asked.push(`search:${query}`)
      return []
    },
    async resolve(symbol: string) {
      asked.push(`resolve:${symbol}`)
      return null
    },
  }
}

const CURVE: YieldCurveSet = {
  current: {
    date: '2026-06-12',
    points: [{ tenor: '10Y', years: 10, yield: 4.28 }],
    provenance: {
      provider: 'U.S. Treasury',
      source: 'curve',
      retrievedAt: '2026-06-15T14:00:00Z',
      asOf: '2026-06-12T19:30:00Z',
      quality: 'eod',
    },
  },
  comparisons: {},
}

function fullyWired(): {
  router: MarketRouter
  alpaca: ReturnType<typeof recorder>
  fred: ReturnType<typeof recorder>
  nav: ReturnType<typeof recorder>
  demo: ReturnType<typeof demoProvider>
} {
  const alpaca = recorder('Alpaca Market Data', 'live', 100)
  const fred = recorder('FRED', 'eod', 200)
  const nav = recorder('Tiingo', 'eod', 300)
  const demo = demoProvider()
  const routes = {
    alpaca,
    fred,
    nav,
    curve: async () => CURVE,
    demo,
  } as unknown as MarketRoutes
  return { router: new MarketRouter(routes), alpaca, fred, nav, demo }
}

// -----------------------------------------------------------------------------

describe('each instrument reaches exactly one provider', () => {
  test('a stock goes to the equity feed and nowhere else', async () => {
    const { router, alpaca, fred, nav, demo } = fullyWired()
    const [quote] = await router.quotes(['AAPL'])

    assert.equal(quote?.provenance.provider, 'Alpaca Market Data')
    assert.deepEqual(alpaca.asked, [['AAPL']])
    assert.equal(fred.asked.length, 0)
    assert.equal(nav.asked.length, 0)
    assert.equal(demo.asked.length, 0)
  })

  test('an index goes to FRED and never to the equity feed', async () => {
    const { router, alpaca, fred } = fullyWired()
    const [quote] = await router.quotes(['SPX'])

    assert.equal(quote?.provenance.provider, 'FRED')
    assert.equal(quote?.provenance.quality, 'eod')
    assert.deepEqual(fred.asked, [['SPX']])
    assert.equal(alpaca.asked.length, 0, 'an index must never reach an equity API')
  })

  test('a mutual fund goes to the NAV provider and never to the equity feed', async () => {
    const { router, alpaca, nav } = fullyWired()
    const [quote] = await router.quotes(['FXAIX'])

    assert.equal(quote?.provenance.provider, 'Tiingo')
    assert.deepEqual(nav.asked, [['FXAIX']])
    assert.equal(alpaca.asked.length, 0)
  })

  test('the 10-year comes from the curve, not from a market provider', async () => {
    const { router, alpaca, fred } = fullyWired()
    const [quote] = await router.quotes(['US10Y'])

    assert.equal(quote?.provenance.provider, 'U.S. Treasury')
    assert.equal(quote?.last, 4.28)
    assert.equal(alpaca.asked.length, 0)
    assert.equal(fred.asked.length, 0)
  })

  test('a tracking fund is a stock, priced as itself', async () => {
    // SPY must reach the equity feed and be returned as SPY. The failure this
    // guards is not SPY being unpriced — it is SPY being labelled "S&P 500".
    const { router, alpaca, fred } = fullyWired()
    const [quote] = await router.quotes(['SPY'])

    assert.equal(quote?.symbol, 'SPY')
    assert.equal(quote?.provenance.provider, 'Alpaca Market Data')
    assert.deepEqual(alpaca.asked, [['SPY']])
    assert.equal(fred.asked.length, 0)
  })
})

describe('there is no fallthrough between providers', () => {
  test('an unconfigured route yields nothing rather than the demo engine', async () => {
    // The mixture this guards against: a synthetic S&P 500 beside a real AAPL,
    // both rendered identically. A missing row is honest; a plausible one is not.
    const demo = demoProvider()
    const alpaca = recorder('Alpaca Market Data', 'live', 100)
    const router = new MarketRouter({ alpaca, demo } as unknown as MarketRoutes)

    const quotes = await router.quotes(['AAPL', 'SPX', 'FXAIX'])
    assert.deepEqual(
      quotes.map((q) => q.symbol),
      ['AAPL'],
    )
    assert.equal(demo.asked.length, 0, 'nothing was quietly downgraded to synthetic')
  })

  test('a provider that fails does not spill its symbols onto another', async () => {
    const failing = {
      ...recorder('FRED', 'eod', 200),
      quotes: async () => {
        throw new Error('FRED is down')
      },
    }
    const alpaca = recorder('Alpaca Market Data', 'live', 100)
    const demo = demoProvider()
    const router = new MarketRouter({
      alpaca,
      fred: failing,
      demo,
    } as unknown as MarketRoutes)

    const quotes = await router.quotes(['AAPL', 'SPX'])
    assert.deepEqual(
      quotes.map((q) => q.symbol),
      ['AAPL'],
      'the index is absent, not re-asked of the equity feed',
    )
    assert.equal(alpaca.asked.length, 1)
    assert.deepEqual(alpaca.asked[0], ['AAPL'])
  })

  test('an instrument with no legitimate source is never asked of anyone', async () => {
    const { router, alpaca, fred, nav, demo } = fullyWired()
    const quotes = await router.quotes(['RUT', 'DXY'])

    assert.deepEqual(quotes, [])
    for (const stub of [alpaca, fred, nav]) assert.equal(stub.asked.length, 0)
    assert.equal(demo.asked.length, 0)
  })

  test('an unrecognised symbol is refused rather than tried everywhere', async () => {
    const { router, alpaca, fred, nav } = fullyWired()
    assert.deepEqual(await router.quotes(['NOT A TICKER']), [])
    for (const stub of [alpaca, fred, nav]) assert.equal(stub.asked.length, 0)
  })
})

describe('a mixed list is split and recombined in the order asked for', () => {
  test('four instrument types in one request', async () => {
    const { router } = fullyWired()
    const quotes = await router.quotes(['FXAIX', 'SPX', 'AAPL', 'US10Y'])

    assert.deepEqual(
      quotes.map((q) => q.symbol),
      ['FXAIX', 'SPX', 'AAPL', 'US10Y'],
    )
    assert.deepEqual(
      quotes.map((q) => q.provenance.provider),
      ['Tiingo', 'FRED', 'Alpaca Market Data', 'U.S. Treasury'],
    )
  })

  test('each figure keeps its own quality, so the list is honestly mixed', async () => {
    const { router } = fullyWired()
    const quotes = await router.quotes(['AAPL', 'SPX', 'FXAIX'])
    assert.deepEqual(
      quotes.map((q) => q.provenance.quality),
      ['live', 'eod', 'eod'],
    )
  })

  test('an unavailable instrument leaves a gap rather than shifting the rest', async () => {
    const { router } = fullyWired()
    const quotes = await router.quotes(['SPX', 'RUT', 'AAPL'])
    assert.deepEqual(
      quotes.map((q) => q.symbol),
      ['SPX', 'AAPL'],
    )
  })

  test('the ribbon routes the same way quotes do', async () => {
    const { router, alpaca, fred } = fullyWired()
    const strip = await router.strip(['SPX', 'AAPL'])
    assert.equal(strip.length, 2)
    assert.deepEqual(fred.asked, [['SPX']])
    assert.deepEqual(alpaca.asked, [['AAPL']])
  })

  test('a NAV-priced row has no spark to draw, and gets an empty one', async () => {
    // A once-daily NAV has history but no intraday shape; the ribbon's spark is
    // a session path, and drawing one from daily points would imply ticks.
    const { router } = fullyWired()
    const [fund] = await router.strip(['FXAIX'])
    assert.deepEqual(fund?.spark, [])
  })
})

describe('history routes the same way prices do', () => {
  test('each instrument type charts from its own source', async () => {
    const { router, alpaca, fred, nav } = fullyWired()
    await router.series('AAPL', '1M')
    await router.series('SPX', '1M')
    await router.series('FXAIX', '1M')

    assert.deepEqual(alpaca.asked, [['AAPL']])
    assert.deepEqual(fred.asked, [['SPX']])
    assert.deepEqual(nav.asked, [['FXAIX']])
  })

  test('an unavailable instrument explains itself instead of drawing', async () => {
    const { router } = fullyWired()
    await assert.rejects(
      () => router.series('RUT', '1M'),
      (err: unknown) => {
        assert.ok(err instanceof Error)
        assert.match(err.message, /FTSE Russell/)
        return true
      },
    )
  })

  test('an unconfigured route says what to configure', async () => {
    const router = new MarketRouter({ demo: demoProvider() } as unknown as MarketRoutes)
    await assert.rejects(
      () => router.series('FXAIX', '1M'),
      (err: unknown) => {
        assert.ok(err instanceof Error)
        assert.match(err.message, /TIINGO_API_KEY/)
        return true
      },
    )
  })
})

describe('what the router will not compute', () => {
  test('market-wide statistics delegate wholesale and keep demo provenance', async () => {
    const { router, alpaca, fred, demo } = fullyWired()
    await router.movers('gainers')
    await router.sectors()
    await router.heatmap('sector')
    await router.breadth()

    assert.deepEqual(demo.asked, ['movers:gainers', 'sectors', 'heatmap:sector', 'breadth'])
    // No configured source covers the US market, and deriving breadth from the
    // instruments that are covered would be a different statistic under the
    // same name.
    assert.equal(alpaca.asked.length, 0)
    assert.equal(fred.asked.length, 0)
  })

  test('the session is computed locally and survives every provider being down', async () => {
    const router = new MarketRouter({ demo: demoProvider() } as unknown as MarketRoutes)
    const status = await router.status()
    assert.equal(status.provenance.quality, 'calculated')
    assert.ok(status.label.length > 0)
  })
})

describe('the router reports what it can and cannot do', () => {
  test('availability names each route and whether it is configured', () => {
    const { router } = fullyWired()
    const availability = router.availability()
    assert.equal(availability.length, 4)
    assert.ok(availability.every((a) => a.configured))
    assert.ok(availability.every((a) => a.detail.length > 10))
  })

  test('an unconfigured route is reported as such', () => {
    const router = new MarketRouter({ demo: demoProvider() } as unknown as MarketRoutes)
    assert.ok(router.availability().every((a) => !a.configured))
    assert.equal(router.has('demo'), true)
    assert.equal(router.has('unavailable'), false)
  })

  test('the two reasons a price is missing are told apart', () => {
    const router = new MarketRouter({ demo: demoProvider() } as unknown as MarketRoutes)

    // One is fixable by the owner; the other is not, and saying "unavailable"
    // for both would send someone hunting for a configuration problem that
    // does not exist.
    assert.match(router.unavailableReason('FXAIX') ?? '', /TIINGO_API_KEY/)
    assert.match(router.unavailableReason('RUT') ?? '', /FTSE Russell/)
  })

  test('a symbol that can be served has no reason to give', () => {
    const { router } = fullyWired()
    assert.equal(router.unavailableReason('AAPL'), null)
    assert.equal(router.unavailableReason('SPX'), null)
  })
})

describe('search and resolution know about non-companies', () => {
  test('an index is findable even though it is not a company', async () => {
    const { router } = fullyWired()
    const results = await router.search('S&P')
    assert.ok(results.some((i) => i.symbol === 'SPX'))
    assert.equal(results.find((i) => i.symbol === 'SPX')?.assetClass, 'index')
  })

  test('resolution returns the registry entry for a non-equity', async () => {
    const { router } = fullyWired()
    const vix = await router.resolve('VIX')
    assert.equal(vix?.assetClass, 'volatility')
    assert.match(vix?.name ?? '', /Volatility Index/)
  })

  test('an ordinary company still resolves through the company universe', async () => {
    const { router, demo } = fullyWired()
    await router.resolve('AAPL')
    assert.deepEqual(demo.asked, ['resolve:AAPL'])
  })
})
