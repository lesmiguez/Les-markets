/**
 * Composition logic.
 *
 * Decisions that change what the reader sees rather than how it is styled: how
 * wide a history window to open on, whether a set of series can share an axis,
 * and what a heat-map tile is allowed to call itself. Each of these has a wrong
 * answer that looks like a rendering bug, so each is pinned here.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { defaultWindow, sharesAnAxis } from '../src/panels/macroHistory.ts'
import { intensity } from '../src/charts/heatmap.ts'
import type { MacroSeries, MacroSeriesMeta } from '../src/domain/types.ts'

const DAY = 86_400_000

function series(options: {
  id: string
  unitKind: MacroSeriesMeta['unitKind']
  latest: number
  /** Observations to generate, one per day, ending today. */
  days: number
}): MacroSeries {
  const now = Date.now()
  const observations = Array.from({ length: options.days }, (_, i) => ({
    date: new Date(now - (options.days - 1 - i) * DAY).toISOString().slice(0, 10),
    value: options.latest,
  }))
  const last = observations[observations.length - 1] ?? null

  return {
    meta: {
      id: options.id,
      name: options.id,
      shortName: options.id,
      category: 'rates',
      units: 'Percent',
      unitKind: options.unitKind,
      frequency: 'daily',
      polarity: 'neutral',
      description: '',
    },
    observations,
    latest: last,
    previous: observations[observations.length - 2] ?? null,
    change: 0,
    yoy: 0,
    provenance: {
      provider: 'test',
      source: 'test',
      retrievedAt: new Date().toISOString(),
      asOf: new Date().toISOString(),
      quality: 'demo',
    },
  }
}

describe('history window', () => {
  test('opens on the longest window every series actually covers', () => {
    // Six years of one series, one year of another: five years of chart would
    // crush the short series into the right-hand fifth.
    const mixed = [
      series({ id: 'long', unitKind: 'percent', latest: 4, days: 6 * 366 }),
      series({ id: 'short', unitKind: 'percent', latest: 4, days: 380 }),
    ]
    assert.equal(defaultWindow(mixed), '1Y')
  })

  test('uses the full window when every series covers it', () => {
    const deep = [
      series({ id: 'a', unitKind: 'percent', latest: 4, days: 6 * 366 }),
      series({ id: 'b', unitKind: 'percent', latest: 4, days: 6 * 366 }),
    ]
    assert.equal(defaultWindow(deep), '5Y')
  })

  test('picks the middle window for three years of common coverage', () => {
    const medium = [
      series({ id: 'a', unitKind: 'percent', latest: 4, days: 6 * 366 }),
      series({ id: 'b', unitKind: 'percent', latest: 4, days: 3 * 366 + 10 }),
    ]
    assert.equal(defaultWindow(medium), '3Y')
  })

  test('an empty category does not throw', () => {
    assert.equal(defaultWindow([]), '5Y')
  })
})

describe('shared axis', () => {
  test('same unit and comparable magnitude shares an axis', () => {
    assert.equal(
      sharesAnAxis([
        series({ id: 'a', unitKind: 'percent', latest: 4.6, days: 10 }),
        series({ id: 'b', unitKind: 'percent', latest: 3.1, days: 10 }),
      ]),
      true,
    )
  })

  test('different units never share an axis', () => {
    assert.equal(
      sharesAnAxis([
        series({ id: 'a', unitKind: 'percent', latest: 4.6, days: 10 }),
        series({ id: 'b', unitKind: 'index', latest: 108, days: 10 }),
      ]),
      false,
    )
  })

  test('one unit but wildly different magnitudes does not share an axis', () => {
    // Natural gas at 2.80 beside gold at 2,587 would flatten gas onto the axis.
    assert.equal(
      sharesAnAxis([
        series({ id: 'gold', unitKind: 'level', latest: 2587, days: 10 }),
        series({ id: 'gas', unitKind: 'level', latest: 2.8, days: 10 }),
      ]),
      false,
    )
  })
})

describe('heat map intensity', () => {
  test('is zero for a flat move and rises with magnitude', () => {
    assert.equal(intensity(0, 2.4), 0)
    assert.ok(intensity(0.5, 2.4) < intensity(1.5, 2.4))
    assert.ok(intensity(1.5, 2.4) < intensity(4, 2.4))
  })

  test('never exceeds one, and direction does not change it', () => {
    assert.ok(intensity(400, 2.4) <= 1)
    assert.equal(intensity(-1.4, 2.4), intensity(1.4, 2.4))
  })

  test('a non-finite move is treated as flat rather than as maximum', () => {
    assert.equal(intensity(Number.NaN, 2.4), 0)
    assert.equal(intensity(Number.POSITIVE_INFINITY, 2.4), 0)
  })
})
