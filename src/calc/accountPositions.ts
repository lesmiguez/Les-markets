/**
 * Imported holdings, priced.
 *
 * Deliberately a second builder alongside `buildPositions` rather than a
 * conversion into it, because the two have different inputs and must not be
 * made to look alike.
 *
 * `buildPositions` aggregates **lots**: individual purchases with an
 * acquisition date, which the owner entered. A positions export has no lots.
 * It reports a position with a `Cost basis total` and an `Average cost basis`
 * — aggregates across however many purchases there were, with no dates. Feeding
 * those through the lot path would mean manufacturing one synthetic lot per
 * position, and a synthetic acquisition date is not a display artefact: it
 * decides long- versus short-term treatment, and it would be wrong.
 *
 * So imported holdings keep position-level cost basis, and the type below says
 * so. The two builders meet in the view, not in the data.
 *
 * ## Two provenances, never merged
 *
 * Every position carries `ownership` — where the *holding* came from — and the
 * view reads the price provenance off the quote. They answer different
 * questions and go stale at different speeds: an import is as of the day the
 * file was produced, while the price beside it may be seconds old. A single
 * label cannot carry both without losing one of them.
 */

import type { HoldingProvenance, HoldingClass, NormalizedHolding } from '../accounts/types.ts'
import type { Instrument, Quote } from '../domain/types.ts'
import { collidesWithMarketReference, needsPricing } from '../accounts/classify.ts'

/**
 * Where a position's value came from.
 *
 * The distinction the interface must never blur. `calculated` is LES Markets'
 * own arithmetic against its own mark. `reported` is the institution's figure,
 * used only where no independent value *can* be computed — which is the case
 * for a core money-market position, where the export gives a value and leaves
 * the unit count blank.
 */
export type ValueBasis =
  /** quantity × our mark. */
  | 'calculated'
  /** The institution's own figure, because no independent value is possible. */
  | 'reported'
  /** Neither side produced a value. */
  | 'none'

export interface AccountPosition {
  accountId: string
  accountName: string
  /** Masked. Never an account number. */
  accountMask: string
  symbol?: string
  /** Display name, from the institution. */
  name: string
  holdingClass: HoldingClass
  /** Units held, where the export stated one. Absent is not zero. */
  quantity?: number
  /** Position-level cost basis. **Not** lot detail — see the file comment. */
  costBasis?: number
  /** The institution's average cost per unit, where it supplied one. */
  averageCost?: number
  /** Our mark, where we have one. */
  price?: number
  /** What this position is worth, and who says so. */
  value?: number
  valueBasis: ValueBasis
  /** Change in value over the quote's session, where we priced it ourselves. */
  dayChange?: number
  dayChangePct?: number
  /** Unrealised gain against the position cost basis, where both are known. */
  gainLoss?: number
  gainLossPct?: number
  /** Share of the book this position represents, in percentage points. */
  weight: number
  /** The institution's own figures, as of the export. Never current. */
  reported: NormalizedHolding['reported']
  /** Where the *holding* came from. Never where the price came from. */
  ownership: HoldingProvenance
  /** Why there is no independent mark, where there is none. */
  priceNote?: string
  sector?: string
  industry?: string
}

export interface AccountPositionInputs {
  holdings: readonly NormalizedHolding[]
  /** Account id → display name and masked number. */
  accounts: ReadonlyMap<string, { name: string; maskedNumber: string }>
  quotes: ReadonlyMap<string, Quote>
  instruments?: ReadonlyMap<string, Instrument>
}

/**
 * Turn imported holdings into priced positions.
 *
 * One position per holding, **not** one per symbol. The same fund held in a
 * taxable account and in a Roth is two positions with two tax treatments, and
 * collapsing them would destroy the distinction the account dimension exists
 * to preserve.
 */
