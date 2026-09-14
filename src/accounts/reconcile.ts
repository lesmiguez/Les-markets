/**
 * Two values for the same holding, and the difference between them.
 *
 * The institution says the position is worth one number. LES Markets multiplies
 * the share count by its own mark and gets another. Both are real, both are
 * correct by their own method, and they will rarely agree exactly.
 *
 * What this module refuses to do is pick a winner silently. The institution's
 * figure is not adopted as the mark — it was struck at the institution's own
 * time by the institution's own method, and overwriting a live IEX print with
 * an overnight brokerage number would be a downgrade disguised as agreement.
 * Nor is the difference called an error: at 10:30 on a Tuesday a mutual fund
 * marked at last night's NAV *should* differ from a brokerage statement, and
 * labelling that an error would train the reader to ignore the label.
 *
 * So both numbers are kept, the difference is computed, and the most likely
 * innocent explanation is named. "Reconciliation difference", never "pricing
 * error" — unless something is genuinely impossible, which §`impossible` below
 * is the only place that judgement is made.
 */

import type { Quote } from '../domain/types.ts'
import { describe } from '../domain/instruments.ts'
import { needsPricing } from './classify.ts'
import type { NormalizedHolding } from './types.ts'

/** How much of a gap is worth a reader's attention. */
const MATERIAL_PCT = 0.5
/** Below this the percentage is meaningless, so a tiny book is not flagged. */
const MATERIAL_ABS = 1

export type ReconciliationStatus =
  /** Within tolerance, or explained by a known timing difference. */
  | 'agrees'
  /** A real gap with a plausible innocent cause. Worth seeing, not alarming. */
  | 'differs'
  /** One side has no value. Nothing to compare. */
  | 'incomparable'
  /** Arithmetic that cannot be right whatever the timing. */
  | 'impossible'

export interface ReconciliationResult {
  symbol?: string
  description: string
  /** Absent when the source gave no unit count. Never defaulted to zero. */
  quantity?: number
  /** What the institution reported. */
  reportedValue?: number
  /** When the institution's figure was struck, where known. */
  reportedAsOf?: string
  /** quantity × our mark. */
  calculatedValue?: number
  /** The mark we used. */
  price?: number
  /** When our observation was made. */
  pricedAsOf?: string
  /** Where our mark came from: `Alpaca Market Data`, `Tiingo`. */
  pricedBy?: string
  difference?: number
  differencePct?: number
  status: ReconciliationStatus
  /** Plain-language reading. Never asserts fault without evidence. */
  explanation: string
}

/**
 * Reconcile one holding against a quote.
 *
 * `quote` is whatever the existing `MarketRouter` returned — this module does
 * no pricing of its own and has no opinion about which provider should have
 * answered. That is `routeFor`'s decision and it has already been made.
 */
export function reconcileHolding(
  holding: NormalizedHolding,
  quote: Quote | undefined,
): ReconciliationResult {
  const reportedValue = holding.reported.value
  const base = {
    ...(holding.symbol ? { symbol: holding.symbol } : {}),
    description: holding.description,
    ...(holding.quantity !== undefined ? { quantity: holding.quantity } : {}),
    ...(reportedValue !== undefined ? { reportedValue } : {}),
    ...(holding.provenance.asOf ? { reportedAsOf: holding.provenance.asOf } : {}),
  }

  // Cash is its own value. There is no mark to disagree with.
  if (holding.holdingClass === 'cash') {
    return {
      ...base,
      ...(reportedValue !== undefined ? { calculatedValue: reportedValue } : {}),
      status: 'agrees',
      explanation: 'Cash is carried at face value; there is nothing to price.',
    }
  }

  if (!needsPricing(holding.holdingClass)) {
    return {
      ...base,
      status: 'incomparable',
      explanation:
        'This security could not be identified well enough to price, so there is no independent value to compare.',
    }
  }

  if (!quote) {
    return {
      ...base,
      status: 'incomparable',
      explanation: holding.symbol
        ? `No current price is available for ${holding.symbol}, so only the institution's value is known.`
        : 'No symbol to price against.',
    }
  }

  // No quantity, no multiplication. A real export leaves the quantity column
  // blank on a core money-market position and reports only a value; there is
  // nothing to reconcile against without inventing the missing number, and
  // `value ÷ an assumed $1.00 NAV` is exactly that invention.
  if (holding.quantity === undefined) {
    return {
      ...base,
      price: quote.last,
      pricedAsOf: quote.provenance.asOf,
      pricedBy: quote.provenance.provider,
      status: 'incomparable',
      explanation: `The export carried no unit count for ${holding.symbol ?? 'this holding'}, so an independent value cannot be computed. The institution's own value is shown instead.`,
    }
  }

  const calculatedValue = round(holding.quantity * quote.last, 2)
  const priced = {
    calculatedValue,
    price: quote.last,
    pricedAsOf: quote.provenance.asOf,
    pricedBy: quote.provenance.provider,
  }

  if (reportedValue === undefined) {
    return {
      ...base,
      ...priced,
      status: 'incomparable',
      explanation: 'The import carried no value for this holding, so there is nothing to compare.',
    }
  }

  const difference = round(calculatedValue - reportedValue, 2)
  const differencePct =
    reportedValue === 0 ? 0 : round((difference / Math.abs(reportedValue)) * 100, 2)

  const impossible = impossibleReason(holding, quote, differencePct)
  if (impossible) {
    return {
      ...base,
      ...priced,
      difference,
      differencePct,
      status: 'impossible',
      explanation: impossible,
    }
  }

  const material = Math.abs(difference) >= MATERIAL_ABS && Math.abs(differencePct) >= MATERIAL_PCT
  if (!material) {
    return {
      ...base,
      ...priced,
      difference,
      differencePct,
      status: 'agrees',
      explanation: 'The two values agree within rounding.',
    }
  }

  return {
    ...base,
    ...priced,
    difference,
    differencePct,
    status: 'differs',
    explanation: explainDifference(holding, quote),
  }
}

