/**
 * US equity market sessions.
 *
 * The failure this module exists to prevent: it is Sunday afternoon, the last
 * trade on the tape is Friday's close, and the interface shows it beside a
 * green arrow as though it just happened. The price is real and correctly
 * retrieved — what is wrong is the implied present tense.
 *
 * So a session is always derived from **the observation's own timestamp**,
 * never from when we fetched it. A Friday 16:00 print is a Friday regular-hours
 * print whether it is read at 16:01 on Friday or at noon on Sunday; what
 * changes is that the market is now closed, and the interface says so.
 *
 * Times are US Eastern, which is where the exchanges are. The conversion is
 * done through `Intl` rather than a fixed offset, because the DST boundary
 * moves and a hard-coded −5 or −4 is wrong for several weeks a year.
 */

import type { MarketSession } from '../../domain/types.ts'

/** Minutes past Eastern midnight at each session boundary. */
const PRE_OPEN = 4 * 60 // 04:00 ET — Alpaca's earliest pre-market prints
const REGULAR_OPEN = 9 * 60 + 30 // 09:30 ET
const REGULAR_CLOSE = 16 * 60 // 16:00 ET
const POST_CLOSE = 20 * 60 // 20:00 ET

/**
 * Full-day closures for the NYSE and Nasdaq.
 *
 * Hard-coded and finite on purpose. A holiday calendar that guesses — "the
 * third Monday in February" — gets Good Friday wrong every year and gets a
 * closure for a national day of mourning wrong always. This list is checked
 * against the published exchange calendar, and `isKnownHolidayYear` reports
 * whether a given date is even within the range it covers, so a date beyond it
 * degrades to "we do not know" rather than to a confident wrong answer.
 */
const HOLIDAYS: ReadonlySet<string> = new Set([
  // 2025
  '2025-01-01',
  '2025-01-09',
  '2025-01-20',
  '2025-02-17',
  '2025-04-18',
  '2025-05-26',
  '2025-06-19',
  '2025-07-04',
  '2025-09-01',
  '2025-11-27',
  '2025-12-25',
  // 2026
  '2026-01-01',
  '2026-01-19',
  '2026-02-16',
  '2026-04-03',
  '2026-05-25',
  '2026-06-19',
  '2026-07-03',
  '2026-09-07',
  '2026-11-26',
  '2026-12-25',
  // 2027
  '2027-01-01',
  '2027-01-18',
  '2027-02-15',
  '2027-03-26',
  '2027-05-31',
  '2027-06-18',
  '2027-07-05',
  '2027-09-06',
  '2027-11-25',
  '2027-12-24',
])

/** Half days close at 13:00 ET. */
const HALF_DAYS: ReadonlySet<string> = new Set([
  '2025-07-03',
  '2025-11-28',
  '2025-12-24',
  '2026-11-27',
  '2026-12-24',
  '2027-11-26',
])

const COVERED_YEARS = new Set([2025, 2026, 2027])

const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  weekday: 'short',
})

export interface EasternTime {
  /** `YYYY-MM-DD` in New York. */
  date: string
  /** Minutes past midnight in New York. */
  minutes: number
  /** 0 = Sunday. */
  weekday: number
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

/** Convert an instant to wall-clock time in New York. */
export function toEastern(instant: string | number | Date): EasternTime {
  const parts = ET.formatToParts(new Date(instant))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '00'

  // `hour12: false` renders midnight as 24 in some environments.
  const hour = Number(get('hour')) % 24

  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: hour * 60 + Number(get('minute')),
    weekday: WEEKDAY_INDEX[get('weekday')] ?? 0,
  }
}

/** Whether the holiday calendar covers this date at all. */
export function isKnownHolidayYear(date: string): boolean {
  return COVERED_YEARS.has(Number(date.slice(0, 4)))
}

export function isHoliday(date: string): boolean {
  return HOLIDAYS.has(date)
}

export function isHalfDay(date: string): boolean {
  return HALF_DAYS.has(date)
}

/** The close for a given trading day, in minutes past Eastern midnight. */
export function closeMinutes(date: string): number {
  return isHalfDay(date) ? 13 * 60 : REGULAR_CLOSE
}

/**
 * The session an instant falls in.
 *
 * Pass the **observation's** timestamp to describe the observation, or the
 * current time to describe the market. They answer different questions and the
 * caller must not conflate them.
 */
