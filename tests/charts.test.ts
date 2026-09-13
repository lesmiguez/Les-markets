/**
 * Chart primitive tests.
 *
 * Scales, tick selection and treemap layout are pure functions, and they are
 * where chart bugs actually live: an axis that picks unreadable tick values,
 * a domain that clips the series, a treemap whose areas do not sum to the
 * space available.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { includeValue, linear, niceStep, padDomain, ticks, timeTicks } from '../src/charts/scale.ts'
import { intensity, squarify } from '../src/charts/heatmap.ts'
import type { HeatMapNode } from '../src/domain/types.ts'

describe('linear scale', () => {
  const scale = linear([0, 100], [0, 500])

  test('maps the domain onto the range', () => {
    assert.equal(scale(0), 0)
    assert.equal(scale(50), 250)
    assert.equal(scale(100), 500)
  })

  test('inverts', () => {
    assert.equal(scale.invert(250), 50)
  })

  test('inverts a flipped range, as a price axis uses', () => {
    const flipped = linear([0, 100], [500, 0])
    assert.equal(flipped(0), 500)
    assert.equal(flipped(100), 0)
    assert.equal(flipped.invert(500), 0)
  })

  test('a collapsed domain does not divide by zero', () => {
    const flat = linear([5, 5], [0, 100])
    assert.ok(Number.isFinite(flat(5)))
  })
})

describe('tick selection', () => {
  test('steps come from the 1 / 2 / 2.5 / 5 / 10 family', () => {
    assert.equal(niceStep(0.9), 1)
    assert.equal(niceStep(1.7), 2)
    assert.equal(niceStep(2.3), 2.5)
    assert.equal(niceStep(4.1), 5)
    assert.equal(niceStep(7.5), 10)
    assert.equal(niceStep(23), 25)
  })

  test('ticks land on readable values', () => {
    assert.deepEqual(ticks([0, 100], 5), [0, 20, 40, 60, 80, 100])
  })

  test('ticks stay inside the domain', () => {
    for (const value of ticks([4.13, 4.87], 4)) {
      assert.ok(value >= 4.13 && value <= 4.87, `${value} fell outside the domain`)
    }
  })

  test('tick count is close to the request', () => {
    const result = ticks([0, 1000], 5)
    assert.ok(result.length >= 3 && result.length <= 8, `got ${result.length} ticks`)
  })

  test('a small domain still produces readable ticks', () => {
    const result = ticks([4.17, 4.21], 3)
    assert.ok(result.length >= 2)
    for (const value of result) {
      assert.ok(String(value).length <= 6, `${value} is too long for an axis label`)
    }
  })

  test('degenerate domains produce no ticks rather than throwing', () => {
    assert.deepEqual(ticks([5, 5], 4), [])
    assert.deepEqual(ticks([10, 0], 4), [])
    assert.deepEqual(ticks([NaN, 10], 4), [])
  })
})

describe('domain padding', () => {
  test('pads by a fraction of the span', () => {
    const [lo, hi] = padDomain([0, 100], 0.1)
    assert.equal(lo, -10)
    assert.equal(hi, 110)
  })

  test('a flat series still gets breathing room', () => {
    const [lo, hi] = padDomain([50, 50])
    assert.ok(hi > lo, 'a flat line must not collapse the plot area')
  })

  test('includeValue widens to contain a reference line', () => {
    assert.deepEqual(includeValue([100, 110], 95), [95, 110])
    assert.deepEqual(includeValue([100, 110], 115), [100, 115])
    assert.deepEqual(includeValue([100, 110], 105), [100, 110])
  })

  test('includeValue ignores a non-finite reference', () => {
    assert.deepEqual(includeValue([100, 110], NaN), [100, 110])
  })
})

describe('time ticks', () => {
  const day = 86_400_000
  const series = (count: number, step: number): number[] =>
    Array.from({ length: count }, (_, i) => Date.UTC(2025, 0, 1) + i * step)

  test('an intraday span is labelled by hour', () => {
    const result = timeTicks(series(78, 5 * 60_000), 6)
    assert.ok(result.length > 0)
    assert.ok(/^\d{2}:\d{2}$/.test(result[0]?.label ?? ''), `got "${result[0]?.label}"`)
  })

  test('a month is labelled by day', () => {
    const result = timeTicks(series(30, day), 6)
    assert.ok(/^[A-Z][a-z]{2} \d+$/.test(result[0]?.label ?? ''), `got "${result[0]?.label}"`)
  })

  test('a year is labelled by month', () => {
    const result = timeTicks(series(252, day), 8)
    assert.ok(/^[A-Z][a-z]{2}$/.test(result[0]?.label ?? ''), `got "${result[0]?.label}"`)
  })

  test('five years is labelled by year', () => {
    const result = timeTicks(series(1300, day), 6)
    assert.ok(/^\d{4}$/.test(result[0]?.label ?? ''), `got "${result[0]?.label}"`)
  })

  test('never returns more ticks than requested', () => {
    for (const [count, step] of [
      [78, 5 * 60_000],
      [30, day],
      [252, day],
      [1300, day],
    ] as const) {
      const result = timeTicks(series(count, step), 6)
      assert.ok(result.length <= 6, `got ${result.length} ticks for ${count} points`)
    }
  })

  test('empty and single-point series are handled', () => {
    assert.deepEqual(timeTicks([], 5), [])
    assert.equal(timeTicks([Date.UTC(2025, 0, 1)], 5).length, 1)
  })
})

describe('heat map intensity', () => {
  test('is zero at no change and rises with magnitude', () => {
    assert.equal(intensity(0, 2), 0)
    assert.ok(intensity(0.5, 2) < intensity(1.5, 2))
    assert.ok(intensity(1.5, 2) < intensity(4, 2))
  })

  test('is symmetric in sign — direction is carried by colour, not intensity', () => {
    assert.equal(intensity(1.4, 2), intensity(-1.4, 2))
  })

  test('is bounded, so a large move cannot blow out the scale', () => {
    assert.ok(intensity(50, 2) <= 1)
    assert.ok(intensity(1000, 2) <= 1)
  })

  test('large moves stay distinguishable rather than all clipping', () => {
    assert.ok(intensity(8, 2.4) > intensity(4, 2.4), 'a soft ceiling must still order the extremes')
  })

  test('an ordinary session does not saturate', () => {
    assert.ok(
      intensity(1, 2.4) < 0.5,
      'a one percent sector move must not paint at half intensity or more',
    )
  })

  test('non-finite input is treated as flat', () => {
    assert.equal(intensity(NaN, 2), 0)
    assert.equal(intensity(1, 0), 0)
  })
})

describe('squarified treemap', () => {
  const nodes = (values: number[]): HeatMapNode[] =>
    values.map((value, i) => ({ key: `n${i}`, label: `N${i}`, value, changePct: 0 }))

  test('areas are proportional to value', () => {
    const bounds = { x: 0, y: 0, w: 400, h: 300 }
    const placed = squarify(nodes([50, 30, 20]), bounds)
    const total = 400 * 300

    assert.equal(placed.length, 3)
    const areas = placed.map((p) => p.rect.w * p.rect.h)
    assert.ok(Math.abs((areas[0] as number) - total * 0.5) / total < 0.01)
    assert.ok(Math.abs((areas[1] as number) - total * 0.3) / total < 0.01)
    assert.ok(Math.abs((areas[2] as number) - total * 0.2) / total < 0.01)
  })

  test('the layout fills the bounds without overflowing them', () => {
    const bounds = { x: 0, y: 0, w: 500, h: 400 }
    const placed = squarify(nodes([40, 25, 15, 10, 6, 4]), bounds)

    const covered = placed.reduce((acc, p) => acc + p.rect.w * p.rect.h, 0)
    assert.ok(
      Math.abs(covered - 500 * 400) / (500 * 400) < 0.01,
      'the treemap must tile its bounds',
    )

    for (const { rect } of placed) {
      assert.ok(rect.x >= -0.01 && rect.y >= -0.01)
      assert.ok(rect.x + rect.w <= 500.01, 'a block escaped the right edge')
      assert.ok(rect.y + rect.h <= 400.01, 'a block escaped the bottom edge')
    }
  })

  test('blocks do not overlap', () => {
    const placed = squarify(nodes([30, 25, 20, 15, 10]), { x: 0, y: 0, w: 600, h: 400 })
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i]?.rect
        const b = placed[j]?.rect
        assert.ok(a && b)
        const overlaps =
          a.x < b.x + b.w - 0.01 &&
          b.x < a.x + a.w - 0.01 &&
          a.y < b.y + b.h - 0.01 &&
          b.y < a.y + a.h - 0.01
        assert.ok(!overlaps, `blocks ${i} and ${j} overlap`)
      }
    }
  })

  test('aspect ratios stay reasonable — that is the point of squarifying', () => {
    const placed = squarify(nodes([32, 13, 12, 10.5, 8.5, 8.5, 6, 4, 2.5, 2.3, 2.2]), {
      x: 0,
      y: 0,
      w: 600,
      h: 420,
    })
    for (const { rect } of placed) {
      const ratio = Math.max(rect.w / rect.h, rect.h / rect.w)
      assert.ok(ratio < 12, `a block came out at ${ratio.toFixed(1)}:1, which cannot carry a label`)
    }
  })

  test('zero and negative values are excluded', () => {
    const placed = squarify(nodes([50, 0, -10, 50]), { x: 0, y: 0, w: 200, h: 200 })
    assert.equal(placed.length, 2)
  })

  test('degenerate inputs return nothing rather than throwing', () => {
    assert.deepEqual(squarify([], { x: 0, y: 0, w: 100, h: 100 }), [])
    assert.deepEqual(squarify(nodes([10]), { x: 0, y: 0, w: 0, h: 100 }), [])
  })
})
