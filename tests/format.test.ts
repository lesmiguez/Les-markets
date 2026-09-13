/**
 * Formatting tests.
 *
 * Formatting bugs read as data bugs: a percentage rendered a hundred times too
 * large, or a minus sign dropped, is indistinguishable from a wrong number.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { fmtMacroChange, fmtMacroValue } from '../src/domain/macroFormat.ts'
import type { MacroSeriesMeta } from '../src/domain/types.ts'

import {
  direction,
  EMPTY,
  fmtAge,
  fmtBps,
  fmtChange,
  fmtCompact,
  fmtMoney,
  fmtMoneyCompact,
  fmtMultiple,
  fmtPct,
  fmtPctFromFraction,
  fmtPrice,
  fmtRatio,
  fmtVolume,
  fmtYield,
  isoDate,
  rangePosition,
  titleCase,
} from '../src/core/format.ts'

const MINUS = '−'

describe('direction', () => {
  test('classifies sign', () => {
    assert.equal(direction(1.2), 'up')
    assert.equal(direction(-1.2), 'down')
    assert.equal(direction(0), 'flat')
  })

  test('treats missing and non-finite values as flat', () => {
    assert.equal(direction(null), 'flat')
    assert.equal(direction(undefined), 'flat')
    assert.equal(direction(NaN), 'flat')
    assert.equal(direction(Infinity), 'flat')
  })

  test('a vanishingly small move is flat, not a direction', () => {
    assert.equal(direction(1e-12), 'flat')
  })
})

describe('fmtPrice', () => {
  test('groups thousands and adapts precision to magnitude', () => {
    assert.equal(fmtPrice(5842.37), '5,842.37')
    assert.equal(fmtPrice(12.345), '12.35', 'double digits and above take two decimals')
    assert.equal(fmtPrice(4.567), '4.567', 'single digits keep a third decimal')
    assert.equal(fmtPrice(0.1234), '0.1234')
  })

  test('uses a true minus sign, not a hyphen', () => {
    assert.equal(fmtPrice(-42.5), `${MINUS}42.50`)
  })

  test('renders an em dash for missing values', () => {
    assert.equal(fmtPrice(null), EMPTY)
    assert.equal(fmtPrice(undefined), EMPTY)
    assert.equal(fmtPrice(NaN), EMPTY)
    assert.equal(fmtPrice(null, { fallback: 'n/a' }), 'n/a')
  })

  test('honours an explicit precision', () => {
    assert.equal(fmtPrice(1.5, { decimals: 4 }), '1.5000')
  })
})

describe('fmtChange and fmtPct', () => {
  test('change is always signed', () => {
    assert.equal(fmtChange(1.25), '+1.25')
    assert.equal(fmtChange(-1.25), `${MINUS}1.25`)
    assert.equal(fmtChange(0), '0.00')
  })

  test('percentages take percentage points, not fractions', () => {
    assert.equal(fmtPct(1.83), '+1.83%')
    assert.equal(fmtPct(-1.83), `${MINUS}1.83%`)
  })

  test('the fraction variant converts explicitly', () => {
    assert.equal(fmtPctFromFraction(0.0183), '+1.83%')
  })

  test('basis points convert from percentage points', () => {
    assert.equal(fmtBps(0.25), '+25 bps')
    assert.equal(fmtBps(-0.11), `${MINUS}11 bps`)
  })
})

describe('fmtCompact', () => {
  test('scales into T, B, M and K', () => {
    assert.equal(fmtCompact(1_240_000_000_000), '1.24T')
    assert.equal(fmtCompact(486_200_000_000), '486B')
    assert.equal(fmtCompact(12_400_000), '12.4M')
    assert.equal(fmtCompact(45_600), '45.6K')
  })

  test('holds three significant figures across tiers', () => {
    assert.equal(fmtCompact(9_870_000_000), '9.87B')
    assert.equal(fmtCompact(98_700_000_000), '98.7B')
    assert.equal(fmtCompact(987_000_000_000), '987B')
  })

  test('values under a thousand are not scaled', () => {
    assert.equal(fmtCompact(842), '842')
    assert.equal(fmtCompact(8.42), '8.42')
  })

  test('negatives keep the true minus sign', () => {
    assert.equal(fmtCompact(-12_400_000), `${MINUS}12.4M`)
  })

  test('money variants prefix the currency inside the sign', () => {
    assert.equal(fmtMoneyCompact(1_240_000_000_000), '$1.24T')
    assert.equal(fmtMoneyCompact(-12_400_000), `${MINUS}$12.4M`)
    assert.equal(fmtMoney(1284.32), '$1,284.32')
    assert.equal(fmtMoney(1284.32, { signed: true }), '+$1,284.32')
  })
})

describe('multiples, ratios and yields', () => {
  test('multiples carry an x', () => {
    assert.equal(fmtMultiple(18.44), '18.4x')
  })

  test('a negative multiple is not meaningful', () => {
    assert.equal(fmtMultiple(-4), 'nm')
  })

  test('ratios and yields', () => {
    assert.equal(fmtRatio(1.2345), '1.23')
    assert.equal(fmtYield(4.18), '4.18%')
    assert.equal(fmtVolume(12_400_000), '12.4M')
  })
})

describe('dates', () => {
  test('age is terse and bucketed', () => {
    const now = Date.parse('2026-01-10T12:00:00Z')
    assert.equal(fmtAge(new Date(now - 12_000), now), '12s')
    assert.equal(fmtAge(new Date(now - 4 * 60_000), now), '4m')
    assert.equal(fmtAge(new Date(now - 3 * 3_600_000), now), '3h')
    assert.equal(fmtAge(new Date(now - 5 * 86_400_000), now), '5d')
    assert.equal(fmtAge(new Date(now - 90 * 86_400_000), now), '3mo')
    assert.equal(fmtAge(new Date(now - 800 * 86_400_000), now), '2y')
  })

  test('a future timestamp does not produce a negative age', () => {
    const now = Date.parse('2026-01-10T12:00:00Z')
    assert.equal(fmtAge(new Date(now + 60_000), now), '0s')
  })

  test('isoDate normalises to a UTC day key', () => {
    assert.equal(isoDate('2026-03-05T23:45:00Z'), '2026-03-05')
    assert.equal(isoDate('not a date'), '')
  })
})

describe('range position', () => {
  test('reports the fraction through the range', () => {
    assert.equal(rangePosition(50, 0, 100), 0.5)
    assert.equal(rangePosition(0, 0, 100), 0)
    assert.equal(rangePosition(100, 0, 100), 1)
  })

  test('clamps outside the range instead of overflowing the bar', () => {
    assert.equal(rangePosition(150, 0, 100), 1)
    assert.equal(rangePosition(-50, 0, 100), 0)
  })

  test('a collapsed range returns zero rather than dividing by it', () => {
    assert.equal(rangePosition(50, 100, 100), 0)
  })
})

test('titleCase keeps short tokens upright', () => {
  assert.equal(titleCase('INFORMATION TECHNOLOGY'), 'Information Technology')
  assert.equal(titleCase('oil & gas'), 'Oil & Gas')
})

/**
 * Macro value formatting.
 *
 * The rule being defended: the same declared units produce the same figure
 * whatever served them. The demo engine declares "USD trillions" and FRED
 * declares "Trillions of dollars"; a reader switching providers must not see
 * 6.60 become $6.60T for the same number and conclude one of them is lying.
 */
