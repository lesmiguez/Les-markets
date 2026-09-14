/**
 * Alpaca market data: feed policy, normalisation and failure behaviour.
 *
 * Every test here corresponds to a way a real, correctly-retrieved Alpaca
 * response becomes a false statement on screen:
 *
 *   - an IEX print presented in the words used for the consolidated tape
 *   - a 15-minute-old price presented as the current one
 *   - Friday's last trade presented as a Sunday move
 *   - a session change measured against the wrong reference close
 *   - a previous day's high and low attributed to today
 *   - an ETF's price attached to an index's name
 *
 * Fixtures rather than the network, deliberately. The cases that matter are
 * specific market states — a half day, a weekend, a stock that has not traded
 * since Friday — and none of them can be summoned from a live endpoint on
 * demand. `npm run verify:live` covers the other half: that the endpoints are
 * still shaped the way these fixtures assume.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  createEntitlementState,
  denySip,
  FEEDS,
  feedParam,
  feedQuality,
  preferredFeed,
  shouldReprobeSip,
  SIP_RETRY_AFTER_MS,
} from '../src/providers/live/alpacaFeed.ts'
import {
  BAR_POLICY,
  barsToSeries,
  marketProvenance,
  readSnapshots,
  snapshotToQuote,
  toBar,
  windowBars,
  type AlpacaSnapshot,
} from '../src/providers/live/alpacaNormalise.ts'
import { isAlpacaEligible } from '../src/providers/live/alpaca.ts'
import { isDemo } from '../src/domain/provenance.ts'
import { provenanceLabel } from '../src/domain/provenance.ts'
import type { Timeframe } from '../src/domain/types.ts'

const RETRIEVED = '2026-06-15T15:00:05.000Z'
/** 11:00 ET on Monday 15 June 2026 — mid-session. */
const MID_SESSION = '2026-06-15T15:00:00Z'

/** A snapshot in the shape the documented endpoint returns. */
function snapshot(over: Partial<AlpacaSnapshot> = {}): AlpacaSnapshot {
  return {
    latestTrade: { t: MID_SESSION, p: 201.5, s: 100, x: 'V' },
    latestQuote: { t: MID_SESSION, bp: 201.48, bs: 2, ap: 201.52, as: 3 },
    minuteBar: { t: MID_SESSION, o: 201.4, h: 201.6, l: 201.35, c: 201.5, v: 12_000 },
    dailyBar: { t: '2026-06-15T04:00:00Z', o: 199.0, h: 202.3, l: 198.6, c: 201.5, v: 4_500_000 },
    prevDailyBar: {
      t: '2026-06-12T04:00:00Z',
      o: 196.2,
      h: 199.4,
      l: 195.8,
      c: 198.0,
      v: 5_100_000,
    },
    ...over,
  }
}

// -----------------------------------------------------------------------------

describe('the feed is never left to default', () => {
  test('each feed states what it actually covers', () => {
    assert.equal(FEEDS.iex.coverage, 'single-venue')
    assert.equal(FEEDS.sip.coverage, 'consolidated')
    assert.equal(FEEDS.delayed_sip.coverage, 'consolidated')
  })

  test('only delayed SIP declares a delay', () => {
    assert.equal(FEEDS.iex.delayMinutes, 0)
    assert.equal(FEEDS.sip.delayMinutes, 0)
    assert.equal(FEEDS.delayed_sip.delayMinutes, 15)
  })

  test('the quality word follows the delay, not the feed name', () => {
    assert.equal(feedQuality('iex'), 'live')
    assert.equal(feedQuality('sip'), 'live')
    assert.equal(feedQuality('delayed_sip'), 'delayed')
  })

  test('the IEX descriptor warns that it is not the national last sale', () => {
    assert.match(FEEDS.iex.note, /not the national last sale/i)
    assert.match(FEEDS.iex.note, /2%/, 'the reader is told how thin the coverage is')
  })

  test('the wire parameter is distinct from our vocabulary', () => {
    assert.equal(feedParam('iex'), 'iex')
    assert.equal(feedParam('sip'), 'sip')
    assert.equal(feedParam('delayed_sip'), 'delayed_sip')
  })
})

