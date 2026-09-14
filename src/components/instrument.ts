/**
 * Saying what an instrument is, and when its price was struck.
 *
 * A watchlist and a portfolio are both lists of rows that look identical, and
 * in a mixed holding they are not. `AAPL 254.30 +0.8%` is a trade that happened
 * a moment ago; `FXAIX 218.44 +0.8%` is a net asset value struck after
 * yesterday's close and unchanged until tonight. Rendered the same way, the
 * second row silently borrows the first row's immediacy.
 *
 * These helpers produce the two short pieces of text that stop that happening —
 * what kind of thing the row is, and what instant its figure describes. Both
 * are deliberately terse: this text sits under a ticker in a dense table, and a
 * sentence there would be ignored where three words are read.
 */

import { fmtDate } from '../core/format.ts'
import { describe } from '../domain/instruments.ts'
import { completedSessionsSince } from '../providers/live/marketSession.ts'
import type { AssetClass, Quote } from '../domain/types.ts'

/** What to call each kind of thing in a row, in the fewest useful words. */
const KIND_LABEL: Record<AssetClass, string> = {
  equity: 'Stock',
  etf: 'ETF',
  mutual_fund: 'Mutual fund',
  index: 'Index',
  volatility: 'Volatility index',
  rate: 'Rate',
  commodity: 'Commodity',
  currency: 'Currency index',
  crypto: 'Crypto',
  cash: 'Cash',
}

export function kindLabel(assetClass: AssetClass): string {
  return KIND_LABEL[assetClass]
}

/**
 * The line under a ticker.
 *
 * A company's name is the most useful thing to show for a stock, and it is what
 * the fundamentals provider supplies. For everything else there is no company,
 * so the kind of instrument is shown instead — which is also the fact a reader
 * needs in order to interpret the rest of the row correctly.
 */
export function subLabel(symbol: string, companyName?: string): string {
  const definition = describe(symbol)
  if (!definition) return companyName ?? ''

  if (definition.assetClass === 'equity' || definition.assetClass === 'etf') {
    return companyName ?? definition.name
  }
  // A fund the registry only inferred has no name beyond its ticker, so the
  // kind carries the whole message.
  return definition.name === symbol
    ? kindLabel(definition.assetClass)
    : `${kindLabel(definition.assetClass)} · ${definition.name}`
}

/**
 * What instant the figure on this row describes, where that is not "now".
 *
 * Returns null for a continuously traded instrument inside its own session:
 * there the price *is* current, the provenance chip already says so, and a
 * redundant qualifier on every equity row would bury the ones that matter.
 *
 * Everything else gets three or four words. A NAV says so by name, because
 * "NAV" is the word that tells a reader the number cannot move until tonight.
 */
export function observationNote(quote: Quote | undefined, now: number = Date.now()): string | null {
  if (!quote) return null

  const definition = describe(quote.symbol)
  const asOf = quote.provenance.asOf
  const date = Date.parse(asOf)
  if (!Number.isFinite(date)) return null

  if (definition?.quoteBehaviour === 'nav') {
    return isNavStale(asOf, now) ? `NAV ${fmtDate(asOf)} · stale` : `NAV ${fmtDate(asOf)}`
  }

  if (definition?.quoteBehaviour === 'daily_reference') {
    return `Close ${fmtDate(asOf)}`
  }

  // A traded instrument observed on an earlier day: the last print before the
  // market closed. Same day, no note — the chip carries it.
  const sameDay =
    new Date(date).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10)
  return sameDay ? null : `Last trade ${fmtDate(asOf)}`
}

/**
 * Whether a NAV is older than it should be.
 *
 * A fund strikes one NAV per trading day, published that evening. So Friday's
 * NAV read on Monday morning is not stale — it is the newest NAV that exists,
 * and flagging it would train the reader to ignore the flag. What *is* stale is
 * a NAV with completed sessions behind it whose strikes never arrived.
 *
 * The threshold is two completed sessions rather than one, deliberately.
 * Publication lags by a few hours and can slip past midnight; one missed
 * session is within the noise of when a provider posts, two is a gap. Erring
 * towards silence keeps the flag meaningful when it does appear.
 */
export function isNavStale(asOf: string, now: number = Date.now()): boolean {
  return completedSessionsSince(asOf.slice(0, 10), now) >= 2
}

/**
 * Whether a row should be shown intraday columns at all.
 *
 * A mutual fund has no volume, no intraday high or low, and no bid — not
 * "unknown", but *nonexistent*. A blank cell is the correct rendering; a zero
 * or a dash borrowed from a missing-data convention would suggest the number
 * exists and we failed to fetch it.
 */
export function hasIntradayDetail(symbol: string): boolean {
  return describe(symbol)?.quoteBehaviour === 'continuous'
}

/**
 * A one-line summary of how consistently a set of rows is marked.
 *
 * A portfolio holding both stocks and mutual funds has no single "as of"
 * instant, and a total presented without that qualification implies one. This
 * produces the qualification: what the mixture is, in a clause.
 */
export function markConsistency(
  quotes: readonly Quote[],
  now: number = Date.now(),
): { mixed: boolean; note: string } | null {
  if (quotes.length === 0) return null

  const navs = quotes.filter((q) => describe(q.symbol)?.quoteBehaviour === 'nav')
  const staleNavs = navs.filter((q) => isNavStale(q.provenance.asOf, now))
  const stale = quotes.filter((q) => {
    const definition = describe(q.symbol)
    if (!definition || definition.quoteBehaviour !== 'continuous') return false
    return (
      new Date(Date.parse(q.provenance.asOf)).toISOString().slice(0, 10) !==
      new Date(now).toISOString().slice(0, 10)
    )
  })

  if (navs.length === 0 && stale.length === 0) return null

  const parts: string[] = []
  if (navs.length > 0) {
    const dates = [...new Set(navs.map((q) => fmtDate(q.provenance.asOf)))]
    parts.push(
      `${navs.length} ${navs.length === 1 ? 'holding is' : 'holdings are'} priced at NAV (${dates.join(', ')}), struck once per business day`,
    )
  }
  if (staleNavs.length > 0) {
    // A NAV that has missed strikes is a different problem from a NAV that is
    // simply last night's, and a total built on one deserves saying so.
    parts.push(
      `${staleNavs.length} of those ${staleNavs.length === 1 ? 'NAV is' : 'NAVs are'} older than the last published session`,
    )
  }
  if (stale.length > 0) {
    parts.push(
      `${stale.length} ${stale.length === 1 ? 'holding shows its' : 'holdings show their'} last trade from a previous session`,
    )
  }

  return {
    mixed: true,
    note: `Not every position is marked at the same instant: ${parts.join('; ')}.`,
  }
}
