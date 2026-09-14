/**
 * Daily reference prices and mutual fund NAV.
 *
 * These two sources have almost nothing in common except the property that
 * matters most: **neither of them is ever live**, and both are read by people
 * who are used to prices that are. An index close published this morning and a
 * NAV struck last night are both real observations and both describe a moment
 * that has passed, and every test here is ultimately about whether the
 * application can be made to claim otherwise.
 *
 * Fixtures rather than the network, deliberately. The interesting cases are a
 * gap over a holiday weekend, a series FRED has not updated yet, a fund with a
 * single observation — states that exist on particular dates and cannot be
 * summoned from a live endpoint on demand.
 */

import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import {
  HISTORY_LIMIT_YEARS,
  LOOKBACK_DAYS,
  SERIES_ATTRIBUTION,
  observationInstant,
  parseObservations,
  referenceProvenance,
  toBars,
  toQuote,
  windowStart,
  type DailyObservation,
} from '../src/providers/live/fredMarket.ts'
import {
  NAV_LOOKBACK_DAYS,
  NavProvider,
  classifyFailure,
  explain,
  navProvenance,
  parseNav,
  toNavQuote,
  type TiingoDailyRow,
} from '../src/providers/live/nav.ts'
import { definitionFor } from '../src/domain/instruments.ts'
import { provenanceLabel } from '../src/domain/provenance.ts'
import { ProviderError } from '../src/providers/types.ts'
import { tenYearQuote } from '../src/providers/live/rateQuote.ts'
import type { YieldCurveSet } from '../src/domain/types.ts'

const RETRIEVED = '2026-06-15T14:32:10Z'

const spx = definitionFor('SPX')!
// WTI rather than gold: gold's FRED series was withdrawn by ICE Benchmark
// Administration and the instrument is now `unavailable`, so it has no series
// id to build provenance from. WTI is the remaining non-equity daily fixing.
const wti = definitionFor('CL')!
const fund = definitionFor('FXAIX') ?? {
  symbol: 'FXAIX',
  displaySymbol: 'FXAIX',
  name: 'FXAIX',
  shortName: 'FXAIX',
  assetClass: 'mutual_fund' as const,
  quoteBehaviour: 'nav' as const,
  route: 'nav' as const,
  currency: 'USD',
  calendar: 'us_business_day' as const,
  decimals: 2,
  definition: 'A US open-end mutual fund.',
}

// -----------------------------------------------------------------------------

describe('FRED observations become quotes', () => {
  const observations: DailyObservation[] = [
    { date: '2026-06-10', value: 5800 },
    { date: '2026-06-11', value: 5820 },
    { date: '2026-06-12', value: 5850 },
  ]

  test('a missing observation is dropped rather than read as zero', () => {
    // FRED marks a missing value with a single period. `Number('.')` is NaN,
    // and a NaN that reached a chart would render as a gap at the origin.
    const parsed = parseObservations({
      observations: [
        { date: '2026-06-10', value: '5800' },
        { date: '2026-06-11', value: '.' },
        { date: '2026-06-12', value: '' },
        { date: '2026-06-15', value: '5850' },
      ],
    })
    assert.deepEqual(
      parsed.map((o) => o.date),
      ['2026-06-10', '2026-06-15'],
    )
  })

  test('observations come back oldest first whatever order they arrived in', () => {
    const parsed = parseObservations({
      observations: [
        { date: '2026-06-12', value: '3' },
        { date: '2026-06-10', value: '1' },
        { date: '2026-06-11', value: '2' },
      ],
    })
    assert.deepEqual(
      parsed.map((o) => o.value),
      [1, 2, 3],
    )
  })

  test('the change is against the prior published observation', () => {
    const quote = toQuote(spx, 'SP500', observations, RETRIEVED)
    assert.ok(quote)
    assert.equal(quote.last, 5850)
    assert.equal(quote.previousClose, 5820)
    assert.equal(quote.change, 30)
    assert.equal(quote.changePct, 0.52)
  })

  test('one observation yields no quote rather than a change of zero', () => {
    // Zero would be a claim that the index did not move, which is not
    // something a single observation says.
    assert.equal(toQuote(spx, 'SP500', observations.slice(-1), RETRIEVED), null)
    assert.equal(toQuote(spx, 'SP500', [], RETRIEVED), null)
  })

  test('no intraday field is invented from a daily close', () => {
    const quote = toQuote(spx, 'SP500', observations, RETRIEVED)
    assert.ok(quote)
    // FRED publishes one number a day. An open, a high, a low or a volume here
    // would be fabrication that looks exactly like data.
    assert.equal(quote.open, undefined)
    assert.equal(quote.high, undefined)
    assert.equal(quote.low, undefined)
    assert.equal(quote.volume, undefined)
    assert.equal(quote.dayRange, undefined)
  })
})