describe('which feed a request asks for', () => {
  test('a paid account uses the consolidated tape for everything', () => {
    const entitled = createEntitlementState()
    assert.equal(preferredFeed('current', entitled), 'sip')
    assert.equal(preferredFeed('context', entitled), 'sip')
  })

  test('a free account takes real-time IEX for a current price', () => {
    // Fifteen minutes stale is worse than one exchange when the question is
    // "what is it trading at now".
    const free = createEntitlementState()
    denySip(free)
    assert.equal(preferredFeed('current', free), 'iex')
  })

  test('a free account takes consolidated coverage for history', () => {
    // Completeness beats a fifteen-minute lead when the question is "what has
    // happened", and a chart built from 2% of volume has gaps.
    const free = createEntitlementState()
    denySip(free)
    assert.equal(preferredFeed('context', free), 'delayed_sip')
  })
})

describe('an entitlement refusal is recorded, not re-asked', () => {
  test('SIP is attempted before it is known to be unavailable', () => {
    assert.equal(createEntitlementState().sip, true)
  })

  test('a refusal is remembered with the time it happened', () => {
    const state = createEntitlementState()
    denySip(state, '2026-06-15T15:00:00Z')
    assert.equal(state.sip, false)
    assert.equal(state.sipDeniedAt, '2026-06-15T15:00:00Z')
  })

  test('a fresh refusal is not immediately re-probed', () => {
    const state = createEntitlementState()
    denySip(state, '2026-06-15T15:00:00Z')
    assert.equal(
      shouldReprobeSip(state, Date.parse('2026-06-15T15:05:00Z')),
      false,
      'asking again five minutes later is traffic against an endpoint that already said no',
    )
  })

  test('an upgrade is noticed once the retry window has passed', () => {
    const state = createEntitlementState()
    denySip(state, '2026-06-15T15:00:00Z')
    const later = Date.parse('2026-06-15T15:00:00Z') + SIP_RETRY_AFTER_MS + 1000
    assert.equal(shouldReprobeSip(state, later), true)
  })

  test('an entitled account is never re-probed', () => {
    assert.equal(shouldReprobeSip(createEntitlementState()), false)
  })
})

describe('provenance says which feed, and does not overstate it', () => {
  // Every case here reads the observation *during* its own trading day, which
  // is what makes `LIVE` an honest claim. Read later, the same print is `EOD`
  // — asserted at the end of this block.
  const NOW = Date.parse(MID_SESSION)

  test('an IEX observation is labelled LIVE · IEX, never LIVE alone', () => {
    const p = marketProvenance('AAPL', 'iex', MID_SESSION, RETRIEVED, {}, NOW)
    assert.equal(p.quality, 'live')
    assert.equal(p.feed, 'IEX')
    assert.equal(
      provenanceLabel(p),
      'LIVE · IEX',
      'a bare LIVE would be true of the consolidated tape too, and mislead about this',
    )
    assert.equal(p.coverage, 'single-venue')
  })

  test('delayed SIP is labelled DELAYED · SIP and declares the delay', () => {
    const p = marketProvenance('AAPL', 'delayed_sip', MID_SESSION, RETRIEVED, {}, NOW)
    assert.equal(provenanceLabel(p), 'DELAYED · SIP')
    assert.equal(p.delayMinutes, 15)
    assert.equal(p.coverage, 'consolidated')
  })

  test('full SIP is LIVE · SIP with no delay', () => {
    const p = marketProvenance('AAPL', 'sip', MID_SESSION, RETRIEVED, {}, NOW)
    assert.equal(provenanceLabel(p), 'LIVE · SIP')
    assert.equal(p.delayMinutes, undefined)
    assert.equal(p.coverage, 'consolidated')
  })

  test('the observation time is the trade time, not the fetch time', () => {
    const p = marketProvenance('AAPL', 'iex', MID_SESSION, RETRIEVED, {}, NOW)
    assert.equal(p.asOf, MID_SESSION)
    assert.equal(p.retrievedAt, RETRIEVED)
    assert.notEqual(p.asOf, p.retrievedAt)
  })

  test('the session comes from the observation, so it survives being read later', () => {
    // A Friday close, described on Sunday. It is still a Friday after-hours
    // print, and nothing about reading it later makes it a Sunday event.
    const p = marketProvenance(
      'AAPL',
      'iex',
      '2026-06-12T20:00:00Z',
      '2026-06-14T18:00:00Z',
      {},
      Date.parse('2026-06-14T18:00:00Z'),
    )
    assert.equal(p.session, 'post')
  })

  test("a real-time feed does not make a previous session's print current", () => {
    // The same Friday IEX trade, read on Sunday. The feed is still real-time;
    // the observation is not. A `LIVE · IEX` chip beside it would assert a
    // present tense that is false, so the claim is downgraded and the number
    // left exactly as it is.
    const friday = marketProvenance(
      'AAPL',
      'iex',
      '2026-06-12T20:00:00Z',
      '2026-06-14T18:00:00Z',
      {},
      Date.parse('2026-06-14T18:00:00Z'),
    )
    assert.equal(friday.quality, 'eod')
    assert.equal(provenanceLabel(friday), 'EOD · IEX')
    assert.equal(friday.asOf, '2026-06-12T20:00:00Z', 'the observation itself is unchanged')

    // Read during its own session, the very same print is live.
    const during = marketProvenance(
      'AAPL',
      'iex',
      '2026-06-12T20:00:00Z',
      '2026-06-12T20:00:30Z',
      {},
      Date.parse('2026-06-12T20:00:30Z'),
    )
    assert.equal(provenanceLabel(during), 'LIVE · IEX')
  })

  test('none of it is ever mistaken for demo data', () => {
    assert.equal(isDemo(marketProvenance('AAPL', 'iex', MID_SESSION, RETRIEVED, {}, NOW)), false)
  })
})

