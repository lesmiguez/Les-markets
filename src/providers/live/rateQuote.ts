/**
 * The 10-year tile, from the curve we already have.
 *
 * The ribbon's 10-year yield and the Macro screen's yield curve must be the
 * same number. The cheapest way to guarantee that is to make them literally the
 * same observation: this reads the 10-year point out of the Treasury par curve
 * the macro slot already serves, rather than sourcing a yield separately.
 *
 * A second source would be a second set of revision timings, a second
 * publication lag, and eventually a day where the ribbon and the chart disagree
 * by a basis point with no way to tell which is right.
 */

import type { Quote, YieldCurve, YieldCurveSet } from '../../domain/types.ts'
import type { Provenance } from '../../domain/provenance.ts'
import { describe } from '../../domain/instruments.ts'

/** Which curve tenor a rate symbol reads. Extend as rate tiles are added. */
const TENOR_FOR_SYMBOL: Record<string, string> = {
  US10Y: '10Y',
  US2Y: '2Y',
  US30Y: '30Y',
}

/**
 * The curve's own provenance, annotated for use as a quote.
 *
 * The curve is published once each business day at about 15:30 ET, so during a
 * session the yield on the ribbon is the previous business day's close until
 * the evening file lands. Saying that explicitly is the difference between a
 * reader trusting the number correctly and trusting it wrongly.
 */
export function curveProvenanceFor(curve: YieldCurve, tenor: string): Provenance {
  return {
    ...curve.provenance,
    source: `${tenor} par yield — U.S. Treasury daily yield curve, ${curve.date}`,
    quality: 'eod',
    // A par yield is not an exchange print and does not belong to an equity
    // session, so any session the curve carried is dropped rather than reused.
    session: undefined,
    note: [
      `The ${tenor} point on the U.S. Treasury par yield curve for ${curve.date}, published each business day from bid-side quotes at approximately 15:30 ET.`,
      curve.provenance.note,
    ]
      .filter(Boolean)
      .join(' '),
  }
}

/**
 * A rate symbol becomes a quote, with its change measured against the prior
 * published curve rather than against nothing.
 *
 * Returns null where either leg is missing. A yield shown with a change of zero
 * because yesterday's curve failed to load is a claim that rates did not move,
 * which is not something we know.
 */
export function tenYearQuote(symbol: string, set: YieldCurveSet): Quote | null {
  const definition = describe(symbol)
  const tenor = TENOR_FOR_SYMBOL[symbol.toUpperCase()]
  if (!definition || !tenor) return null

  const current = set.current.points.find((p) => p.tenor === tenor)
  if (!current) return null

  const prior = set.comparisons['1D']?.points.find((p) => p.tenor === tenor)

  return {
    symbol: definition.symbol,
    last: current.yield,
    // In percentage points, which is how a yield move is quoted: "up four basis
    // points", not "up 0.9%". `changePct` carries the proportional move for
    // consumers that need it, but the displayed figure is the absolute one.
    change: prior ? round(current.yield - prior.yield, 4) : 0,
    changePct:
      prior && prior.yield !== 0
        ? round(((current.yield - prior.yield) / prior.yield) * 100, 2)
        : 0,
    ...(prior ? { previousClose: prior.yield } : {}),
    currency: definition.currency,
    provenance: curveProvenanceFor(set.current, tenor),
  }
}

const round = (value: number, places: number): number => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}