describe('a published close never claims to be live', () => {
  const latest: DailyObservation = { date: '2026-06-12', value: 5850 }

  test('the quality is EOD, and there is no path that produces live', () => {
    const p = referenceProvenance(spx, 'SP500', latest, RETRIEVED)
    assert.equal(p.quality, 'eod')
    assert.equal(provenanceLabel(p), 'EOD')
  })

  test('no market session is attached', () => {
    // A London gold auction does not happen inside a Nasdaq session, and an
    // index close is not a print on a venue. Attaching a session would put
    // "Market open" beside a number that was struck yesterday.
    assert.equal(referenceProvenance(wti, 'DCOILWTICO', latest, RETRIEVED).session, undefined)
    assert.equal(referenceProvenance(spx, 'SP500', latest, RETRIEVED).session, undefined)
  })

  test('no feed is attached, so nothing reads as LIVE · something', () => {
    const p = referenceProvenance(spx, 'SP500', latest, RETRIEVED)
    assert.equal(p.feed, undefined)
    assert.equal(p.coverage, undefined)
  })

  test('the observation is dated by FRED, not by the request', () => {
    const p = referenceProvenance(spx, 'SP500', latest, RETRIEVED)
    assert.equal(p.retrievedAt, RETRIEVED)
    assert.equal(p.asOf, observationInstant('2026-06-12'))
    assert.notEqual(p.asOf, p.retrievedAt)
    assert.ok(p.asOf < p.retrievedAt, 'a published close precedes its retrieval')
  })

  test('the note warns that this is the previous close during a live session', () => {
    const p = referenceProvenance(spx, 'SP500', latest, RETRIEVED)
    assert.match(p.note ?? '', /previous close/i)
    assert.match(p.note ?? '', /2026-06-12/)
  })

  test('the originating agency is named, not merely the redistributor', () => {
    // The S&P 500 is S&P Dow Jones Indices' product. Attributing it to the
    // Federal Reserve Bank of St. Louis would be wrong in a way that matters.
    assert.match(referenceProvenance(spx, 'SP500', latest, RETRIEVED).source, /S&P Dow Jones/)
    assert.match(
      referenceProvenance(wti, 'DCOILWTICO', latest, RETRIEVED).source,
      /Energy Information Administration/,
    )
    for (const definition of [spx, wti]) {
      assert.ok(SERIES_ATTRIBUTION[definition.providerSymbol as string])
    }
  })

  test('a licence-limited history says so rather than implying the index began then', () => {
    // S&P licenses FRED ten years of daily history. A MAX chart that stopped
    // in 2016 with no explanation would read as the index having started there.
    assert.equal(HISTORY_LIMIT_YEARS['SP500'], 10)
    assert.match(referenceProvenance(spx, 'SP500', latest, RETRIEVED).note ?? '', /10 years/)
    // The VIX carries no such limit and should not claim one.
    assert.doesNotMatch(
      referenceProvenance(definitionFor('VIX')!, 'VIXCLS', latest, RETRIEVED).note ?? '',
      /years of daily history/,
    )
  })
})