describe('a snapshot becomes a quote', () => {
  test('the price is the last trade, not a quote midpoint or a bar close', () => {
    const q = snapshotToQuote('AAPL', snapshot(), 'iex', RETRIEVED, Date.parse(MID_SESSION))
    assert.ok(q)
    assert.equal(q.last, 201.5, 'the last trade')
    // The midpoint of 201.48/201.52 is also 201.5 here, so use a spread that
    // cannot be confused to prove which field was read.
    const wide = snapshotToQuote(
      'AAPL',
      snapshot({ latestQuote: { t: MID_SESSION, bp: 150, ap: 250 } }),
      'iex',
      RETRIEVED,
      Date.parse(MID_SESSION),
    )
    assert.equal(wide?.last, 201.5, 'a 150/250 quote must not move the price')
  })

  test('the change is measured against the previous close, not the open', () => {
    const q = snapshotToQuote('AAPL', snapshot(), 'iex', RETRIEVED, Date.parse(MID_SESSION))
    // 201.50 − 198.00 = 3.50, which is +1.77%. Measured against the 199.00
    // open it would be +1.26% — a different number, and the wrong one.
    assert.equal(q?.previousClose, 198.0)
    assert.equal(q?.change, 3.5)
    assert.equal(q?.changePct, 1.77)
  })

  test('a gap-up that drifted down still reads as up on the day', () => {
    // Opened at 210 after a 198 close, now at 205: down from the open, up on
    // the session. Measuring from the open would print this as a fall.
    const q = snapshotToQuote(
      'AAPL',
      snapshot({
        latestTrade: { t: MID_SESSION, p: 205 },
        dailyBar: { t: '2026-06-15T04:00:00Z', o: 210, h: 211, l: 204, c: 205 },
      }),
      'iex',
      RETRIEVED,
      Date.parse(MID_SESSION),
    )
    assert.ok((q?.change ?? 0) > 0, 'up against the previous close')
    assert.equal(q?.open, 210, 'while the open is still reported honestly')
  })

  test("today's range is attributed only when the daily bar is today's", () => {
    const q = snapshotToQuote('AAPL', snapshot(), 'iex', RETRIEVED, Date.parse(MID_SESSION))
    assert.deepEqual(q?.dayRange, [198.6, 202.3])
    assert.equal(q?.volume, 4_500_000)
  })

  test("a stale daily bar's range is not attributed to the current trade", () => {
    // The trade is Monday's; the daily bar is still Friday's. Showing Friday's
    // high and low as today's range is a fabrication.
    const q = snapshotToQuote(
      'AAPL',
      snapshot({
        dailyBar: { t: '2026-06-12T04:00:00Z', o: 196.2, h: 199.4, l: 195.8, c: 198.0 },
      }),
      'iex',
      RETRIEVED,
      Date.parse(MID_SESSION),
    )
    assert.equal(q?.dayRange, undefined)
    assert.equal(q?.high, undefined)
    assert.equal(q?.volume, undefined)
    assert.equal(q?.last, 201.5, 'the price itself is still good')
  })

  test('a trade from a previous session carries a warning', () => {
    // Friday's close, read on Sunday.
    const q = snapshotToQuote(
      'AAPL',
      snapshot({ latestTrade: { t: '2026-06-12T20:00:00Z', p: 198.0 } }),
      'iex',
      '2026-06-14T18:00:00Z',
      Date.parse('2026-06-14T18:00:00Z'),
    )
    assert.match(q?.provenance.note ?? '', /previous session/i)
    assert.match(q?.provenance.note ?? '', /not a current price/i)
  })

  test('no previous close means no quote, rather than a change of zero', () => {
    // An unchanged reading is a claim. Absent is the truthful output.
    const q = snapshotToQuote('AAPL', snapshot({ prevDailyBar: undefined }), 'iex', RETRIEVED)
    assert.equal(q, null)
  })

  test('no trade means no quote', () => {
    assert.equal(
      snapshotToQuote('AAPL', snapshot({ latestTrade: undefined }), 'iex', RETRIEVED),
      null,
    )
  })

  test('a symbol absent from a batch simply yields nothing', () => {
    // One unknown ticker must not cost the rest of a watchlist.
    const body = { snapshots: { AAPL: snapshot() } }
    const parsed = readSnapshots(body)
    assert.ok(parsed['AAPL'])
    assert.equal(parsed['NOSUCH'], undefined)
  })

  test('both the nested and flat response shapes are read', () => {
    assert.ok(readSnapshots({ snapshots: { AAPL: snapshot() } })['AAPL'])
    assert.ok(readSnapshots({ AAPL: snapshot() } as never)['AAPL'])
  })
})