export function sessionAt(instant: string | number | Date): MarketSession {
  const et = toEastern(instant)

  if (et.weekday === 0 || et.weekday === 6) return 'closed'
  if (isHoliday(et.date)) return 'holiday'

  const close = closeMinutes(et.date)
  if (et.minutes < PRE_OPEN) return 'closed'
  if (et.minutes < REGULAR_OPEN) return 'pre'
  if (et.minutes < close) return 'open'
  if (et.minutes < POST_CLOSE) return 'post'
  return 'closed'
}

/**
 * Whether an observation is from the trading day currently in progress.
 *
 * The question behind "is this price current?". A Friday close read on Sunday
 * is a real observation from a *previous* session, and the interface must not
 * imply otherwise — so this compares the Eastern calendar dates rather than the
 * elapsed hours, which would call Friday 16:00 "recent" at Sunday 09:00.
 */
export function isSameTradingDay(
  observedAt: string | number | Date,
  now: string | number | Date = Date.now(),
): boolean {
  return toEastern(observedAt).date === toEastern(now).date
}

/** Whether a calendar date is one the US equity market trades on. */
export function isTradingDay(date: string): boolean {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  if (weekday === 0 || weekday === 6) return false
  return !isHoliday(date)
}

/**
 * How many trading sessions have *closed* since a given date.
 *
 * The question this answers is "should there be a newer observation by now?",
 * which elapsed hours cannot answer: a Friday NAV read on Monday morning is the
 * newest NAV that exists, while the same three days spanning midweek would mean
 * two missed strikes.
 *
 * Counts days strictly after `date` whose close has already passed. The day of
 * `date` itself never counts — an observation cannot be stale relative to its
 * own session — and today counts only once its close is behind us.
 *
 * Bounded at 30 iterations: beyond a month the exact figure stops mattering and
 * an unbounded loop over a malformed date would not.
 */
export function completedSessionsSince(
  date: string,
  now: string | number | Date = Date.now(),
): number {
  const today = toEastern(now)
  const nowMinutes = today.minutes

  let count = 0
  const cursor = new Date(`${date}T12:00:00Z`)

  for (let i = 0; i < 30; i += 1) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    const day = cursor.toISOString().slice(0, 10)
    if (day > today.date) break
    if (!isTradingDay(day)) continue
    // Today's session only counts once it has actually closed.
    if (day === today.date && nowMinutes < closeMinutes(day)) continue
    count += 1
  }

  return count
}

/** A plain-language description of the market right now. */
export function describeSession(session: MarketSession, at: string | number | Date): string {
  const et = toEastern(at)
  switch (session) {
    case 'pre':
      return 'Pre-market'
    case 'open':
      return isHalfDay(et.date) ? 'Open — early close today' : 'Market open'
    case 'post':
      return 'After hours'
    case 'holiday':
      return 'Market holiday'
    case 'closed':
      return 'Market closed'
  }
}

/**
 * When the session next changes, as an ISO instant.
 *
 * Used by the status chip to count down. Approximate past the next boundary —
 * it walks forward a day at a time rather than modelling the whole calendar —
 * which is all a "next change" needs to be.
 */
export function nextSessionChange(at: string | number | Date = Date.now()): string {
  const start = new Date(at)
  const et = toEastern(start)
  const current = sessionAt(start)

  const boundaries = [PRE_OPEN, REGULAR_OPEN, closeMinutes(et.date), POST_CLOSE]
  const next = boundaries.find((b) => b > et.minutes)

  if (next !== undefined && current !== 'closed' && current !== 'holiday') {
    return new Date(start.getTime() + (next - et.minutes) * 60_000).toISOString()
  }

  // Otherwise the next opening: walk forward to the next session day's 04:00 ET.
  let cursor = start
  for (let i = 0; i < 10; i++) {
    cursor = new Date(cursor.getTime() + 24 * 60 * 60_000)
    const day = toEastern(cursor)
    if (day.weekday === 0 || day.weekday === 6 || isHoliday(day.date)) continue
    return new Date(cursor.getTime() + (PRE_OPEN - day.minutes) * 60_000).toISOString()
  }
  return new Date(start.getTime() + 24 * 60 * 60_000).toISOString()
}