describe('reference price history', () => {
  test('every timeframe has a lookback, and it grows with the range', () => {
    assert.ok(LOOKBACK_DAYS['1D'] > 0)
    assert.ok(LOOKBACK_DAYS['1M'] < LOOKBACK_DAYS['1Y'])
    assert.ok(LOOKBACK_DAYS['1Y'] < LOOKBACK_DAYS['MAX'])
  })

  test('a lookback exceeds its window, so the prior close is available', () => {
    // 21 business days is roughly a month; asking for 31 calendar days of
    // history for a one-month window leaves nothing to anchor against.
    assert.ok(LOOKBACK_DAYS['1M'] > 31)
    assert.ok(LOOKBACK_DAYS['1Y'] > 365)
  })

  test('year to date starts in January, not twelve months back', () => {
    assert.equal(windowStart('YTD', '2026-06-12'), '2026-01-01')
  })

  test('a window is measured from the last observation, not from today', () => {
    // If FRED has not published since Friday, a five-day chart should show the
    // five days ending Friday rather than an empty week ending today.
    assert.equal(windowStart('5D', '2026-06-12'), '2026-06-03')
  })

  test('a bar from a daily close has no true high or low', () => {
    const bars = toBars([{ date: '2026-06-12', value: 5850 }])
    const bar = bars[0]
    assert.ok(bar)
    // All four equal the close: the series is a line of closes, and pretending
    // otherwise would draw candles out of a single number.
    assert.equal(bar.o, 5850)
    assert.equal(bar.h, 5850)
    assert.equal(bar.l, 5850)
    assert.equal(bar.c, 5850)
    assert.equal(bar.v, undefined)
  })
})

// -----------------------------------------------------------------------------