describe('bars', () => {
  test('a bar keeps its open, high, low, close and volume', () => {
    const bar = toBar({ t: MID_SESSION, o: 1, h: 4, l: 0.5, c: 3, v: 999 })
    assert.deepEqual(bar, { t: Date.parse(MID_SESSION), o: 1, h: 4, l: 0.5, c: 3, v: 999 })
  })

  test('a malformed bar is dropped rather than coerced', () => {
    assert.equal(toBar({ t: MID_SESSION, o: 1, h: 4, l: 0.5, c: Number.NaN }), null)
    assert.equal(toBar({ t: 'not a date', o: 1, h: 4, l: 0.5, c: 3 }), null)
  })

  test('a series comes back in time order whatever order it arrived in', () => {
    const series = barsToSeries(
      'AAPL',
      '1M',
      [
        { t: '2026-06-15T14:00:00Z', o: 2, h: 2, l: 2, c: 2 },
        { t: '2026-06-15T13:00:00Z', o: 1, h: 1, l: 1, c: 1 },
      ],
      'delayed_sip',
      RETRIEVED,
      undefined,
      Date.parse('2026-06-15T14:05:00Z'),
    )
    assert.deepEqual(
      series.bars.map((b) => b.c),
      [1, 2],
    )
    assert.equal(series.provenance.feed, 'SIP')
    assert.equal(
      series.provenance.quality,
      'delayed',
      'the last bar is in the current session, so the series is as current as the feed is',
    )
  })

  test('the series is dated by its last bar, not by the fetch', () => {
    const series = barsToSeries(
      'AAPL',
      '1Y',
      [{ t: '2026-06-12T20:00:00Z', o: 1, h: 1, l: 1, c: 1 }],
      'delayed_sip',
      RETRIEVED,
    )
    assert.equal(series.provenance.asOf, '2026-06-12T20:00:00.000Z')
  })
})

