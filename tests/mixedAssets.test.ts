/**
 * Rows and totals that mix instrument types.
 *
 * A portfolio of stocks and a portfolio of stocks-and-mutual-funds render
 * identically, and only one of them is marked at a single instant. The second
 * one's Day P&L is a stock's move since this morning plus a fund's move since
 * the night before last — a real number that answers a question nobody asked.
 *
 * The application is not going to refuse to total a mixed portfolio; that would
 * be useless. What it must do is say what the total is made of, which is what
 * these helpers produce and what these tests pin.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  hasIntradayDetail,
  isNavStale,
  kindLabel,
  markConsistency,
  observationNote,
  subLabel,
} from '../src/components/instrument.ts'
import type { DataQuality } from '../src/domain/provenance.ts'
import type { Quote } from '../src/domain/types.ts'

/** Wednesday 15:00 ET, mid-session. */
const NOW = Date.parse('2026-06-17T19:00:00Z')

function quote(symbol: string, asOf: string, quality: DataQuality = 'live'): Quote {
  return {
    symbol,
    last: 100,
    change: 1,
    changePct: 1,
    provenance: {
      provider: 'test',
      source: symbol,
      retrievedAt: '2026-06-17T19:00:05Z',
      asOf,
      quality,
    },
  }
}

describe('a row says what kind of thing it is', () => {
  test('a stock shows its company name, which is the useful fact', () => {
    assert.equal(subLabel('AAPL', 'Apple Inc.'), 'Apple Inc.')
  })

  test('a fund with no company shows what it is instead', () => {
    // There is no company behind FXAIX in the fundamentals provider, so the
    // line would otherwise be blank — and a blank line beside a price reads as
    // a stock whose name failed to load.
    assert.equal(subLabel('FXAIX'), 'Mutual fund')
  })

  test('an index is labelled as an index, never left to look like a ticker', () => {
    assert.match(subLabel('SPX'), /^Index · /)
    assert.match(subLabel('VIX'), /^Volatility index/)
    assert.match(subLabel('CL'), /^Commodity · /)
  })

  test('every asset class has a label a non-trader can read', () => {
    for (const cls of ['equity', 'etf', 'mutual_fund', 'index', 'volatility', 'rate'] as const) {
      assert.ok(kindLabel(cls).length > 2, cls)
    }
  })
})

describe('a row says what instant its figure describes', () => {
  test('a fund names the NAV and its date', () => {
    // "NAV" is the word that tells a reader the number cannot move until
    // tonight, which is the whole point of the line.
    const note = observationNote(quote('FXAIX', '2026-06-16T21:00:00Z', 'eod'), NOW)
    assert.match(note ?? '', /^NAV /)
    assert.match(note ?? '', /Jun 16/)
  })

  test('an index names the close and its date', () => {
    const note = observationNote(quote('SPX', '2026-06-16T21:00:00Z', 'eod'), NOW)
    assert.match(note ?? '', /^Close /)
  })

  test('a stock trading right now says nothing', () => {
    // The provenance chip already carries it, and a qualifier on every equity
    // row would bury the ones that matter.
    assert.equal(observationNote(quote('AAPL', '2026-06-17T18:59:00Z'), NOW), null)
  })

  test("a stock's last trade from a previous session does say so", () => {
    const note = observationNote(quote('AAPL', '2026-06-12T20:00:00Z'), NOW)
    assert.match(note ?? '', /^Last trade /)
    assert.match(note ?? '', /Jun 12/)
  })

  test('no quote, no note', () => {
    assert.equal(observationNote(undefined, NOW), null)
  })
})

describe('what a row is allowed to show', () => {
  test('only a continuously traded instrument has intraday detail', () => {
    assert.equal(hasIntradayDetail('AAPL'), true)
    assert.equal(hasIntradayDetail('SPY'), true)
    // Not "unknown" — nonexistent. A mutual fund has no volume and no
    // intraday range, and a zero would suggest a failed fetch.
    assert.equal(hasIntradayDetail('FXAIX'), false)
    assert.equal(hasIntradayDetail('SPX'), false)
    assert.equal(hasIntradayDetail('GC'), false)
  })
})