describe('a mutual fund is priced once a day, and says so', () => {
  const rows: TiingoDailyRow[] = [
    { date: '2026-06-11T00:00:00.000Z', close: 215.2, adjClose: 214.1, volume: 0 },
    { date: '2026-06-12T00:00:00.000Z', close: 217.35, adjClose: 216.2, volume: 0 },
  ]

  test('the NAV is the published close, not the distribution-adjusted one', () => {
    // `adjClose` back-adjusts for distributions, which is right for computing
    // a return and wrong for "what was the NAV on Friday" — the number the
    // fund itself published and a brokerage statement will show.
    const parsed = parseNav(rows)
    assert.deepEqual(
      parsed.map((o) => o.nav),
      [215.2, 217.35],
    )
  })

  test('rows with no usable close are dropped', () => {
    const parsed = parseNav([
      { date: '2026-06-11', close: 215.2 },
      { date: '2026-06-12' },
      { date: '2026-06-15', close: Number.NaN },
    ])
    assert.equal(parsed.length, 1)
  })

  test('the quote carries a NAV, a change, and nothing a fund does not have', () => {
    const quote = toNavQuote(fund, parseNav(rows), RETRIEVED)
    assert.ok(quote)
    assert.equal(quote.last, 217.35)
    assert.equal(quote.previousClose, 215.2)
    assert.equal(quote.change, 2.15)
    assert.equal(quote.changePct, 1)

    // A mutual fund has no intraday life. These are not "unknown" — they do
    // not exist, and a zero or a dash would suggest a failed fetch.
    assert.equal(quote.open, undefined)
    assert.equal(quote.high, undefined)
    assert.equal(quote.low, undefined)
    assert.equal(quote.volume, undefined)
    assert.equal(quote.dayRange, undefined)
  })

  test('one NAV yields no quote rather than a change of zero', () => {
    assert.equal(toNavQuote(fund, parseNav(rows.slice(0, 1)), RETRIEVED), null)
  })

  test('the provenance is EOD with no feed and no session', () => {
    const p = navProvenance(fund, { date: '2026-06-12', nav: 217.35 }, RETRIEVED)
    assert.equal(p.quality, 'eod')
    assert.equal(provenanceLabel(p), 'EOD')
    // `LIVE · IEX` beside a mutual fund would be false twice over: it is not
    // live, and it did not come from an exchange.
    assert.equal(p.feed, undefined)
    assert.equal(p.session, undefined)
    assert.equal(p.provider, 'Tiingo')
  })

  test('the note says the price cannot move until tonight', () => {
    const p = navProvenance(fund, { date: '2026-06-12', nav: 217.35 }, RETRIEVED)
    assert.match(p.note ?? '', /once per business day/)
    assert.match(p.note ?? '', /no bid or ask/)
    assert.match(p.note ?? '', /2026-06-12/)
  })

  test('the NAV is dated by the strike, not by retrieval', () => {
    const p = navProvenance(fund, { date: '2026-06-12', nav: 217.35 }, RETRIEVED)
    assert.equal(p.asOf, '2026-06-12T21:00:00Z')
    assert.equal(p.retrievedAt, RETRIEVED)
  })

  test('a NAV read days later is still dated when it was struck', () => {
    // A fund that has not published since Thursday, read on Monday. The NAV is
    // Thursday's, it is correct, and nothing about reading it later moves it.
    const stale = navProvenance(fund, { date: '2026-06-11', nav: 215.2 }, '2026-06-15T13:00:00Z')
    assert.equal(stale.asOf, '2026-06-11T21:00:00Z')
    assert.equal(stale.quality, 'eod')
    assert.ok(Date.parse(stale.retrievedAt) - Date.parse(stale.asOf) > 3 * 86_400_000)
  })

  test('intraday timeframes do not invent an intraday NAV', () => {
    // There is no five-minute NAV to draw. A `1D` request yields daily points,
    // not an interpolated line between two of them.
    assert.ok(NAV_LOOKBACK_DAYS['1D'] >= 2)
    assert.ok(NAV_LOOKBACK_DAYS['1D'] < NAV_LOOKBACK_DAYS['1M'])
  })

  test('a fund cannot be constructed without a key', () => {
    assert.throws(
      () => new NavProvider(''),
      (err: unknown) => err instanceof ProviderError && err.code === 'missing_credentials',
    )
  })
})