describe('the bar interval matches the range asked for', () => {
  test('every timeframe the interface offers has a policy', () => {
    const timeframes: Timeframe[] = ['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX']
    for (const tf of timeframes) {
      assert.ok(BAR_POLICY[tf], `${tf} has no bar policy`)
      assert.ok(BAR_POLICY[tf].limit > 0)
      assert.ok(BAR_POLICY[tf].lookbackDays > 0)
    }
  })

  test('intraday ranges use intraday bars and longer ones do not', () => {
    // A five-year chart from minute bars is hundreds of thousands of rows for a
    // line a few hundred pixels wide; a one-day chart from daily bars is a dot.
    assert.match(BAR_POLICY['1D'].timeframe, /Min$/)
    assert.match(BAR_POLICY['5D'].timeframe, /Min$/)
    assert.match(BAR_POLICY['1Y'].timeframe, /Day$/)
    assert.match(BAR_POLICY['5Y'].timeframe, /Week$/)
    assert.match(BAR_POLICY.MAX.timeframe, /Month$/)
  })

  test('the lookback grows with the range', () => {
    assert.ok(BAR_POLICY['1D'].lookbackDays < BAR_POLICY['1M'].lookbackDays)
    assert.ok(BAR_POLICY['1M'].lookbackDays < BAR_POLICY['1Y'].lookbackDays)
    assert.ok(BAR_POLICY['1Y'].lookbackDays < BAR_POLICY['5Y'].lookbackDays)
  })

  test('intraday asks for the real-time feed; history asks for the complete one', () => {
    assert.equal(BAR_POLICY['1D'].intent, 'current')
    assert.equal(BAR_POLICY['1Y'].intent, 'context')
  })

  test('a one-day window keeps only the most recent session', () => {
    const bars = [
      { t: Date.parse('2026-06-12T14:00:00Z'), o: 1, h: 1, l: 1, c: 1 },
      { t: Date.parse('2026-06-15T14:00:00Z'), o: 2, h: 2, l: 2, c: 2 },
      { t: Date.parse('2026-06-15T15:00:00Z'), o: 3, h: 3, l: 3, c: 3 },
    ]
    const windowed = windowBars(bars, '1D', Date.parse('2026-06-15T16:00:00Z'))
    assert.equal(windowed.length, 2, "Friday's bar is not part of Monday's chart")
  })

  test('a weekend one-day chart shows the last session rather than nothing', () => {
    const bars = [{ t: Date.parse('2026-06-12T14:00:00Z'), o: 1, h: 1, l: 1, c: 1 }]
    assert.equal(windowBars(bars, '1D', Date.parse('2026-06-14T16:00:00Z')).length, 1)
  })

  test('year to date starts at January, not twelve months back', () => {
    const bars = [
      { t: Date.parse('2025-12-15T14:00:00Z'), o: 1, h: 1, l: 1, c: 1 },
      { t: Date.parse('2026-02-15T14:00:00Z'), o: 2, h: 2, l: 2, c: 2 },
    ]
    const windowed = windowBars(bars, 'YTD', Date.parse('2026-06-15T16:00:00Z'))
    assert.equal(windowed.length, 1)
    assert.equal(windowed[0]?.c, 2)
  })
})

describe('an ETF is never served under an index name', () => {
  test('index symbols are refused outright', () => {
    // SPY is not the S&P 500 and DIA is not the Dow. Alpaca would answer a
    // request for either happily; the refusal has to be ours.
    for (const symbol of ['SPX', 'NDX', 'RUT', 'DJI', 'VIX']) {
      assert.equal(isAlpacaEligible(symbol), false, `${symbol} must not be routed to Alpaca`)
    }
  })

  test('futures, rates and FX are refused', () => {
    for (const symbol of ['CL', 'GC', 'US10Y', 'DXY']) {
      assert.equal(isAlpacaEligible(symbol), false, `${symbol} is not an equity`)
    }
  })

  test('ordinary equities and ETFs are eligible', () => {
    for (const symbol of ['AAPL', 'MSFT', 'NVDA', 'SPY', 'QQQ', 'BRK.B']) {
      assert.equal(isAlpacaEligible(symbol), true, `${symbol} should route to Alpaca`)
    }
  })

  test('a declared non-equity asset class is refused even with a plausible ticker', () => {
    assert.equal(isAlpacaEligible('GLD', 'commodity'), false)
    assert.equal(isAlpacaEligible('GLD', 'etf'), true)
  })

  test('something that is not a US ticker is refused', () => {
    assert.equal(isAlpacaEligible(''), false)
    assert.equal(isAlpacaEligible('TOOLONGSYM'), false)
    assert.equal(isAlpacaEligible('BTC/USD'), false)
  })
})
