/**
 * U.S. Treasury par yield curve.
 *
 * The rules being defended here are the ones whose violation would put a wrong
 * number on a screen while looking entirely plausible:
 *
 *   - a tenor is emitted only where Treasury published one
 *   - a comparison resolves to a real observation, and says which
 *   - a spread is a LES Markets calculation, never a Treasury report
 *
 * These run against fixture CSV rather than the live service. That is not a
 * compromise: the edge cases below (a missing 1.5-month column, a holiday week,
 * a year boundary) occur on specific historical dates and cannot be summoned on
 * demand from the live endpoint.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  buildCurve,
  computeSpreads,
  normaliseDate,
  parseCurveCsv,
  resolveComparisons,
} from '../src/providers/live/treasury.ts'
import { isDemo, sourceChain } from '../src/domain/provenance.ts'
import type { CurveComparison } from '../src/domain/types.ts'

const RETRIEVED = '2026-09-14T12:00:00.000Z'

/**
 * A file in Treasury's own shape: newest row first, MM/DD/YYYY dates, and the
 * full modern column set.
 */
const MODERN_CSV = `Date,"1 Mo","1.5 Month","2 Mo","3 Mo","4 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","7 Yr","10 Yr","20 Yr","30 Yr"
09/11/2026,4.55,4.54,4.52,4.48,4.43,4.35,4.16,3.92,3.86,3.88,4.02,4.18,4.46,4.42
09/10/2026,4.56,4.55,4.53,4.49,4.44,4.36,4.18,3.95,3.89,3.91,4.05,4.21,4.49,4.45
09/04/2026,4.57,4.56,4.54,4.50,4.45,4.38,4.20,3.99,3.93,3.95,4.09,4.25,4.53,4.49
08/12/2026,4.60,4.59,4.57,4.53,4.48,4.41,4.25,4.05,4.00,4.02,4.16,4.32,4.60,4.56
`

/**
 * An older file: no 1.5-month, 2-month or 4-month columns, because Treasury had
 * not started publishing them. Those tenors must be absent, not zero and not
 * interpolated from their neighbours.
 */
const LEGACY_CSV = `Date,"1 Mo","3 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","7 Yr","10 Yr","20 Yr","30 Yr"
09/12/2025,4.10,4.05,3.98,3.80,3.60,3.58,3.62,3.80,3.95,4.30,4.28
`

describe('date normalisation', () => {
  test('reads Treasury MM/DD/YYYY', () => {
    assert.equal(normaliseDate('09/11/2026'), '2026-09-11')
    assert.equal(normaliseDate('1/5/2026'), '2026-01-05')
  })

  test('passes ISO through untouched', () => {
    assert.equal(normaliseDate('2026-09-11'), '2026-09-11')
  })

  test('returns null rather than a wrong date', () => {
    assert.equal(normaliseDate(''), null)
    assert.equal(normaliseDate('   '), null)
    assert.equal(normaliseDate('not a date'), null)
  })
})

describe('CSV parsing', () => {
  test('reads every official tenor and sorts oldest first', () => {
    const rows = parseCurveCsv(MODERN_CSV)
    assert.equal(rows.length, 4)
    assert.equal(rows[0]?.date, '2026-08-12', 'rows come back oldest first')
    assert.equal(rows[3]?.date, '2026-09-11')

    const latest = rows[3]
    assert.equal(latest?.values['1M'], 4.55)
    assert.equal(latest?.values['1.5M'], 4.54)
    assert.equal(latest?.values['4M'], 4.43)
    assert.equal(latest?.values['20Y'], 4.46)
    assert.equal(latest?.values['30Y'], 4.42)
  })

  test('a tenor the file does not carry is absent, not zero', () => {
    const rows = parseCurveCsv(LEGACY_CSV)
    const values = rows[0]?.values ?? {}

    assert.equal(values['1.5M'], undefined)
    assert.equal(values['2M'], undefined)
    assert.equal(values['4M'], undefined)
    assert.ok(!('1.5M' in values), 'the key is not present at all')
    assert.equal(values['3Y'], 3.58, 'the tenors it does carry are read')
  })

  test('N/A cells are skipped rather than read as a number', () => {
    const csv = `Date,"1 Mo","3 Mo","10 Yr"\n09/11/2026,N/A,4.48,4.18\n`
    const values = parseCurveCsv(csv)[0]?.values ?? {}
    assert.equal(values['1M'], undefined)
    assert.equal(values['3M'], 4.48)
  })

  test('an unrecognised column is ignored, not guessed at', () => {
    const csv = `Date,"1 Mo","Some New Tenor","10 Yr"\n09/11/2026,4.55,9.99,4.18\n`
    const values = parseCurveCsv(csv)[0]?.values ?? {}
    assert.equal(Object.keys(values).length, 2)
    assert.equal(values['10Y'], 4.18)
  })

  test('column headings are matched case- and spacing-insensitively', () => {
    const csv = `Date,"1 MO","10  yr"\n09/11/2026,4.55,4.18\n`
    const values = parseCurveCsv(csv)[0]?.values ?? {}
    assert.equal(values['1M'], 4.55)
    assert.equal(values['10Y'], 4.18)
  })

  test('a row with no usable value is dropped rather than emitted empty', () => {
    const csv = `Date,"1 Mo","10 Yr"\n09/11/2026,N/A,N/A\n09/10/2026,4.56,4.21\n`
    const rows = parseCurveCsv(csv)
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.date, '2026-09-10')
  })
})

