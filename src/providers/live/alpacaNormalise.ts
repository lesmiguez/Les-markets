/**
 * Alpaca response shapes onto the domain model.
 *
 * Pure, and separate from the transport, so every rule below is testable
 * against a fixture rather than against whatever the market is doing today.
 * Nothing above this layer sees an Alpaca field name.
 *
 * The judgements that matter here, each of which would otherwise put a
 * defensible-looking wrong number on a screen:
 *
 *  - **What "the price" is.** A snapshot carries a last trade, a bid/ask, a
 *    minute bar and two daily bars. They disagree, legitimately. The last
 *    *trade* is the price; a quote midpoint is not a transaction and a minute
 *    bar's close is a trade we already have.
 *  - **What the change is measured against.** The session change is against the
 *    *previous* daily bar's close, never against today's open — a stock that
 *    gapped up and drifted down would otherwise read as falling.
 *  - **Which day the daily bar is.** Alpaca's `dailyBar` is the session in
 *    progress during regular hours, and the last completed session once it has
 *    closed. Reading it as "today" on a Sunday attributes Friday's range to a
 *    day that has not happened.
 */

import type { Bar, MarketSession, PriceSeries, Quote, Timeframe } from '../../domain/types.ts'
import type { Provenance } from '../../domain/provenance.ts'
import { FEEDS, feedQuality, type AlpacaFeed } from './alpacaFeed.ts'
import { isSameTradingDay, sessionAt } from './marketSession.ts'
import { ALPACA_PROVIDER_NAME } from './alpacaClient.ts'

// -----------------------------------------------------------------------------
// Wire shapes — exactly what the documented endpoints return.
// -----------------------------------------------------------------------------

export interface AlpacaTrade {
  /** Timestamp, RFC-3339 with nanoseconds. */
  t: string
  /** Price. */
  p: number
  /** Size. */
  s?: number
  /** Exchange code. */
  x?: string
}

export interface AlpacaQuote {
  t: string
  /** Bid price / size. */
  bp: number
  bs?: number
  /** Ask price / size. */
  ap: number
  as?: number
}

export interface AlpacaBar {
  t: string
  o: number
  h: number
  l: number
  c: number
  v?: number
  /** Volume-weighted average price. */
  vw?: number
  /** Trade count. */
  n?: number
}

export interface AlpacaSnapshot {
  latestTrade?: AlpacaTrade
  latestQuote?: AlpacaQuote
  minuteBar?: AlpacaBar
  dailyBar?: AlpacaBar
  prevDailyBar?: AlpacaBar
}

export interface SnapshotsResponse {
  /** Newer responses nest under `snapshots`; older ones are keyed at the root. */
  snapshots?: Record<string, AlpacaSnapshot>
}

export interface BarsResponse {
  bars?: Record<string, AlpacaBar[]>
  next_page_token?: string | null
}

// -----------------------------------------------------------------------------
// Provenance
// -----------------------------------------------------------------------------

/**
 * Provenance for one market observation.
 *
 * `asOf` is the exchange's timestamp for the observation, never the moment we
 * retrieved it. The session is derived from that same timestamp, so a Friday
 * close read on a Sunday is labelled a Friday regular-hours print — which is
 * what it is.
 *
 * **The quality follows the observation, not the feed.** A real-time feed only
 * produces a real-time figure while the market is trading; the same IEX print
 * read on a Sunday is a settled previous-session price, and a chip reading
 * `LIVE · IEX` beside it would assert a present tense that is false. Once the
 * observation is no longer in the current trading day it is `EOD · IEX`. The
 * number does not change. The claim about it does.
 */
export function marketProvenance(
  symbol: string,
  feed: AlpacaFeed,
  observedAt: string,
  retrievedAt: string,
  extra: { note?: string; dataType?: string } = {},
  now: number = Date.now(),
): Provenance {
  const descriptor = FEEDS[feed]
  const session = sessionAt(observedAt)
  const current = isSameTradingDay(observedAt, new Date(now).toISOString())

  return {
    provider: ALPACA_PROVIDER_NAME,
    source: extra.dataType ? `${symbol} · ${extra.dataType}` : symbol,
    sourceUrl: `https://app.alpaca.markets/trade/${encodeURIComponent(symbol)}`,
    retrievedAt,
    asOf: observedAt,
    quality: current ? feedQuality(feed) : 'eod',
    feed: descriptor.label,
    coverage: descriptor.coverage,
    session,
    ...(descriptor.delayMinutes > 0 ? { delayMinutes: descriptor.delayMinutes } : {}),
    note: extra.note ? `${descriptor.note} ${extra.note}` : descriptor.note,
  }
}

