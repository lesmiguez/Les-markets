/**
 * US market sessions.
 *
 * The failure being defended: a Friday closing print shown on a Sunday beside a
 * green arrow, as though it had just happened. The price is real and correctly
 * retrieved; what is false is the implied present tense.
 *
 * Every case below is a real instant with a known correct answer, expressed in
 * UTC so the test does not depend on the machine's own timezone — which is
 * exactly the bug this module exists to avoid.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  closeMinutes,
  describeSession,
  isHalfDay,
  isHoliday,
  isKnownHolidayYear,
  isSameTradingDay,
  nextSessionChange,
  sessionAt,
  toEastern,
} from '../src/providers/live/marketSession.ts'

describe('wall-clock conversion to New York', () => {
  test('a UTC instant becomes the right Eastern date and minute', () => {
    // 2026-06-15 13:30 UTC = 09:30 EDT, the opening bell.
    const et = toEastern('2026-06-15T13:30:00Z')
    assert.equal(et.date, '2026-06-15')
    assert.equal(et.minutes, 9 * 60 + 30)
    assert.equal(et.weekday, 1, 'Monday')
  })

  test('daylight saving is followed rather than assumed', () => {
    // The same wall-clock open is 14:30 UTC in winter and 13:30 in summer. A
    // fixed offset gets one of them wrong for several weeks a year.
    assert.equal(toEastern('2026-01-15T14:30:00Z').minutes, 9 * 60 + 30)
    assert.equal(toEastern('2026-07-15T13:30:00Z').minutes, 9 * 60 + 30)
  })

  test('an evening UTC instant is still the same Eastern day', () => {
    // 2026-06-15 23:00 UTC = 19:00 EDT, the same Monday.
    assert.equal(toEastern('2026-06-15T23:00:00Z').date, '2026-06-15')
  })

  test('an instant after Eastern midnight rolls the date', () => {
    // 2026-06-16 03:00 UTC = 23:00 EDT on the 15th.
    assert.equal(toEastern('2026-06-16T03:00:00Z').date, '2026-06-15')
  })
})

describe('the session an instant falls in', () => {
  const cases: Array<[string, string, string]> = [
    ['2026-06-15T12:00:00Z', 'pre', '08:00 ET, Monday'],
    ['2026-06-15T13:29:00Z', 'pre', 'one minute before the bell'],
    ['2026-06-15T13:30:00Z', 'open', 'the opening bell'],
    ['2026-06-15T19:59:00Z', 'open', 'one minute before the close'],
    ['2026-06-15T20:00:00Z', 'post', 'the closing bell'],
    ['2026-06-15T23:59:00Z', 'post', 'late after-hours'],
    ['2026-06-16T00:30:00Z', 'closed', '20:30 ET — after-hours has ended'],
    ['2026-06-15T06:00:00Z', 'closed', '02:00 ET — before pre-market'],
  ]

  for (const [instant, expected, why] of cases) {
    test(`${instant} is ${expected} (${why})`, () => {
      assert.equal(sessionAt(instant), expected)
    })
  }

  test('a weekend is closed at any hour', () => {
    assert.equal(sessionAt('2026-06-13T15:00:00Z'), 'closed', 'Saturday')
    assert.equal(sessionAt('2026-06-14T15:00:00Z'), 'closed', 'Sunday')
  })

  test('a holiday is distinguishable from an ordinary closure', () => {
    // Independence Day observed, 2026-07-03.
    assert.equal(sessionAt('2026-07-03T15:00:00Z'), 'holiday')
    assert.ok(isHoliday('2026-07-03'))
    assert.equal(sessionAt('2026-07-02T15:00:00Z'), 'open', 'the day before is a normal session')
  })

  test('a half day closes at 13:00 ET, not 16:00', () => {
    assert.ok(isHalfDay('2026-11-27'), 'the day after Thanksgiving')
    assert.equal(closeMinutes('2026-11-27'), 13 * 60)
    assert.equal(closeMinutes('2026-11-30'), 16 * 60, 'an ordinary day is unaffected')

    // 13:30 ET on the half day: already after hours.
    assert.equal(sessionAt('2026-11-27T18:30:00Z'), 'post')
    // The same clock time on a normal day is still regular trading.
    assert.equal(sessionAt('2026-11-30T18:30:00Z'), 'open')
  })

  test('the calendar says when it does not know', () => {
    assert.ok(isKnownHolidayYear('2026-06-15'))
    assert.equal(
      isKnownHolidayYear('2031-06-15'),
      false,
      'a date beyond the checked calendar must not be answered confidently',
    )
  })
})

describe('a previous session is never presented as the current one', () => {
  test("Friday's close is not the same trading day as Sunday", () => {
    // The exact bug: a real Friday 16:00 print, read on Sunday afternoon.
    const fridayClose = '2026-06-12T20:00:00Z'
    const sunday = '2026-06-14T18:00:00Z'

    assert.equal(isSameTradingDay(fridayClose, sunday), false)
    assert.equal(
      sessionAt(fridayClose),
      'post',
      'the observation keeps its own session, which is a Friday one',
    )
    assert.equal(sessionAt(sunday), 'closed', 'while the market itself is closed')
  })

  test('two instants inside one session are the same trading day', () => {
    assert.equal(isSameTradingDay('2026-06-15T14:00:00Z', '2026-06-15T19:00:00Z'), true)
  })

  test('after-hours is still the same trading day as the session it follows', () => {
    // 20:30 ET Monday and 10:00 ET Monday are one trading day, hours apart.
    assert.equal(isSameTradingDay('2026-06-15T14:00:00Z', '2026-06-15T23:30:00Z'), true)
  })

  test('the elapsed hours are not what decides it', () => {
    // Friday 19:59 ET to Monday 09:31 ET is a long gap inside no single day;
    // Friday 15:00 ET to Friday 16:00 ET is one hour inside one day. A rule
    // based on "recent" would get the first wrong.
    assert.equal(isSameTradingDay('2026-06-12T23:59:00Z', '2026-06-15T13:31:00Z'), false)
  })
})

describe('what the interface says about the market', () => {
  test('each session has a description a non-trader can read', () => {
    assert.equal(describeSession('open', '2026-06-15T15:00:00Z'), 'Market open')
    assert.equal(describeSession('pre', '2026-06-15T12:00:00Z'), 'Pre-market')
    assert.equal(describeSession('post', '2026-06-15T21:00:00Z'), 'After hours')
    assert.equal(describeSession('closed', '2026-06-14T15:00:00Z'), 'Market closed')
    assert.equal(describeSession('holiday', '2026-07-03T15:00:00Z'), 'Market holiday')
  })

  test('an early close is called out while it is happening', () => {
    assert.match(describeSession('open', '2026-11-27T15:00:00Z'), /early close/)
  })

  test('the next change is in the future and is a real instant', () => {
    const next = nextSessionChange('2026-06-15T15:00:00Z')
    assert.ok(Date.parse(next) > Date.parse('2026-06-15T15:00:00Z'))
  })

  test('from a weekend it points at the next session, not the next hour', () => {
    // Saturday → the following Monday's pre-market, skipping Sunday entirely.
    const next = nextSessionChange('2026-06-13T15:00:00Z')
    assert.equal(toEastern(next).date, '2026-06-15')
  })

  test('it skips a holiday when looking for the next session', () => {
    // 2026-07-03 is the observed holiday; from 2026-07-04 (Saturday) the next
    // session is Monday the 6th.
    const next = nextSessionChange('2026-07-04T15:00:00Z')
    assert.equal(toEastern(next).date, '2026-07-06')
  })
})