describe('the NAV transport', () => {
  const realFetch = globalThis.fetch
  const TOKEN = 'zzTIINGOzzTESTTOKENzz9999'
  let calls: Array<{ url: string; headers: Record<string, string> }> = []

  const stub = (responder: () => Response): void => {
    calls = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
      })
      return responder()
    }) as typeof fetch
  }

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  test('the token travels as a header and never appears in the URL', async () => {
    stub(
      () =>
        new Response(JSON.stringify([{ date: '2026-06-12', close: 1 }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
    await new NavProvider(TOKEN).quotes(['FXAIX'])

    const call = calls[0]
    assert.ok(call)
    assert.equal(call.headers['authorization'], `Token ${TOKEN}`)
    // Tiingo also accepts `?token=`, which would put the secret into logs, the
    // browser network panel and any error that echoes the URL.
    assert.ok(!call.url.includes(TOKEN))
    assert.ok(!call.url.includes('token='))
  })

  test('a fund outside coverage is a fact about the symbol, not an outage', async () => {
    stub(() => new Response('Not found', { status: 404 }))
    const provider = new NavProvider(TOKEN)
    // `quotes` settles each symbol independently, so one uncovered fund does
    // not empty a watchlist.
    assert.deepEqual(await provider.quotes(['ZZZZX']), [])

    await assert.rejects(
      () => provider.series('ZZZZX', '1M'),
      (err: unknown) => err instanceof ProviderError && err.code === 'not_covered',
    )
  })

  test('a rejected key is reported as configuration, without echoing the key', async () => {
    stub(() => new Response(`unauthorized ${TOKEN}`, { status: 401 }))
    await assert.rejects(
      () => new NavProvider(TOKEN).series('FXAIX', '1M'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'bad_credentials')
        assert.match(err.message, /TIINGO_API_KEY/)
        assert.ok(!err.message.includes(TOKEN))
        return true
      },
    )
  })

  test('an exhausted allowance says the cached NAV is still correct', async () => {
    stub(() => new Response('rate limited', { status: 429 }))
    await assert.rejects(
      () => new NavProvider(TOKEN).series('FXAIX', '1M'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'rate_limited')
        assert.equal(err.retryable, true)
        // Which is true: a NAV updates once a day, so a cached one has not
        // gone wrong merely because the allowance ran out.
        assert.match(err.message, /once a day/)
        return true
      },
    )
  })

  test('an echoed token is scrubbed out of an unexpected failure', async () => {
    stub(() => new Response(`server error for token ${TOKEN}`, { status: 500 }))
    await assert.rejects(
      () => new NavProvider(TOKEN).series('FXAIX', '1M'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.ok(!err.message.includes(TOKEN))
        assert.match(err.message, /redacted/i)
        return true
      },
    )
  })

  test('a network failure degrades rather than throwing raw', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('fetch failed')
    }) as typeof fetch
    await assert.rejects(
      () => new NavProvider(TOKEN).series('FXAIX', '1M'),
      (err: unknown) => err instanceof ProviderError && err.code === 'network',
    )
  })

  test('concurrent requests for one fund share a single round trip', async () => {
    stub(
      () =>
        new Response(JSON.stringify([{ date: '2026-06-12', close: 1 }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
    const provider = new NavProvider(TOKEN)
    await Promise.all([provider.quotes(['FXAIX']), provider.quotes(['FXAIX'])])
    assert.equal(calls.length, 1, 'a NAV that changes once a day is not fetched twice a tick')
  })
})

// -----------------------------------------------------------------------------

describe('the 10-year reads the curve rather than a second source', () => {
  const curve = (current: number, prior?: number): YieldCurveSet => ({
    current: {
      date: '2026-06-12',
      points: [{ tenor: '10Y', years: 10, yield: current }],
      provenance: {
        provider: 'U.S. Treasury',
        source: 'Daily par yield curve',
        retrievedAt: RETRIEVED,
        asOf: '2026-06-12T19:30:00Z',
        quality: 'eod',
        session: 'open',
        note: 'Published each business day.',
      },
    },
    comparisons:
      prior === undefined
        ? {}
        : {
            '1D': {
              date: '2026-06-11',
              points: [{ tenor: '10Y', years: 10, yield: prior }],
              provenance: {
                provider: 'U.S. Treasury',
                source: 'Daily par yield curve',
                retrievedAt: RETRIEVED,
                asOf: '2026-06-11T19:30:00Z',
                quality: 'eod',
              },
            },
          },
  })

  test('the yield and its move come from the published curve', () => {
    const quote = tenYearQuote('US10Y', curve(4.28, 4.24))
    assert.ok(quote)
    assert.equal(quote.last, 4.28)
    assert.equal(quote.previousClose, 4.24)
    // Four basis points, expressed in percentage points as a yield move is.
    assert.equal(quote.change, 0.04)
  })

  test('a missing prior curve gives no change rather than a wrong one', () => {
    const quote = tenYearQuote('US10Y', curve(4.28))
    assert.ok(quote)
    assert.equal(quote.change, 0)
    assert.equal(quote.previousClose, undefined)
  })

  test('the equity session the curve carried is dropped', () => {
    // A par yield is not an exchange print. Inheriting "open" from whatever the
    // curve provider attached would put a trading session on a Treasury file.
    const quote = tenYearQuote('US10Y', curve(4.28, 4.24))
    assert.equal(quote?.provenance.session, undefined)
    assert.equal(quote?.provenance.quality, 'eod')
    assert.match(quote?.provenance.note ?? '', /15:30 ET/)
  })

  test('a symbol with no tenor mapping is refused', () => {
    assert.equal(tenYearQuote('AAPL', curve(4.28, 4.24)), null)
  })

  test('a curve missing the tenor yields nothing rather than interpolating', () => {
    const empty: YieldCurveSet = { ...curve(4.28), current: { ...curve(4.28).current, points: [] } }
    assert.equal(tenYearQuote('US10Y', empty), null)
  })
})

// -----------------------------------------------------------------------------

describe('a withdrawn series cannot quietly come back', () => {
  test('no instrument routes to a series a publisher has pulled', async () => {
    // The gold tile shipped pointing at GOLDPMGBD228NLBM on the strength of a
    // search result rather than a live check, and FRED answered HTTP 400 —
    // it returns 400, not 404, for a series id it does not hold. This is the
    // test that would have caught it at the point someone added it back.
    const { WITHDRAWN_SERIES } = await import('../src/providers/live/fredMarket.ts')
    const { INSTRUMENTS } = await import('../src/domain/instruments.ts')

    for (const definition of INSTRUMENTS) {
      const id = definition.providerSymbol
      if (!id) continue
      assert.ok(
        !(id in WITHDRAWN_SERIES),
        `${definition.symbol} routes to ${id}, which was withdrawn: ${WITHDRAWN_SERIES[id]}`,
      )
    }
  })

  test('each withdrawal records why, so nobody re-adds it from memory', async () => {
    const { WITHDRAWN_SERIES } = await import('../src/providers/live/fredMarket.ts')
    assert.ok(Object.keys(WITHDRAWN_SERIES).length > 0)
    for (const [id, reason] of Object.entries(WITHDRAWN_SERIES)) {
      assert.ok(reason.length > 40, `${id} has no usable explanation`)
    }
    assert.match(WITHDRAWN_SERIES['GOLDPMGBD228NLBM'] ?? '', /ICE Benchmark Administration/)
  })

  test('every FRED-routed series has an attribution, and vice versa', async () => {
    // The two tables drifting apart is how an instrument ends up credited to
    // FRED rather than to the agency that produced it.
    const { SERIES_ATTRIBUTION } = await import('../src/providers/live/fredMarket.ts')
    const { INSTRUMENTS } = await import('../src/domain/instruments.ts')

    const routed = INSTRUMENTS.filter((d) => d.route === 'fred').map(
      (d) => d.providerSymbol as string,
    )
    for (const id of routed) {
      assert.ok(SERIES_ATTRIBUTION[id], `${id} is routed but has no attribution`)
    }
    for (const id of Object.keys(SERIES_ATTRIBUTION)) {
      assert.ok(routed.includes(id), `${id} is attributed but nothing routes to it`)
    }
  })
})

describe('a fund that cannot be priced says why', () => {
  const realFetch = globalThis.fetch
  const TOKEN = 'zzTIINGOzzTESTTOKENzz9999'

  const stub = (responder: () => Response): void => {
    globalThis.fetch = (async () => responder()) as typeof fetch
  }

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  const json = (body: unknown, status: number): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })

  test('an empty response is an error, not a silently missing row', async () => {
    // The failure that made "none of FXAIX, FSKAX, FZROX returned a NAV"
    // impossible to diagnose: Tiingo answered 200 with `[]`, the array parsed
    // to nothing, the quote came back null, and the fund vanished with no
    // error recorded anywhere.
    stub(() => json([], 200))
    await assert.rejects(
      () => new NavProvider(TOKEN).probe('FXAIX'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'no_data')
        assert.match(err.message, /FXAIX/)
        assert.match(err.message, /coverage or date-window/)
        return true
      },
    )
  })

  test('a 403 is reported as an entitlement problem, not a wrong key', async () => {
    // A key that works elsewhere and is refused here means the plan does not
    // cover the request. Telling the owner to check their key would send them
    // to fix something that is already correct.
    stub(() => json({ detail: 'You do not have permission to access this resource.' }, 403))
    await assert.rejects(
      () => new NavProvider(TOKEN).probe('FXAIX'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'not_permitted')
        assert.match(err.message, /plan or entitlement/)
        assert.doesNotMatch(err.message, /Check TIINGO_API_KEY/)
        return true
      },
    )
  })

  test("Tiingo's own sentence survives into the error", async () => {
    // The single most useful diagnostic, and it used to be read and discarded.
    stub(() => json({ detail: 'Error: Ticker fxaix not found.' }, 404))
    await assert.rejects(
      () => new NavProvider(TOKEN).probe('FXAIX'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'not_covered')
        assert.match(err.message, /Ticker fxaix not found/)
        return true
      },
    )
  })

  test('a non-JSON body still reaches the reader', async () => {
    stub(() => new Response('upstream exploded', { status: 500 }))
    await assert.rejects(
      () => new NavProvider(TOKEN).probe('FXAIX'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.match(err.message, /upstream exploded/)
        return true
      },
    )
  })

  test('quotes stays forgiving but records the reason per fund', async () => {
    // A watchlist should survive one uncovered fund; the reason should not be
    // thrown away along with the row.
    stub(() => json({ detail: 'Ticker not found.' }, 404))
    const provider = new NavProvider(TOKEN)
    assert.deepEqual(await provider.quotes(['FXAIX']), [])
    assert.match(provider.lastFailure('FXAIX') ?? '', /Ticker not found/)
  })

  test('a successful fetch clears a previous failure', async () => {
    const provider = new NavProvider(TOKEN)
    stub(() => json({ detail: 'Ticker not found.' }, 404))
    await provider.quotes(['FXAIX'])
    assert.ok(provider.lastFailure('FXAIX'))

    stub(() =>
      json(
        [
          { date: '2026-06-11', close: 215.2 },
          { date: '2026-06-12', close: 217.35 },
        ],
        200,
      ),
    )
    const quotes = await provider.quotes(['FXAIX'])
    assert.equal(quotes.length, 1)
    assert.equal(provider.lastFailure('FXAIX'), undefined)
  })

  test('a single NAV row is refused rather than shown with no change', async () => {
    stub(() => json([{ date: '2026-06-12', close: 217.35 }], 200))
    await assert.rejects(
      () => new NavProvider(TOKEN).probe('FXAIX'),
      (err: unknown) => err instanceof ProviderError && err.code === 'single_observation',
    )
  })

  test('a probe that succeeds reports the NAV and how many rows backed it', async () => {
    stub(() =>
      json(
        [
          { date: '2026-06-11', close: 215.2 },
          { date: '2026-06-12', close: 217.35 },
        ],
        200,
      ),
    )
    const { quote, observations } = await new NavProvider(TOKEN).probe('FXAIX')
    assert.equal(quote.last, 217.35)
    assert.equal(quote.provenance.quality, 'eod')
    assert.equal(observations, 2)
  })
})