// -----------------------------------------------------------------------------
// Snapshots
// -----------------------------------------------------------------------------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Snapshots come back nested or flat depending on the endpoint's age. */
export function readSnapshots(body: SnapshotsResponse): Record<string, AlpacaSnapshot> {
  if (body.snapshots) return body.snapshots
  const { snapshots: _ignored, ...flat } = body as Record<string, unknown>
  return flat as Record<string, AlpacaSnapshot>
}

/**
 * A snapshot as a quote, or null where the response cannot support one.
 *
 * Returning null rather than a partial quote is deliberate: a price with no
 * previous close would render a change of zero, and "unchanged" is a claim.
 */
export function snapshotToQuote(
  symbol: string,
  snapshot: AlpacaSnapshot,
  feed: AlpacaFeed,
  retrievedAt: string,
  now: number = Date.now(),
): Quote | null {
  // The last *trade* is the price. A quote midpoint is not a transaction, and
  // a bar close is a trade already represented.
  const trade = snapshot.latestTrade
  const last = isNum(trade?.p) ? trade.p : undefined
  const observedAt = trade?.t
  if (last === undefined || !observedAt) return null

  // The reference for a session change is the last *completed* session's close.
  // During regular hours that is `prevDailyBar`; once the session has closed
  // and `dailyBar` has become the completed day, it is still `prevDailyBar`,
  // because the change being shown is that day's.
  const previousClose = isNum(snapshot.prevDailyBar?.c) ? snapshot.prevDailyBar.c : undefined
  if (previousClose === undefined || previousClose === 0) return null

  const daily = snapshot.dailyBar
  // Attribute the daily range only when the daily bar belongs to the same
  // trading day as the trade. Otherwise it is a previous session's range and
  // showing it as today's high and low is a fabrication.
  const dailyIsCurrent = daily?.t ? isSameTradingDay(daily.t, observedAt) : false

  const change = last - previousClose
  const changePct = (change / previousClose) * 100

  return {
    symbol,
    last,
    change: round(change, 4),
    changePct: round(changePct, 2),
    previousClose,
    ...(dailyIsCurrent && isNum(daily?.o) ? { open: daily.o } : {}),
    ...(dailyIsCurrent && isNum(daily?.h) ? { high: daily.h } : {}),
    ...(dailyIsCurrent && isNum(daily?.l) ? { low: daily.l } : {}),
    ...(dailyIsCurrent && isNum(daily?.v) ? { volume: daily.v } : {}),
    ...(dailyIsCurrent && isNum(daily?.h) && isNum(daily?.l)
      ? { dayRange: [daily.l, daily.h] as [number, number] }
      : {}),
    currency: 'USD',
    provenance: marketProvenance(
      symbol,
      feed,
      observedAt,
      retrievedAt,
      {
        dataType: 'last trade',
        ...(isSameTradingDay(observedAt, new Date(now).toISOString())
          ? {}
          : {
              note: 'This is the most recent trade, from a previous session — not a current price.',
            }),
      },
      now,
    ),
  }
}

// -----------------------------------------------------------------------------
// Bars
// -----------------------------------------------------------------------------

export function toBar(bar: AlpacaBar): Bar | null {
  if (!isNum(bar.o) || !isNum(bar.h) || !isNum(bar.l) || !isNum(bar.c)) return null
  const t = Date.parse(bar.t)
  if (!Number.isFinite(t)) return null
  return { t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, ...(isNum(bar.v) ? { v: bar.v } : {}) }
}