describe('curve construction', () => {
  test('points come out in maturity order regardless of column order', () => {
    const csv = `Date,"30 Yr","1 Mo","10 Yr","3 Mo"\n09/11/2026,4.42,4.55,4.18,4.48\n`
    const row = parseCurveCsv(csv)[0]
    assert.ok(row)
    const curve = buildCurve(row, RETRIEVED)

    assert.deepEqual(
      curve.points.map((p) => p.tenor),
      ['1M', '3M', '10Y', '30Y'],
    )
    assert.ok(
      curve.points.every(
        (p, i) => i === 0 || p.years > (curve.points[i - 1] as { years: number }).years,
      ),
      'years increase monotonically, which the square-root axis relies on',
    )
  })

  test('the curve is attributed to Treasury as an end-of-day observation', () => {
    const row = parseCurveCsv(MODERN_CSV)[3]
    assert.ok(row)
    const curve = buildCurve(row, RETRIEVED)

    assert.match(curve.provenance.provider, /Treasury/)
    assert.equal(curve.provenance.quality, 'eod')
    assert.equal(curve.provenance.asOf, '2026-09-11T00:00:00.000Z')
    assert.equal(curve.provenance.retrievedAt, RETRIEVED)
    assert.equal(isDemo(curve.provenance), false)
  })
})

describe('comparison resolution', () => {
  const rows = parseCurveCsv(MODERN_CSV)
  const latest = rows[rows.length - 1]
  const ALL: CurveComparison[] = ['1D', '1W', '1M', '1Y']

  test('the prior trading day is the previous observation, not literally yesterday', () => {
    // 11 September 2026 is a Friday; the previous file row is the 10th.
    const built = resolveComparisons(rows, latest as never, ALL, RETRIEVED)
    assert.equal(built['1D']?.date, '2026-09-10')
  })

  test('a comparison landing on a non-observation date walks back to a real one', () => {
    // A week before the 11th is the 4th, which is in the file; a month before is
    // 12 August, also present. Neither is invented.
    const built = resolveComparisons(rows, latest as never, ALL, RETRIEVED)
    assert.equal(built['1W']?.date, '2026-09-04')
    assert.equal(built['1M']?.date, '2026-08-12')
  })

  test('the comparison carries its own real observation date in provenance', () => {
    const built = resolveComparisons(rows, latest as never, ['1M'], RETRIEVED)
    assert.equal(
      built['1M']?.provenance.asOf,
      '2026-08-12T00:00:00.000Z',
      'the interface must be able to say which date it actually got',
    )
  })

  test('a comparison with no observation old enough is omitted, not approximated', () => {
    const built = resolveComparisons(rows, latest as never, ALL, RETRIEVED)
    assert.equal(built['1Y'], undefined, 'the fixture holds no row a year back')
  })

  test('a gap longer than the offset still resolves to the most recent prior row', () => {
    const sparse = parseCurveCsv(`Date,"10 Yr"\n09/11/2026,4.18\n03/02/2026,4.40\n`)
    const built = resolveComparisons(sparse, sparse[sparse.length - 1] as never, ['1M'], RETRIEVED)
    assert.equal(built['1M']?.date, '2026-03-02')
  })
})

describe('spreads are calculations, not Treasury reports', () => {
  const rows = parseCurveCsv(MODERN_CSV)
  const current = buildCurve(rows[3] as never, RETRIEVED)
  const prior = buildCurve(rows[2] as never, RETRIEVED)

  test('every displayed spread is computed from two published legs', () => {
    const spreads = computeSpreads(current, prior)
    const keys = spreads.map((s) => s.key)
    assert.deepEqual(keys, ['2s10s', '3m10y', '5s30s', '10s30s'])

    const twos = spreads.find((s) => s.key === '2s10s')
    // 10Y 4.18 − 2Y 3.92
    assert.equal(twos?.value, 0.26)
  })

  test('the change is against the prior curve, computed the same way', () => {
    const spreads = computeSpreads(current, prior)
    const twos = spreads.find((s) => s.key === '2s10s')
    // prior: 10Y 4.25 − 2Y 3.99 = 0.26; today 0.26 ⇒ no change
    assert.equal(twos?.change, 0)

    const tensThirties = spreads.find((s) => s.key === '10s30s')
    // today 4.42 − 4.18 = 0.24; prior 4.49 − 4.25 = 0.24
    assert.equal(tensThirties?.value, 0.24)
  })

  test('a spread is never attributed to the Treasury', () => {
    const spread = computeSpreads(current, prior)[0]
    assert.ok(spread)
    assert.equal(spread.provenance.quality, 'calculated')
    assert.equal(spread.provenance.provider, 'LES Markets')
    assert.ok(spread.provenance.formula?.includes('par yield'))
  })

  test('the derivation chain reaches back to the published curve', () => {
    const spread = computeSpreads(current, prior)[0]
    assert.ok(spread)
    const chain = sourceChain(spread.provenance)
    assert.ok(
      chain.some((p) => /Treasury/.test(p.provider)),
      'a reader following the chain must arrive at the source observations',
    )
    assert.equal(isDemo(spread.provenance), false)
  })

  test('a spread whose legs are not both published is omitted', () => {
    // A curve with no 2-year: 2s10s cannot be computed and must not be faked
    // from the 3-year.
    const partial = buildCurve(
      { date: '2026-09-11', values: { '3M': 4.48, '3Y': 3.86, '10Y': 4.18, '30Y': 4.42 } },
      RETRIEVED,
    )
    const keys = computeSpreads(partial).map((s) => s.key)
    assert.ok(!keys.includes('2s10s'))
    assert.ok(!keys.includes('5s30s'), 'no 5-year either')
    assert.ok(keys.includes('3m10y'), 'the ones that can be computed still are')
  })

  test('with no prior curve the change is zero rather than invented', () => {
    const spreads = computeSpreads(current)
    assert.ok(spreads.every((s) => s.change === 0))
  })
})