/**
 * Why the two numbers plausibly differ.
 *
 * Every branch names a *timing or methodology* cause, because those are what
 * actually produce these gaps. None of them accuses anything of being wrong.
 */
function explainDifference(holding: NormalizedHolding, quote: Quote): string {
  const definition = holding.symbol ? describe(holding.symbol) : null
  const reportedDate = holding.provenance.asOf?.slice(0, 10)
  const pricedDate = quote.provenance.asOf.slice(0, 10)
  const differentDays = reportedDate !== undefined && reportedDate !== pricedDate

  if (definition?.quoteBehaviour === 'nav') {
    return differentDays
      ? `The export is dated ${reportedDate} and the NAV is from ${pricedDate}. A fund is priced once per business day, so the two describe different days.`
      : 'Both are NAV-based; a small gap usually means the export was produced before the NAV was struck.'
  }

  if (quote.provenance.feed === 'IEX') {
    return differentDays
      ? `The export is dated ${reportedDate} and the price is from ${pricedDate} — different sessions.`
      : 'The price is a real-time IEX print and the institution values positions on the consolidated close, so the two differ intraday.'
  }

  if (differentDays) {
    return `The export is dated ${reportedDate} and the price is from ${pricedDate}, so they describe different days.`
  }

  return 'The two sources price at different moments and by different methods; a gap is expected rather than a fault.'
}

/**
 * Arithmetic no amount of timing explains.
 *
 * The bar is deliberately high: this is the only status that implies something
 * is genuinely wrong, and using it loosely would make it worthless. A price
 * that differs by a factor of a hundred is a decimal or a currency error, not a
 * market move.
 */
function impossibleReason(
  holding: NormalizedHolding,
  quote: Quote,
  differencePct: number,
): string | null {
  const reportedPrice = holding.reported.price
  if (reportedPrice !== undefined && reportedPrice > 0 && quote.last > 0) {
    const ratio = quote.last / reportedPrice
    if (ratio > 50 || ratio < 0.02) {
      return `The price used (${quote.last}) and the price the institution reported (${reportedPrice}) differ by more than fiftyfold. That is a unit or identifier mismatch rather than a market move — this holding should not be trusted until it is checked.`
    }
  }
  if (Math.abs(differencePct) > 99.9 && holding.reported.value !== 0) {
    return 'The two values differ by effectively the whole position, which no timing difference explains. The security may have been matched to the wrong symbol.'
  }
  return null
}

// -----------------------------------------------------------------------------

export interface PortfolioReconciliation {
  results: readonly ReconciliationResult[]
  /** Sum of every institution-reported value present. */
  reportedTotal: number
  /** Sum of every value LES Markets could compute. */
  calculatedTotal: number
  /**
   * Value the institution reported for holdings we could not price.
   *
   * The honest measure of how incomplete our own total is — and the number that
   * stops "calculated total" reading as "portfolio value" when it is short.
   */
  unpricedReportedValue: number
  difference: number
  differencePct: number
  materialCount: number
  impossibleCount: number
}

export function reconcilePortfolio(
  holdings: readonly NormalizedHolding[],
  quotes: ReadonlyMap<string, Quote>,
): PortfolioReconciliation {
  const results = holdings.map((holding) =>
    reconcileHolding(
      holding,
      holding.symbol ? quotes.get(holding.symbol.toUpperCase()) : undefined,
    ),
  )

  const reportedTotal = sum(results.map((r) => r.reportedValue))
  const calculatedTotal = sum(results.map((r) => r.calculatedValue))
  const unpricedReportedValue = sum(
    results.filter((r) => r.calculatedValue === undefined).map((r) => r.reportedValue),
  )

  const difference = round(calculatedTotal - reportedTotal, 2)

  return {
    results,
    reportedTotal: round(reportedTotal, 2),
    calculatedTotal: round(calculatedTotal, 2),
    unpricedReportedValue: round(unpricedReportedValue, 2),
    difference,
    differencePct: reportedTotal === 0 ? 0 : round((difference / Math.abs(reportedTotal)) * 100, 2),
    materialCount: results.filter((r) => r.status === 'differs').length,
    impossibleCount: results.filter((r) => r.status === 'impossible').length,
  }
}

const sum = (values: ReadonlyArray<number | undefined>): number =>
  values.reduce<number>((acc, v) => acc + (v ?? 0), 0)

const round = (value: number, places: number): number => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}
