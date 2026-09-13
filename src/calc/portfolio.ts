/**
 * Portfolio mathematics.
 *
 * Positions are derived from lots and quotes; nothing here is stored. That
 * keeps a single source of truth (the lots the user entered) and means a
 * price refresh recomputes the whole book consistently.
 */

import type {
  AllocationSlice,
  Instrument,
  Lot,
  PortfolioSummary,
  Position,
  Quote,
} from '../domain/types.ts'

export interface PositionInputs {
  lots: readonly Lot[]
  quotes: ReadonlyMap<string, Quote>
  instruments: ReadonlyMap<string, Instrument>
  /** Annual dividend per share, by symbol, where known. */
  dividends?: ReadonlyMap<string, number>
}

/**
 * Aggregate lots into positions.
 *
 * Multiple lots of the same symbol combine into one position with a
 * share-weighted average cost. Symbols with no quote are still returned so
 * the holding is visible — the UI shows the missing price explicitly rather
 * than silently dropping the position and understating the book.
 */
export function buildPositions(inputs: PositionInputs): Position[] {
  const { lots, quotes, instruments, dividends } = inputs

  const grouped = new Map<string, { shares: number; cost: number }>()
  for (const lot of lots) {
    if (!Number.isFinite(lot.shares) || lot.shares === 0) continue
    const key = lot.symbol.toUpperCase()
    const entry = grouped.get(key) ?? { shares: 0, cost: 0 }
    entry.shares += lot.shares
    entry.cost += lot.shares * (Number.isFinite(lot.costBasis) ? lot.costBasis : 0)
    grouped.set(key, entry)
  }

  const positions: Position[] = []
  for (const [symbol, { shares, cost }] of grouped) {
    if (shares === 0) continue
    const quote = quotes.get(symbol)
    const instrument = instruments.get(symbol)
    const price = quote?.last ?? 0
    const marketValue = price * shares
    const avgCost = cost / shares
    const gainLoss = marketValue - cost
    const dayChange = (quote?.change ?? 0) * shares
    const priorValue = marketValue - dayChange
    const dividendPerShare = dividends?.get(symbol)

    positions.push({
      symbol,
      name: instrument?.name ?? symbol,
      shares,
      costBasis: avgCost,
      price,
      marketValue,
      gainLoss,
      gainLossPct: cost > 0 ? (gainLoss / cost) * 100 : 0,
      dayChange,
      dayChangePct: priorValue > 0 ? (dayChange / priorValue) * 100 : 0,
      weight: 0, // filled in below, once the book total is known
      ...(instrument?.sector ? { sector: instrument.sector } : {}),
      ...(instrument?.industry ? { industry: instrument.industry } : {}),
      ...(dividendPerShare !== undefined && price > 0
        ? {
            dividendYield: (dividendPerShare / price) * 100,
            annualDividendIncome: dividendPerShare * shares,
          }
        : {}),
    })
  }

  const total = positions.reduce((acc, p) => acc + p.marketValue, 0)
  if (total > 0) {
    for (const p of positions) p.weight = (p.marketValue / total) * 100
  }

  return positions.sort((a, b) => b.marketValue - a.marketValue)
}

export function summarise(positions: readonly Position[]): PortfolioSummary {
  let totalValue = 0
  let totalCost = 0
  let dayPnl = 0
  let dividendIncome = 0

  for (const p of positions) {
    totalValue += p.marketValue
    totalCost += p.costBasis * p.shares
    dayPnl += p.dayChange
    dividendIncome += p.annualDividendIncome ?? 0
  }

  const priorValue = totalValue - dayPnl
  const totalGainLoss = totalValue - totalCost

  return {
    totalValue,
    totalCost,
    dayPnl,
    dayPnlPct: priorValue > 0 ? (dayPnl / priorValue) * 100 : 0,
    totalGainLoss,
    totalGainLossPct: totalCost > 0 ? (totalGainLoss / totalCost) * 100 : 0,
    dividendIncome,
    positionCount: positions.length,
  }
}

/** Group positions into allocation slices by an arbitrary key. */
export function allocate(
  positions: readonly Position[],
  keyOf: (p: Position) => string,
  labelOf: (p: Position) => string = keyOf,
): AllocationSlice[] {
  const total = positions.reduce((acc, p) => acc + p.marketValue, 0)
  const buckets = new Map<string, { label: string; value: number; dayChange: number }>()

  for (const p of positions) {
    const key = keyOf(p) || 'unclassified'
    const bucket = buckets.get(key) ?? {
      label: labelOf(p) || 'Unclassified',
      value: 0,
      dayChange: 0,
    }
    bucket.value += p.marketValue
    bucket.dayChange += p.dayChange
    buckets.set(key, bucket)
  }

  return [...buckets.entries()]
    .map(([key, b]) => {
      const prior = b.value - b.dayChange
      return {
        key,
        label: b.label,
        value: b.value,
        weight: total > 0 ? (b.value / total) * 100 : 0,
        changePct: prior > 0 ? (b.dayChange / prior) * 100 : 0,
      }
    })
    .sort((a, b) => b.value - a.value)
}

/**
 * Herfindahl–Hirschman concentration index over position weights, 0..10,000.
 * Above ~2,500 is conventionally read as concentrated. Reported as an
 * observed statistic, never as a verdict.
 */
export function concentrationIndex(positions: readonly Position[]): number | null {
  if (positions.length === 0) return null
  return positions.reduce((acc, p) => acc + p.weight ** 2, 0)
}

/** Weight held in the largest `n` positions, in percent. */
export function topNWeight(positions: readonly Position[], n: number): number | null {
  if (positions.length === 0) return null
  return [...positions]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, n)
    .reduce((acc, p) => acc + p.weight, 0)
}

/**
 * Portfolio-weighted average of a per-symbol metric.
 * Positions missing the metric are excluded and the weights renormalised, so
 * a partially-covered book does not silently read as a low average.
 */
export function weightedAverage(
  positions: readonly Position[],
  metric: (p: Position) => number | null | undefined,
): { value: number; coverage: number } | null {
  let weighted = 0
  let weight = 0
  for (const p of positions) {
    const m = metric(p)
    if (m === null || m === undefined || !Number.isFinite(m)) continue
    weighted += m * p.weight
    weight += p.weight
  }
  if (weight === 0) return null
  return { value: weighted / weight, coverage: weight }
}