export function buildAccountPositions(inputs: AccountPositionInputs): AccountPosition[] {
  const { holdings, accounts, quotes, instruments } = inputs

  const positions = holdings.map((holding): AccountPosition => {
    const account = accounts.get(holding.accountId)
    const quote = holding.symbol ? quotes.get(holding.symbol.toUpperCase()) : undefined
    const instrument = holding.symbol ? instruments?.get(holding.symbol.toUpperCase()) : undefined
    const reportedValue = holding.reported.value

    const valued = valueOf(holding, quote, reportedValue)
    const cost = holding.costBasis ?? holding.reported.costBasisTotal
    const gainLoss =
      valued.value !== undefined && cost !== undefined ? valued.value - cost : undefined

    // A day change is only meaningful where we struck the mark ourselves. The
    // institution's own day figure is retained in `reported` and is as-of the
    // export, so presenting it here would age into a lie overnight.
    const dayChange =
      valued.basis === 'calculated' && quote && holding.quantity !== undefined
        ? quote.change * holding.quantity
        : undefined
    const priorValue =
      dayChange !== undefined && valued.value !== undefined ? valued.value - dayChange : undefined

    return {
      accountId: holding.accountId,
      accountName: account?.name ?? holding.accountId,
      accountMask: account?.maskedNumber ?? '····',
      ...(holding.symbol ? { symbol: holding.symbol } : {}),
      // The institution's own description wins over the instrument registry's
      // name. It is the more authoritative statement about *this row*: the
      // registry knows `CL` as WTI crude, and the row in front of us says
      // COLGATE PALMOLIVE CO, which is what the owner holds and what their
      // statement calls it.
      name: holding.description || instrument?.name || (holding.symbol ?? 'Unnamed holding'),
      holdingClass: holding.holdingClass,
      ...(holding.quantity !== undefined ? { quantity: holding.quantity } : {}),
      ...(cost !== undefined ? { costBasis: cost } : {}),
      ...(holding.reported.averageCostBasis !== undefined
        ? { averageCost: holding.reported.averageCostBasis }
        : {}),
      ...(quote ? { price: quote.last } : {}),
      ...(valued.value !== undefined ? { value: valued.value } : {}),
      valueBasis: valued.basis,
      ...(dayChange !== undefined ? { dayChange } : {}),
      ...(dayChange !== undefined && priorValue !== undefined && priorValue > 0
        ? { dayChangePct: (dayChange / priorValue) * 100 }
        : {}),
      ...(gainLoss !== undefined ? { gainLoss } : {}),
      ...(gainLoss !== undefined && cost !== undefined && cost > 0
        ? { gainLossPct: (gainLoss / cost) * 100 }
        : {}),
      weight: 0, // filled in below, once the book total is known
      reported: holding.reported,
      ownership: holding.provenance,
      ...(valued.note ? { priceNote: valued.note } : {}),
      ...(instrument?.sector ? { sector: instrument.sector } : {}),
      ...(instrument?.industry ? { industry: instrument.industry } : {}),
    }
  })

  const total = positions.reduce((acc, p) => acc + (p.value ?? 0), 0)
  if (total > 0) {
    for (const position of positions) position.weight = ((position.value ?? 0) / total) * 100
  }

  return positions.sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
}

/**
 * What a holding is worth, and on whose authority.
 *
 * The order of the branches is the policy. An independent mark wins wherever
 * one can be computed — that is the whole reason this application prices
 * anything itself. The institution's figure is used only where the arithmetic
 * is impossible, never merely because it is convenient or because it disagrees.
 */
function valueOf(
  holding: NormalizedHolding,
  quote: Quote | undefined,
  reportedValue: number | undefined,
): { value?: number; basis: ValueBasis; note?: string } {
  // Cash is its own value. There is nothing to mark.
  if (holding.holdingClass === 'cash') {
    return reportedValue === undefined
      ? { basis: 'none', note: 'No balance was reported.' }
      : { value: reportedValue, basis: 'reported' }
  }

  if (quote && holding.quantity !== undefined && needsPricing(holding.holdingClass)) {
    return { value: quote.last * holding.quantity, basis: 'calculated' }
  }

  // A ticker that means something else in the market-data registry is never
  // priced from it. See `collidesWithMarketReference`.
  if (collidesWithMarketReference(holding.symbol) && reportedValue !== undefined) {
    return {
      value: reportedValue,
      basis: 'reported',
      note: `${holding.symbol} names both a listed company and a market reference LES Markets tracks, so it is not priced automatically — the value shown is the institution's.`,
    }
  }

  if (reportedValue === undefined) {
    return {
      basis: 'none',
      note: holding.symbol
        ? `No price is available for ${holding.symbol} and the export carried no value.`
        : 'This security could not be identified, and the export carried no value.',
    }
  }

  // A value with no unit count. The export does this for a core money-market
  // position, and the missing number cannot be recovered: dividing the value by
  // an assumed $1.00 NAV would invent a quantity, and a money-market fund is
  // exactly the instrument whose NAV must not be assumed.
  if (holding.quantity === undefined) {
    return {
      value: reportedValue,
      basis: 'reported',
      note: 'The export gave a value with no unit count, so this is the institution’s figure rather than an independent mark.',
    }
  }

  if (!needsPricing(holding.holdingClass)) {
    return {
      value: reportedValue,
      basis: 'reported',
      note: 'This security could not be identified well enough to price independently.',
    }
  }

  return {
    value: reportedValue,
    basis: 'reported',
    note: holding.symbol
      ? `No current price is available for ${holding.symbol}.`
      : 'No independent price is available.',
  }
}