describe('macro formatting is a property of the series, not the provider', () => {
  const meta = (over: Partial<MacroSeriesMeta>): MacroSeriesMeta => ({
    id: 'X',
    name: 'X',
    shortName: 'X',
    category: 'liquidity',
    units: 'Percent',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'neutral',
    description: '',
    ...over,
  })

  test('both spellings of trillions render identically', () => {
    const demo = meta({ units: 'USD trillions', unitKind: 'level' })
    const live = meta({ units: 'Trillions of dollars', unitKind: 'level' })
    assert.equal(fmtMacroValue(demo, 6.6), '$6.60T')
    assert.equal(fmtMacroValue(live, 6.6), fmtMacroValue(demo, 6.6))
  })

  test('billions are labelled billions, not silently promoted', () => {
    const reserves = meta({ units: 'Billions of dollars', unitKind: 'level' })
    assert.equal(fmtMacroValue(reserves, 3240), '$3,240.0B')
    assert.equal(fmtMacroValue(reserves, 98.4), '$98.40B')
  })

  test('a deficit keeps its minus outside the currency symbol', () => {
    const deficit = meta({ units: 'USD billions, monthly', unitKind: 'level' })
    assert.equal(fmtMacroValue(deficit, -243.2), '−$243.2B')
  })

  test('a level in neither scale is left as a plain figure', () => {
    assert.equal(
      fmtMacroValue(meta({ units: 'Dollars per barrel', unitKind: 'level' }), 78.42),
      '78.42',
    )
  })

  test('a rate is shown to the precision its frequency supports', () => {
    assert.equal(fmtMacroValue(meta({ frequency: 'daily' }), 4.183), '4.18%')
    assert.equal(fmtMacroValue(meta({ frequency: 'monthly' }), 4.183), '4.2%')
  })

  test('a change in a rate is stated in percentage points', () => {
    assert.equal(fmtMacroChange(meta({}), 0.3), '+0.30pp')
    assert.equal(fmtMacroChange(meta({}), -0.3), '−0.30pp')
    assert.equal(fmtMacroChange(meta({}), null), '—')
  })

  test('counts are published in thousands and read back as whole people', () => {
    const payrolls = meta({ units: 'Thousands of persons', unitKind: 'count' })
    assert.equal(fmtMacroValue(payrolls, 150), '150K')
    assert.equal(fmtMacroChange(payrolls, -42), '−42K')
  })
})