// -----------------------------------------------------------------------------

describe('what an upstream refusal actually means', () => {
  test('a 403 saying "Invalid token." is a bad key, not a plan limit', () => {
    // The exact response live diagnosis produced. Classified by status alone it
    // reads as an entitlement limitation, which sent the owner to check a plan
    // that was never the problem — while the real fault, a mistyped key, went
    // unnamed.
    assert.equal(classifyFailure(403, 'Invalid token.'), 'bad_credentials')
    assert.equal(classifyFailure(403, 'Error: Invalid API key.'), 'bad_credentials')
    assert.equal(classifyFailure(403, 'The supplied token is not valid'), 'bad_credentials')
    assert.equal(classifyFailure(403, 'Authentication failed'), 'bad_credentials')
  })

  test('a 403 about entitlement is still an entitlement limit', () => {
    // The other half. Widening the credential reading until it swallowed these
    // would trade one wrong diagnosis for its mirror image.
    assert.equal(
      classifyFailure(403, 'You do not have permission to access this resource.'),
      'not_permitted',
    )
    assert.equal(classifyFailure(403, 'This endpoint requires a paid plan.'), 'not_permitted')
    assert.equal(classifyFailure(403, 'Please upgrade your subscription'), 'not_permitted')
    assert.equal(classifyFailure(403, 'Your account is not entitled to this data'), 'not_permitted')
  })

  test('a 401 is a bad key whatever it says', () => {
    assert.equal(classifyFailure(401, ''), 'bad_credentials')
    assert.equal(classifyFailure(401, 'Invalid token.'), 'bad_credentials')
  })

  test('a missing ticker is a fact about the symbol', () => {
    assert.equal(classifyFailure(404, 'Error: Ticker fxaix not found.'), 'not_covered')
    assert.equal(classifyFailure(200, 'Unknown ticker'), 'not_covered')
  })

  test('a rate limit is recognised from either the status or the sentence', () => {
    assert.equal(classifyFailure(429, ''), 'rate_limited')
    assert.equal(classifyFailure(200, 'You have hit the rate limit'), 'rate_limited')
  })

  test('an unrecognised message falls back to the status, not to a guess', () => {
    // The safe default: a sentence nobody anticipated must not be forced into
    // one of these buckets. The status is what was trusted before the body was
    // read, and it stays the fallback.
    assert.equal(classifyFailure(403, 'Something went sideways'), 'not_permitted')
    assert.equal(classifyFailure(401, 'Something went sideways'), 'bad_credentials')
    assert.equal(classifyFailure(500, 'Something went sideways'), 'unclassified')
    assert.equal(classifyFailure(503, ''), 'unclassified')
  })

  test('credential wording wins over access wording in one sentence', () => {
    // "Invalid token — no access" is a key problem that mentions access. The
    // actionable half is the key, so it is read first.
    assert.equal(classifyFailure(403, 'Invalid token: you do not have access'), 'bad_credentials')
  })

  test("Tiingo's sentence is lifted out of whichever field carries it", () => {
    assert.equal(explain('{"detail":"Invalid token."}'), 'Invalid token.')
    assert.equal(explain('{"message":"Ticker not found."}'), 'Ticker not found.')
    assert.equal(explain('{"error":"Rate limit"}'), 'Rate limit')
    // Not JSON, and not empty: the raw text is still the best available answer.
    assert.equal(explain('plain text failure'), 'plain text failure')
    assert.equal(explain(''), '')
  })
})

describe('the classifier reaches the error the adapter throws', () => {
  const realFetch = globalThis.fetch
  const TOKEN = 'zzTIINGOzzTESTTOKENzz9999'

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  const respond = (body: unknown, status: number): void => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch
  }

  test('403 "Invalid token." tells the owner to check the key', async () => {
    respond({ detail: 'Invalid token.' }, 403)
    await assert.rejects(
      () => new NavProvider(TOKEN).probe('FXAIX'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'bad_credentials')
        assert.match(err.message, /TIINGO_API_KEY/)
        assert.match(err.message, /Invalid token\./)
        // And must not send them hunting through their plan.
        assert.doesNotMatch(err.message, /entitlement/)
        return true
      },
    )
  })

  test('403 about permission still reports an entitlement limit', async () => {
    respond({ detail: 'You do not have permission to access this resource.' }, 403)
    await assert.rejects(
      () => new NavProvider(TOKEN).probe('FXAIX'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError)
        assert.equal(err.code, 'not_permitted')
        assert.match(err.message, /plan or entitlement/)
        assert.doesNotMatch(err.message, /Check TIINGO_API_KEY/)
        return true
      },
    )
  })
})
