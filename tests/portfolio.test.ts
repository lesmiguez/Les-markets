/**
 * Portfolio construction tests.
 *
 * The invariants that matter: lots aggregate into positions with a
 * share-weighted average cost, weights sum to 100, an unpriced holding is
 * still visible rather than silently dropped, and the day's P&L is measured
 * against the prior close rather than against cost.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  allocate,
  buildPositions,
  concentrationIndex,
  summarise,
  topNWeight,
  weightedAverage,
} from '../src/calc/portfolio.ts'
import type { Instrument, Lot, Quote } from '../src/domain/types.ts'
import { demoProvenance } from '../src/domain/provenance.ts'

const prov = demoProvenance('test', new Date().toISOString())

function quote(symbol: string, last: number, change = 0): Quote {
  return {
    symbol,
    last,
    change,
    changePct: last - change !== 0 ? (change / (last - change)) * 100 : 0,
    previousClose: last - change,
    provenance: prov,
  }
}

function instrument(symbol: string, sector: string, industry = 'Industry'): Instrument {
  return { symbol, name: `${symbol} Inc.`, assetClass: 'equity', sector, industry }
}

function lot(symbol: string, shares: number, costBasis: number): Lot {
  return { id: `${symbol}-${shares}-${costBasis}`, symbol, shares, costBasis }
}

const quotes = new Map([
  ['AAA', quote('AAA', 100, 2)],
  ['BBB', quote('BBB', 50, -1)],
  ['CCC', quote('CCC', 25, 0)],
])

const instruments = new Map([
  ['AAA', instrument('AAA', 'Industrials', 'Machinery')],
  ['BBB', instrument('BBB', 'Financials', 'Banks')],
  ['CCC', instrument('CCC', 'Industrials', 'Aerospace')],
])

describe('buildPositions', () => {
  test('aggregates multiple lots of one symbol at share-weighted average cost', () => {
    const positions = buildPositions({
      lots: [lot('AAA', 100, 80), lot('AAA', 100, 120)],
      quotes,
      instruments,
    })

    assert.equal(positions.length, 1)
    const position = positions[0]
    assert.ok(position)
    assert.equal(position.shares, 200)
    assert.equal(position.costBasis, 100, 'average of 80 and 120 at equal size')
    assert.equal(position.marketValue, 20_000)
    assert.equal(position.gainLoss, 0)
  })

  test('weights an uneven pair correctly', () => {
    const positions = buildPositions({
      lots: [lot('AAA', 300, 100), lot('AAA', 100, 200)],
      quotes,
      instruments,
    })
    // (300×100 + 100×200) / 400 = 125
    assert.equal(positions[0]?.costBasis, 125)
  })

  test('weights sum to one hundred percent', () => {
    const positions = buildPositions({
      lots: [lot('AAA', 10, 90), lot('BBB', 20, 40), lot('CCC', 40, 20)],
      quotes,
      instruments,
    })
    const total = positions.reduce((acc, p) => acc + p.weight, 0)
    assert.ok(Math.abs(total - 100) < 1e-9, `weights summed to ${total}`)
  })

  test('day change is measured against the prior close, not against cost', () => {
    const positions = buildPositions({ lots: [lot('AAA', 100, 10)], quotes, instruments })
    const position = positions[0]
    assert.ok(position)
    assert.equal(position.dayChange, 200, '100 shares × $2 move')
    // Prior value was 100 × 98 = 9,800.
    assert.ok(Math.abs(position.dayChangePct - (200 / 9800) * 100) < 1e-9)
    assert.equal(position.gainLoss, 9000, 'unrelated to the day move')
  })

  test('an unpriced holding stays visible rather than vanishing from the book', () => {
    const positions = buildPositions({ lots: [lot('ZZZ', 10, 50)], quotes, instruments })
    assert.equal(positions.length, 1, 'dropping it would understate the portfolio silently')
    assert.equal(positions[0]?.price, 0)
    assert.equal(positions[0]?.marketValue, 0)
  })

  test('ignores zero-share and non-finite lots', () => {
    const positions = buildPositions({
      lots: [lot('AAA', 0, 100), { id: 'x', symbol: 'BBB', shares: NaN, costBasis: 10 }],
      quotes,
      instruments,
    })
    assert.equal(positions.length, 0)
  })

  test('symbols are matched case-insensitively', () => {
    const positions = buildPositions({
      lots: [{ id: 'l', symbol: 'aaa', shares: 5, costBasis: 10 }],
      quotes,
      instruments,
    })
    assert.equal(positions[0]?.symbol, 'AAA')
    assert.equal(positions[0]?.price, 100)
  })

  test('short positions reduce the book', () => {
    const positions = buildPositions({
      lots: [lot('AAA', 100, 90), lot('AAA', -40, 90)],
      quotes,
      instruments,
    })
    assert.equal(positions[0]?.shares, 60)
  })

  test('dividend income is only reported where a dividend is known', () => {
    const positions = buildPositions({
      lots: [lot('AAA', 100, 90), lot('BBB', 100, 40)],
      quotes,
      instruments,
      dividends: new Map([['AAA', 4]]),
    })
    const aaa = positions.find((p) => p.symbol === 'AAA')
    const bbb = positions.find((p) => p.symbol === 'BBB')
    assert.equal(aaa?.annualDividendIncome, 400)
    assert.equal(aaa?.dividendYield, 4)
    assert.equal(bbb?.dividendYield, undefined, 'an unknown dividend is absent, not zero')
  })
})

describe('summarise', () => {
  test('totals value, cost, day P&L and gain', () => {
    const positions = buildPositions({
      lots: [lot('AAA', 100, 80), lot('BBB', 100, 60)],
      quotes,
      instruments,
    })
    const summary = summarise(positions)

    assert.equal(summary.totalValue, 15_000, '100×100 + 100×50')
    assert.equal(summary.totalCost, 14_000, '100×80 + 100×60')
    assert.equal(summary.totalGainLoss, 1000)
    assert.equal(summary.dayPnl, 100, '+200 on AAA, −100 on BBB')
    assert.equal(summary.positionCount, 2)
  })

  test('an empty book does not divide by zero', () => {
    const summary = summarise([])
    assert.equal(summary.totalValue, 0)
    assert.equal(summary.dayPnlPct, 0)
    assert.equal(summary.totalGainLossPct, 0)
  })
})

describe('allocation', () => {
  const positions = buildPositions({
    lots: [lot('AAA', 100, 80), lot('BBB', 100, 60), lot('CCC', 100, 20)],
    quotes,
    instruments,
  })

  test('groups by an arbitrary key and sorts by value', () => {
    const slices = allocate(positions, (p) => p.sector ?? 'Unclassified')
    assert.equal(slices.length, 2)
    assert.equal(slices[0]?.key, 'Industrials', '10,000 + 2,500 beats 5,000')
    assert.equal(slices[0]?.value, 12_500)
  })

  test('slice weights sum to one hundred', () => {
    const slices = allocate(positions, (p) => p.symbol)
    const total = slices.reduce((acc, s) => acc + s.weight, 0)
    assert.ok(Math.abs(total - 100) < 1e-9)
  })

  test('unclassified holdings are bucketed, not dropped', () => {
    const slices = allocate(
      buildPositions({
        lots: [lot('ZZZ', 10, 5)],
        quotes: new Map([['ZZZ', quote('ZZZ', 10)]]),
        instruments: new Map(),
      }),
      (p) => p.sector ?? '',
    )
    assert.equal(slices[0]?.key, 'unclassified')
  })
})

describe('concentration', () => {
  test('index rises as the book concentrates', () => {
    const spread = buildPositions({
      lots: [lot('AAA', 50, 1), lot('BBB', 100, 1), lot('CCC', 200, 1)],
      quotes,
      instruments,
    })
    const single = buildPositions({ lots: [lot('AAA', 100, 1)], quotes, instruments })

    const spreadIndex = concentrationIndex(spread)
    const singleIndex = concentrationIndex(single)
    assert.ok(spreadIndex !== null && singleIndex !== null)
    assert.ok(Math.abs(singleIndex - 10_000) < 1e-6, 'one position is the maximum, 10,000')
    assert.ok(spreadIndex < singleIndex)
  })

  test('top-N weight sums the largest positions', () => {
    const positions = buildPositions({
      lots: [lot('AAA', 100, 1), lot('BBB', 100, 1), lot('CCC', 100, 1)],
      quotes,
      instruments,
    })
    const top1 = topNWeight(positions, 1)
    assert.ok(top1 !== null)
    // 10,000 of 17,500.
    assert.ok(Math.abs(top1 - (10_000 / 17_500) * 100) < 1e-9)
  })

  test('empty book returns null', () => {
    assert.equal(concentrationIndex([]), null)
    assert.equal(topNWeight([], 3), null)
  })
})

describe('weightedAverage', () => {
  const positions = buildPositions({
    lots: [lot('AAA', 100, 1), lot('BBB', 100, 1)],
    quotes,
    instruments,
  })

  test('renormalises over the covered subset and reports coverage', () => {
    // AAA is 2/3 of the book by value; only AAA has the metric.
    const result = weightedAverage(positions, (p) => (p.symbol === 'AAA' ? 20 : null))
    assert.ok(result !== null)
    assert.equal(result.value, 20, 'the average of one covered position is that position')
    assert.ok(
      Math.abs(result.coverage - (10_000 / 15_000) * 100) < 1e-9,
      'coverage says how much of the book the average actually describes',
    )
  })

  test('returns null when nothing is covered', () => {
    assert.equal(
      weightedAverage(positions, () => null),
      null,
    )
  })
})