export function barsToSeries(
  symbol: string,
  timeframe: Timeframe,
  bars: readonly AlpacaBar[],
  feed: AlpacaFeed,
  retrievedAt: string,
  baseline?: number,
  now: number = Date.now(),
): PriceSeries {
  const normalised = bars
    .map(toBar)
    .filter((b): b is Bar => b !== null)
    .sort((a, b) => a.t - b.t)

  const lastBar = normalised[normalised.length - 1]
  const observedAt = lastBar ? new Date(lastBar.t).toISOString() : retrievedAt

  return {
    symbol,
    timeframe,
    bars: normalised,
    ...(baseline !== undefined ? { baseline } : {}),
    provenance: marketProvenance(
      symbol,
      feed,
      observedAt,
      retrievedAt,
      { dataType: `${timeframe} bars`, note: `${normalised.length} bars.` },
      now,
    ),
  }
}

// -----------------------------------------------------------------------------
// Timeframe policy
// -----------------------------------------------------------------------------

export interface BarRequest {
  /** Alpaca's `timeframe` parameter. */
  timeframe: string
  /** How far back to ask, in days. */
  lookbackDays: number
  /** Upper bound on bars returned. */
  limit: number
  /** Which feed intent this range wants. */
  intent: 'current' | 'context'
}

/**
 * Bar interval and lookback for each range the interface offers.
 *
 * Centralised because the wrong choice fails in two expensive directions: a
 * five-year chart built from minute bars is hundreds of thousands of rows for a
 * line a few hundred pixels wide, and a one-day chart built from daily bars is
 * a single point.
 *
 * The intent matters too. An intraday chart is asking "what is happening", so
 * it takes the real-time single-venue feed; anything longer is asking "what has
 * happened", where consolidated completeness beats a 15-minute lead.
 */
export const BAR_POLICY: Record<Timeframe, BarRequest> = {
  '1D': { timeframe: '5Min', lookbackDays: 4, limit: 400, intent: 'current' },
  '5D': { timeframe: '15Min', lookbackDays: 9, limit: 400, intent: 'current' },
  '1M': { timeframe: '1Hour', lookbackDays: 35, limit: 400, intent: 'context' },
  '6M': { timeframe: '1Day', lookbackDays: 190, limit: 260, intent: 'context' },
  YTD: { timeframe: '1Day', lookbackDays: 370, limit: 400, intent: 'context' },
  '1Y': { timeframe: '1Day', lookbackDays: 380, limit: 400, intent: 'context' },
  '5Y': { timeframe: '1Week', lookbackDays: 1835, limit: 300, intent: 'context' },
  MAX: { timeframe: '1Month', lookbackDays: 7300, limit: 300, intent: 'context' },
}

/**
 * Trim bars to the window the timeframe actually names.
 *
 * The request asks for a little more than the range needs — a 1D chart asks for
 * four days so a Monday morning still has Friday to anchor against — and this
 * cuts it back so the chart shows the period it claims to.
 */
export function windowBars(bars: readonly Bar[], timeframe: Timeframe, now = Date.now()): Bar[] {
  if (timeframe === 'MAX') return [...bars]

  if (timeframe === 'YTD') {
    const jan1 = Date.UTC(new Date(now).getUTCFullYear(), 0, 1)
    return bars.filter((b) => b.t >= jan1)
  }

  if (timeframe === '1D') {
    // The most recent session present, whichever day that is — so a chart
    // opened at the weekend shows Friday rather than an empty axis.
    const last = bars[bars.length - 1]
    if (!last) return []
    const day = new Date(last.t).toISOString().slice(0, 10)
    return bars.filter((b) => new Date(b.t).toISOString().slice(0, 10) === day)
  }

  const spans: Partial<Record<Timeframe, number>> = {
    '5D': 5,
    '1M': 31,
    '6M': 183,
    '1Y': 366,
    '5Y': 1827,
  }
  const days = spans[timeframe]
  if (days === undefined) return [...bars]
  const cutoff = now - days * 24 * 60 * 60 * 1000
  return bars.filter((b) => b.t >= cutoff)
}

/** The session a set of bars ends in, for the series provenance. */
export function seriesSession(bars: readonly Bar[]): MarketSession | undefined {
  const last = bars[bars.length - 1]
  return last ? sessionAt(last.t) : undefined
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}
