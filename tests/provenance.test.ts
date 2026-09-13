/**
 * Provenance tests.
 *
 * The rule this file exists to protect: demo data must be detectable through
 * any depth of derivation. A calculated figure whose inputs were synthetic is
 * itself synthetic, and the interface has to be able to say so.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  calculated,
  demoProvenance,
  freshness,
  isDemo,
  point,
  QUALITY_LABEL,
  sourceChain,
  type Provenance,
} from '../src/domain/provenance.ts'

const live = (source: string): Provenance => ({
  provider: 'Vendor',
  source,
  retrievedAt: new Date().toISOString(),
  asOf: new Date().toISOString(),
  quality: 'live',
})

describe('demo detection', () => {
  test('a demo point is demo', () => {
    assert.equal(isDemo(demoProvenance('SPX', new Date().toISOString())), true)
  })

  test('a live point is not', () => {
    assert.equal(isDemo(live('SPX')), false)
  })

  test('a calculation over demo inputs is demo', () => {
    const revenue = point(1000, demoProvenance('revenue', '2025-12-31T00:00:00Z'))
    const margin = calculated(0.4, 'gross profit ÷ revenue', [revenue])
    assert.equal(
      isDemo(margin.provenance),
      true,
      'a figure derived from synthetic data must not present as real',
    )
  })

  test('detection survives several layers of derivation', () => {
    const base = point(10, demoProvenance('base', '2025-12-31T00:00:00Z'))
    const first = calculated(20, 'base × 2', [base])
    const second = calculated(40, 'first × 2', [first])
    const third = calculated(80, 'second × 2', [second])
    assert.equal(isDemo(third.provenance), true)
  })

  test('a calculation over live inputs only is not demo', () => {
    const a = point(10, live('a'))
    const b = point(20, live('b'))
    assert.equal(isDemo(calculated(30, 'a + b', [a, b]).provenance), false)
  })

  test('one synthetic input among many taints the result', () => {
    const inputs = [
      point(1, live('a')),
      point(2, live('b')),
      point(3, demoProvenance('c', '2025-01-01T00:00:00Z')),
    ]
    assert.equal(isDemo(calculated(6, 'a + b + c', inputs).provenance), true)
  })
})

describe('calculated provenance', () => {
  const inputs = [
    point(1, { ...live('a'), asOf: '2025-06-30T00:00:00.000Z' }),
    point(2, { ...live('b'), asOf: '2025-03-31T00:00:00.000Z' }),
  ]
  const result = calculated(3, 'a + b', inputs, 'Sum of two reported lines.')

  test('is attributed to this application, not to a vendor', () => {
    assert.equal(result.provenance.provider, 'LES Markets')
    assert.equal(result.provenance.quality, 'calculated')
  })

  test('records the formula and the note', () => {
    assert.equal(result.provenance.formula, 'a + b')
    assert.equal(result.provenance.note, 'Sum of two reported lines.')
  })

  test('takes the oldest input as its as-of date', () => {
    assert.equal(
      result.provenance.asOf,
      '2025-03-31T00:00:00.000Z',
      'a derived figure is only as current as its stalest input',
    )
  })

  test('keeps every input for audit', () => {
    assert.equal(result.provenance.derivedFrom?.length, 2)
  })

  test('accepts bare provenance as well as data points', () => {
    const mixed = calculated(5, 'x', [point(1, live('x')), live('y')])
    assert.equal(mixed.provenance.derivedFrom?.length, 2)
  })
})

describe('source chain', () => {
  test('flattens the derivation tree', () => {
    const a = point(1, live('a'))
    const b = point(2, live('b'))
    const first = calculated(3, 'a + b', [a, b])
    const second = calculated(6, 'first × 2', [first])

    const chain = sourceChain(second.provenance)
    const sources = chain.map((p) => p.source)
    assert.ok(sources.includes('a'))
    assert.ok(sources.includes('b'))
    assert.ok(sources.includes('first × 2'))
  })

  test('de-duplicates a source used twice', () => {
    const a = point(1, live('a'))
    const chain = sourceChain(calculated(2, 'a + a', [a, a]).provenance)
    assert.equal(chain.filter((p) => p.source === 'a').length, 1)
  })
})

describe('freshness', () => {
  const now = Date.parse('2026-01-10T12:00:00.000Z')
  const at = (quality: Provenance['quality'], ageMs: number): Provenance => ({
    provider: 'Vendor',
    source: 's',
    retrievedAt: new Date(now - ageMs).toISOString(),
    asOf: new Date(now - ageMs).toISOString(),
    quality,
  })

  test('a live quote goes stale in minutes', () => {
    assert.equal(freshness(at('live', 5_000), now), 'fresh')
    assert.equal(freshness(at('live', 60_000), now), 'aging')
    assert.equal(freshness(at('live', 10 * 60_000), now), 'stale')
  })

  test('an end-of-day value is fresh for hours', () => {
    assert.equal(freshness(at('eod', 6 * 3_600_000), now), 'fresh')
    assert.equal(freshness(at('eod', 7 * 86_400_000), now), 'stale')
  })

  test('an estimate is fresh for weeks', () => {
    assert.equal(freshness(at('estimated', 3 * 86_400_000), now), 'fresh')
  })

  test('an unparseable timestamp is unknown, not fresh', () => {
    assert.equal(
      freshness(
        { provider: 'v', source: 's', retrievedAt: 'nonsense', asOf: 'nonsense', quality: 'live' },
        now,
      ),
      'unknown',
    )
  })
})

test('every quality has a display label', () => {
  for (const quality of ['live', 'delayed', 'eod', 'estimated', 'calculated', 'demo'] as const) {
    assert.ok(QUALITY_LABEL[quality].length > 0)
  }
  assert.equal(QUALITY_LABEL.demo, 'DEMO')
})