export interface AccountBookSummary {
  /** Everything, however it was valued. */
  totalValue: number
  /** The part LES Markets marked itself. */
  calculatedValue: number
  /**
   * The part carried at the institution's own figure.
   *
   * The honest measure of how much of the total is not independently verified,
   * and the number that stops "total value" reading as "we checked all of this".
   */
  reportedValue: number
  /** Positions with no value at all, from either side. */
  unvaluedCount: number
  totalCost: number
  dayPnl: number
  totalGainLoss: number
  positionCount: number
  accountCount: number
}

export function summariseAccountBook(positions: readonly AccountPosition[]): AccountBookSummary {
  let totalValue = 0
  let calculatedValue = 0
  let reportedValue = 0
  let totalCost = 0
  let dayPnl = 0
  let unvaluedCount = 0

  for (const position of positions) {
    totalValue += position.value ?? 0
    if (position.valueBasis === 'calculated') calculatedValue += position.value ?? 0
    if (position.valueBasis === 'reported') reportedValue += position.value ?? 0
    if (position.valueBasis === 'none') unvaluedCount += 1
    totalCost += position.costBasis ?? 0
    dayPnl += position.dayChange ?? 0
  }

  return {
    totalValue,
    calculatedValue,
    reportedValue,
    unvaluedCount,
    totalCost,
    dayPnl,
    totalGainLoss: totalValue - totalCost,
    positionCount: positions.length,
    accountCount: new Set(positions.map((p) => p.accountId)).size,
  }
}

/** Symbols an imported book needs priced. Cash and unidentified rows are not asked. */
export function pricingSymbols(holdings: readonly NormalizedHolding[]): string[] {
  return [
    ...new Set(
      holdings
        .filter(
          (h) =>
            h.symbol !== undefined &&
            needsPricing(h.holdingClass) &&
            !collidesWithMarketReference(h.symbol),
        )
        .map((h) => (h.symbol as string).toUpperCase()),
    ),
  ]
}

// -----------------------------------------------------------------------------
// Allocation
// -----------------------------------------------------------------------------

/**
 * How a book can be sliced.
 *
 * `assetClass` exists because the other three are close to useless for an
 * imported portfolio. A book of index funds has no sector data at all, and a
 * sector view of it reads "100% Unclassified" — which teaches the reader that
 * the panel is broken rather than that the data is absent.
 */
export type AllocationBasis = 'assetClass' | 'sector' | 'industry' | 'holding'

/** Slice names for the asset-class view. */
export const CLASS_SLICE: Partial<Record<HoldingClass, string>> = {
  equity: 'Individual equities',
  etf: 'ETFs',
  mutual_fund: 'Mutual funds',
  money_market: 'Money market',
  cash: 'Cash',
  unclassified: 'Unresolved',
}

/** The one slice every fund and ETF lands in under a sector or industry view. */
export const FUND_SLICE = 'Funds (no look-through)'

/**
 * Whether we know what a holding is made of.
 *
 * True only for a single company. A fund or an ETF is a wrapper around holdings
 * LES Markets has no look-through data for, and splitting one across sectors
 * would mean inventing the split — a 60%-technology reading that came from
 * nowhere is worse than an honest "not available".
 */
export const hasLookThrough = (holdingClass: HoldingClass): boolean => holdingClass === 'equity'

/** The minimum a row needs to be bucketed. */
export interface AllocatableRow {
  holdingClass: HoldingClass
  symbol?: string
  name: string
  sector?: string
  industry?: string
}

/** Which slice a row belongs to, under a given basis. */
export function allocationBucket(basis: AllocationBasis, row: AllocatableRow): string {
  if (basis === 'assetClass') return CLASS_SLICE[row.holdingClass] ?? 'Other'
  if (basis === 'holding') return row.symbol ?? row.name
  if (row.holdingClass === 'cash') return 'Cash'
  if (!hasLookThrough(row.holdingClass)) return FUND_SLICE
  return (basis === 'sector' ? row.sector : row.industry) ?? 'Unclassified'
}

/** Share of a book held through funds, as a fraction of valued positions. */
export function fundShare(rows: readonly (AllocatableRow & { value?: number })[]): number {
  const total = rows.reduce((a, r) => a + (r.value ?? 0), 0)
  if (total <= 0) return 0
  const funds = rows
    .filter((r) => !hasLookThrough(r.holdingClass) && r.holdingClass !== 'cash')
    .reduce((a, r) => a + (r.value ?? 0), 0)
  return funds / total
}
