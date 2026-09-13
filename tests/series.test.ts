/**
 * Series statistics tests.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  annualisedVol,
  clamp,
  correlation,
  downsample,
  extent,
  lerp,
  maxDrawdown,
  mean,
  median,
  min,
  max,
  normalise,
  pctChanges,
  percentileRank,
  rollingMean,
  stdev,
  totalReturn,
  trendSlope,
  zScore,
} from '../src/calc/series.ts'

describe('basic statistics', () => {
  const values = [4, 8, 15, 16, 23, 42]

  test('min, max and extent', () => {
    assert.equal(min(values), 4)
    assert.equal(max(values), 42)
    assert.deepEqual(extent(values), [4, 42])
  })

  test('mean and median', () => {
    assert.equal(mean([2, 4, 6]), 4)
    assert.equal(median([3, 1, 2]), 2, 'median sorts before selecting')
    assert.equal(median([4, 1, 3, 2]), 2.5, 'even counts average the middle pair')
  })

  test('empty input returns null rather than zero', () => {
    assert.equal(min([]), null)
    assert.equal(max([]), null)
    assert.equal(mean([]), null)
    assert.equal(median([]), null)
    assert.equal(extent([]), null)
  })

  test('non-finite values are filtered out, not propagated', () => {
    assert.equal(mean([2, NaN, 4]), 3)
    assert.equal(max([1, Infinity, 3]), 3)
  })

  test('sample standard deviation needs at least two points', () => {
    const sd = stdev([2, 4, 4, 4, 5, 5, 7, 9])
    assert.ok(sd !== null)
    assert.ok(Math.abs(sd - 2.138) < 0.01, `expected ~2.14, got ${sd}`)
    assert.equal(stdev([5]), null)
  })
})

describe('distribution position', () => {
  const sample = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

  test('percentile rank places a value in its distribution', () => {
    assert.equal(percentileRank(sample, 0), 0)
    assert.equal(percentileRank(sample, 11), 100)
    assert.equal(percentileRank(sample, 5.5), 50)
  })

  test('z-score is null when the series has no dispersion', () => {
    assert.equal(zScore([5, 5, 5], 5), null)
    const z = zScore([1, 2, 3, 4, 5], 5)
    assert.ok(z !== null && z > 1)
  })
})

describe('correlation', () => {
  test('perfect positive and negative relationships', () => {
    assert.equal(correlation([1, 2, 3, 4], [2, 4, 6, 8]), 1)
    assert.equal(correlation([1, 2, 3, 4], [8, 6, 4, 2]), -1)
  })

  test('a constant series has no correlation', () => {
    assert.equal(correlation([1, 2, 3, 4], [5, 5, 5, 5]), null)
  })

  test('too few observations returns null', () => {
    assert.equal(correlation([1, 2], [2, 4]), null)
  })
})

describe('series transforms', () => {
  test('rolling mean is null until the window fills', () => {
    const result = rollingMean([1, 2, 3, 4, 5], 3)
    assert.deepEqual(result, [null, null, 2, 3, 4])
  })

  test('percentage changes are period over period', () => {
    const changes = pctChanges([100, 110, 99])
    assert.equal(changes.length, 2)
    assert.ok(Math.abs((changes[0] as number) - 10) < 1e-9)
    assert.ok(Math.abs((changes[1] as number) + 10) < 1e-9)
  })

  test('a zero prior period yields zero rather than infinity', () => {
    assert.deepEqual(pctChanges([0, 50]), [0])
  })

  test('normalise rebases to 100 by default', () => {
    assert.deepEqual(normalise([50, 75, 100]), [100, 150, 200])
  })

  test('normalise skips leading zeros when picking a base', () => {
    assert.deepEqual(normalise([0, 50, 100]), [0, 100, 200])
  })

  test('total return is first to last', () => {
    assert.equal(totalReturn([100, 150, 120]), 20)
    assert.equal(totalReturn([100]), null)
  })
})

describe('risk measures', () => {
  test('max drawdown is the worst peak to trough, as a negative percent', () => {
    const dd = maxDrawdown([100, 120, 60, 90])
    assert.ok(dd !== null)
    assert.ok(Math.abs(dd - -50) < 1e-9, `expected −50%, got ${dd}`)
  })

  test('a monotonically rising series has no drawdown', () => {
    assert.equal(maxDrawdown([100, 110, 120]), 0)
  })

  test('annualised volatility scales by the square root of time', () => {
    const vol = annualisedVol([1, -1, 1, -1, 1, -1], 252)
    assert.ok(vol !== null)
    assert.ok(vol > 15 && vol < 20, `expected ~16-17%, got ${vol}`)
  })

  test('trend slope reports direction per observation', () => {
    const up = trendSlope([1, 2, 3, 4, 5])
    assert.ok(up !== null && Math.abs(up - 1) < 1e-9)
    const down = trendSlope([5, 4, 3, 2, 1])
    assert.ok(down !== null && Math.abs(down + 1) < 1e-9)
    assert.equal(trendSlope([1, 2]), null, 'two points is not a trend')
  })
})

describe('downsample', () => {
  test('leaves short series untouched', () => {
    assert.deepEqual(downsample([1, 2, 3], 10), [1, 2, 3])
  })

  test('reduces long series while preserving the extremes', () => {
    const values = Array.from({ length: 1000 }, (_, i) => Math.sin(i / 20) * 100)
    const reduced = downsample(values, 100)
    assert.ok(reduced.length <= 200, `expected at most 200 points, got ${reduced.length}`)
    const originalMax = Math.max(...values)
    const reducedMax = Math.max(...reduced)
    assert.ok(
      Math.abs(originalMax - reducedMax) < 1e-9,
      'the series high must survive down-sampling or the chart understates the range',
    )
  })
})

describe('helpers', () => {
  test('clamp bounds both ends', () => {
    assert.equal(clamp(5, 0, 10), 5)
    assert.equal(clamp(-5, 0, 10), 0)
    assert.equal(clamp(15, 0, 10), 10)
  })

  test('lerp interpolates', () => {
    assert.equal(lerp(0, 10, 0.5), 5)
  })
})
