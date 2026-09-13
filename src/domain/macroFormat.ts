/**
 * How a macro value is rendered.
 *
 * Lives in the domain rather than in the view because the rule is a property of
 * the series, not of the screen: the same declared units must produce the same
 * figure whether the observation came from FRED or from the demo engine. When
 * these two disagree, a user switching providers sees "6.60" become "$6.60T"
 * for the same number and reasonably concludes one of them is wrong.
 *
 * `unitKind` decides the shape; the declared units decide the magnitude, and
 * are matched case-insensitively because "USD trillions" and "Trillions of
 * dollars" are the same statement.
 */

import { fmtCompact, fmtMoney, fmtPrice } from '../core/format.ts'
import type { MacroSeriesMeta } from './types.ts'

/** Money scales a level series is published in, largest first. */
const MONEY_SCALES: ReadonlyArray<{ pattern: RegExp; suffix: string }> = [
  { pattern: /trillion/i, suffix: 'T' },
  { pattern: /billion/i, suffix: 'B' },
]

/**
 * A `count` series is published in thousands — payrolls, claims, housing
 * starts — so the compact formatter is given the underlying count.
 */
const COUNT_MULTIPLIER = 1000

export function fmtMacroValue(meta: MacroSeriesMeta, value: number): string {
  switch (meta.unitKind) {
    case 'percent':
      return `${value.toFixed(meta.frequency === 'daily' ? 2 : 1)}%`
    case 'count':
      return fmtCompact(value * COUNT_MULTIPLIER, { decimals: 0 })
    case 'level': {
      const scale = MONEY_SCALES.find((s) => s.pattern.test(meta.units))
      if (!scale) return fmtPrice(value)
      // Two decimals while the figure is small enough to need them; one, with
      // grouping, once it runs into four digits — bank reserves at "$3240.00B"
      // is a number nobody can read at a glance. `fmtMoney` puts a minus
      // outside the currency symbol, which a monthly deficit needs.
      return fmtMoney(value, { decimals: Math.abs(value) < 100 ? 2 : 1 }) + scale.suffix
    }
    case 'index':
    case 'ratio':
    default:
      return fmtPrice(value, { decimals: 1 })
  }
}

export function fmtMacroChange(meta: MacroSeriesMeta, change: number | null): string {
  if (change === null) return '—'
  const sign = change >= 0 ? '+' : '−'
  const magnitude = Math.abs(change)
  // Percentage-point rather than percent: a move from 3.1% to 3.4% is 0.3pp,
  // and calling that "0.3%" is the most common way to mislead on this screen.
  if (meta.unitKind === 'percent') return `${sign}${magnitude.toFixed(2)}pp`
  if (meta.unitKind === 'count')
    return `${sign}${fmtCompact(magnitude * COUNT_MULTIPLIER, { decimals: 0 })}`
  return `${sign}${magnitude.toFixed(2)}`
}