describe('a total made of differently-timed marks says so', () => {
  test('an all-equity portfolio in session needs no qualification', () => {
    const consistency = markConsistency(
      [quote('AAPL', '2026-06-17T18:59:00Z'), quote('MSFT', '2026-06-17T18:58:00Z')],
      NOW,
    )
    assert.equal(consistency, null)
  })

  test('one mutual fund is enough to qualify the total', () => {
    const consistency = markConsistency(
      [quote('AAPL', '2026-06-17T18:59:00Z'), quote('FXAIX', '2026-06-16T21:00:00Z', 'eod')],
      NOW,
    )
    assert.ok(consistency)
    assert.match(consistency.note, /Not every position is marked at the same instant/)
    assert.match(consistency.note, /1 holding is priced at NAV/)
    assert.match(consistency.note, /Jun 16/)
    assert.match(consistency.note, /once per business day/)
  })

  test('several funds are counted, and each distinct NAV date is named', () => {
    const consistency = markConsistency(
      [
        quote('FXAIX', '2026-06-16T21:00:00Z', 'eod'),
        quote('FSKAX', '2026-06-16T21:00:00Z', 'eod'),
        quote('FZROX', '2026-06-15T21:00:00Z', 'eod'),
      ],
      NOW,
    )
    assert.ok(consistency)
    assert.match(consistency.note, /3 holdings are priced at NAV/)
    assert.match(consistency.note, /Jun 16/)
    assert.match(consistency.note, /Jun 15/)
  })

  test('stale equity marks are called out separately from NAVs', () => {
    // Two different reasons a mark is not current, and conflating them would
    // suggest the stock is also NAV-priced.
    const consistency = markConsistency(
      [quote('AAPL', '2026-06-12T20:00:00Z'), quote('FXAIX', '2026-06-16T21:00:00Z', 'eod')],
      NOW,
    )
    assert.ok(consistency)
    assert.match(consistency.note, /priced at NAV/)
    assert.match(consistency.note, /last trade from a previous session/)
  })

  test('a weekend reading of an all-equity portfolio is qualified', () => {
    // Every mark is Friday's close, read on Sunday. The total is real; the
    // implication that it is current is not.
    const sunday = Date.parse('2026-06-21T16:00:00Z')
    const consistency = markConsistency(
      [quote('AAPL', '2026-06-19T20:00:00Z'), quote('MSFT', '2026-06-19T20:00:00Z')],
      sunday,
    )
    assert.ok(consistency)
    assert.match(consistency.note, /2 holdings show their last trade from a previous session/)
  })

  test('an empty portfolio has nothing to qualify', () => {
    assert.equal(markConsistency([], NOW), null)
  })

  test('an index in a watchlist is not counted as a mismarked holding', () => {
    // Only NAV-priced and stale-traded instruments make a *total* misleading.
    // An index is not a holding and has no value in the sum.
    const consistency = markConsistency([quote('SPX', '2026-06-16T21:00:00Z', 'eod')], NOW)
    assert.equal(consistency, null)
  })
})

describe("a stale NAV is told apart from last night's", () => {
  // The real observation from live verification: NAV struck Friday
  // 2026-09-11, read on Monday 2026-09-14. That is the newest NAV that
  // exists — Monday's is not struck until Monday evening — and flagging it
  // would train the reader to ignore the flag.
  const MONDAY_MORNING = Date.parse('2026-09-14T13:45:00Z')

  test("Friday's NAV read on Monday morning is current, not stale", () => {
    assert.equal(isNavStale('2026-09-11T21:00:00Z', MONDAY_MORNING), false)
    const note = observationNote(quote('FXAIX', '2026-09-11T21:00:00Z', 'eod'), MONDAY_MORNING)
    assert.equal(note, 'NAV Sep 11')
    assert.doesNotMatch(note ?? '', /stale/)
  })

  test('one missed session is still within publication lag', () => {
    // Friday's NAV read Tuesday: Monday closed and its strike may not have
    // posted yet. Silence here is what keeps the flag meaningful elsewhere.
    assert.equal(isNavStale('2026-09-11T21:00:00Z', Date.parse('2026-09-15T13:45:00Z')), false)
  })

  test('two missed sessions is a gap, and says so', () => {
    // Friday's NAV read Wednesday: Monday and Tuesday both closed with no new
    // strike. That is no longer a lag.
    const wednesday = Date.parse('2026-09-16T13:45:00Z')
    assert.equal(isNavStale('2026-09-11T21:00:00Z', wednesday), true)
    assert.match(
      observationNote(quote('FXAIX', '2026-09-11T21:00:00Z', 'eod'), wednesday) ?? '',
      /NAV Sep 11 · stale/,
    )
  })

  test('a weekend does not age a NAV', () => {
    // Friday to Sunday is two calendar days and zero sessions. A rule counting
    // hours would call this stale every weekend.
    assert.equal(isNavStale('2026-09-11T21:00:00Z', Date.parse('2026-09-13T16:00:00Z')), false)
  })

  test("a NAV from its own session's evening is never stale", () => {
    assert.equal(isNavStale('2026-09-11T21:00:00Z', Date.parse('2026-09-11T23:30:00Z')), false)
  })

  test('a portfolio holding a stale NAV says so separately', () => {
    const wednesday = Date.parse('2026-09-16T13:45:00Z')
    const consistency = markConsistency(
      [
        quote('FXAIX', '2026-09-15T21:00:00Z', 'eod'),
        quote('FZROX', '2026-09-11T21:00:00Z', 'eod'),
      ],
      wednesday,
    )
    assert.ok(consistency)
    assert.match(consistency.note, /2 holdings are priced at NAV/)
    assert.match(consistency.note, /1 of those NAV is older than the last published session/)
  })

  test('a portfolio of current NAVs carries no staleness claim', () => {
    const consistency = markConsistency(
      [quote('FXAIX', '2026-09-11T21:00:00Z', 'eod')],
      MONDAY_MORNING,
    )
    assert.ok(consistency)
    assert.match(consistency.note, /priced at NAV/)
    assert.doesNotMatch(consistency.note, /older than the last published session/)
  })
})
