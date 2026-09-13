/**
 * Financial metric tests.
 *
 * These are the figures a decision rests on, so the tests concentrate on the
 * cases that make naive implementations lie rather than on the happy path:
 * zero and negative denominators, loss-making periods, negative equity,
 * sign conventions on capital expenditure, and growth from a negative base.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  accrualRatio,
  buybackYield,
  cagr,
  capexIntensity,
  cashConversion,
  dividendYield,
  daysInventoryOutstanding,
  daysSalesOutstanding,
  ebitda,
  ebitdaMargin,
  effectiveTaxRate,
  enterpriseValue,
  evToEbitda,
  evToRevenue,
  fcfConversion,
  fcfMargin,
  fcfYield,
  freeCashFlow,
  grossMargin,
  growth,
  growthDivergence,
  interestCoverage,
  inventoryTurns,
  investedCapital,
  marginChangeBps,
  netDebt,
  netDebtToEbitda,
  netMargin,
  nopat,
  operatingMargin,
  payoutRatio,
  priceEarnings,
  priceEarningsFromTotals,
  roa,
  roe,
  roic,
  sbcIntensity,
  sbcToOcf,
  shareCountGrowth,
  workingCapital,
  currentRatio,
} from '../src/calc/metrics.ts'

/** Every metric must return null rather than NaN/Infinity on bad input. */
const bad = [undefined, null, NaN, Infinity, -Infinity]

describe('free cash flow', () => {
  test('subtracts capital expenditure regardless of its sign convention', () => {
    // Filings report capex negative; some vendors report it positive.
    assert.equal(freeCashFlow(1000, -300), 700)
    assert.equal(freeCashFlow(1000, 300), 700)
  })

  test('propagates a loss rather than hiding it', () => {
    assert.equal(freeCashFlow(-200, 300), -500)
  })

  test('returns null when either input is missing', () => {
    for (const value of bad) {
      assert.equal(freeCashFlow(value as number, 100), null)
      assert.equal(freeCashFlow(100, value as number), null)
    }
  })

  test('margin is a percentage of revenue', () => {
    assert.equal(fcfMargin(250, 1000), 25)
    assert.equal(fcfMargin(250, 0), null, 'zero revenue is not a valid base')
    assert.equal(fcfMargin(250, -1000), null, 'negative revenue is not a valid base')
  })
})

describe('conversion ratios', () => {
  test('FCF conversion is undefined when earnings are not positive', () => {
    assert.equal(fcfConversion(500, 400), 125)
    assert.equal(fcfConversion(500, 0), null)
    assert.equal(
      fcfConversion(500, -400),
      null,
      'a company losing money must not show a flattering conversion ratio',
    )
  })

  test('cash conversion compares operating cash flow to net income', () => {
    assert.equal(cashConversion(900, 1000), 90)
    assert.equal(cashConversion(900, -1000), null)
  })

  test('capex intensity uses the magnitude of capital expenditure', () => {
    assert.equal(capexIntensity(-80, 1000), 8)
    assert.equal(capexIntensity(80, 1000), 8)
  })
})

describe('margins', () => {
  test('compute as percentages of revenue', () => {
    assert.equal(grossMargin(400, 1000), 40)
    assert.equal(operatingMargin(150, 1000), 15)
    assert.equal(ebitdaMargin(220, 1000), 22)
    assert.equal(netMargin(90, 1000), 9)
  })

  test('a negative margin is reported, not suppressed', () => {
    assert.equal(operatingMargin(-150, 1000), -15)
  })

  test('EBITDA adds back depreciation by magnitude', () => {
    assert.equal(ebitda(100, 40), 140)
    assert.equal(ebitda(100, -40), 140)
  })

  test('EBITDA falls back to operating income when D&A is unavailable', () => {
    assert.equal(ebitda(100, undefined), 100)
    assert.equal(ebitda(undefined, 40), null)
  })

  test('margin change is expressed in basis points', () => {
    assert.equal(marginChangeBps(42.5, 40), 250)
    assert.equal(marginChangeBps(38, 40), -200)
  })
})

describe('leverage', () => {
  test('net debt nets cash and short-term investments', () => {
    assert.equal(netDebt(1000, 300, 200), 500)
    assert.equal(netDebt(1000, 300), 700, 'short-term investments default to zero')
  })

  test('a net cash position is returned as a negative number', () => {
    assert.equal(netDebt(100, 400, 50), -350)
  })

  test('net debt to EBITDA treats net cash as zero turns', () => {
    assert.equal(netDebtToEbitda(1000, 500), 2)
    assert.equal(netDebtToEbitda(-350, 500), 0, 'a net cash company is conventionally 0x')
  })

  test('net debt to EBITDA is undefined on non-positive EBITDA', () => {
    assert.equal(netDebtToEbitda(1000, 0), null)
    assert.equal(netDebtToEbitda(1000, -500), null)
  })

  test('interest coverage uses the magnitude of interest expense', () => {
    assert.equal(interestCoverage(500, 100), 5)
    assert.equal(interestCoverage(500, -100), 5)
    assert.equal(interestCoverage(500, 0), null)
  })
})

describe('returns on capital', () => {
  test('effective tax rate rejects implausible rates', () => {
    assert.equal(effectiveTaxRate(210, 1000), 21)
    assert.equal(effectiveTaxRate(-50, 1000), null, 'a tax benefit distorts NOPAT')
    assert.equal(effectiveTaxRate(800, 1000), null, 'an 80% rate signals a one-off item')
    assert.equal(effectiveTaxRate(210, -1000), null, 'no meaningful rate on a pre-tax loss')
  })

  test('NOPAT falls back to the US statutory rate when none is derivable', () => {
    assert.equal(nopat(1000, 25), 750)
    assert.equal(nopat(1000, null), 790)
  })

  test('invested capital deducts cash', () => {
    assert.equal(investedCapital(1000, 4000, 500), 4500)
  })

  test('invested capital is null when it computes to zero or less', () => {
    assert.equal(investedCapital(100, 200, 500), null)
  })

  test('ROIC is NOPAT over invested capital, in percent', () => {
    assert.equal(roic(450, 4500), 10)
    assert.equal(roic(450, 0), null)
  })

  test('ROE is null on negative equity rather than a large negative number', () => {
    assert.equal(roe(100, 1000), 10)
    assert.equal(
      roe(100, -1000),
      null,
      'negative equity makes ROE arithmetically computable and financially misleading',
    )
  })

  test('ROA divides by total assets', () => {
    assert.equal(roa(100, 2000), 5)
  })
})

describe('working capital', () => {
  test('is current assets less current liabilities', () => {
    assert.equal(workingCapital(1000, 600), 400)
    assert.equal(workingCapital(600, 1000), -400)
  })

  test('current ratio divides the two', () => {
    assert.equal(currentRatio(1500, 1000), 1.5)
    assert.equal(currentRatio(1500, 0), null)
  })

  test('inventory turns require positive average inventory', () => {
    assert.equal(inventoryTurns(1200, 300), 4)
    assert.equal(inventoryTurns(1200, 0), null)
  })

  test('days outstanding scale by the period length', () => {
    assert.equal(daysSalesOutstanding(1000, 10_000, 365), 36.5)
    assert.equal(daysInventoryOutstanding(500, 5000, 365), 36.5)
    assert.equal(daysSalesOutstanding(1000, 10_000, 90), 9)
  })
})

describe('valuation', () => {
  test('enterprise value adds debt and deducts cash', () => {
    assert.equal(enterpriseValue(10_000, 2000, 500), 11_500)
    assert.equal(enterpriseValue(10_000, undefined, undefined), 10_000)
  })

  test('P/E is not meaningful on non-positive earnings', () => {
    assert.equal(priceEarnings(100, 5), 20)
    assert.equal(priceEarnings(100, 0), null)
    assert.equal(priceEarnings(100, -5), null, 'a negative P/E is not a valuation')
    assert.equal(priceEarningsFromTotals(10_000, 500), 20)
    assert.equal(priceEarningsFromTotals(10_000, -500), null)
  })

  test('EV multiples require a positive denominator', () => {
    assert.equal(evToEbitda(12_000, 1000), 12)
    assert.equal(evToEbitda(12_000, -1000), null)
    assert.equal(evToRevenue(12_000, 6000), 2)
    assert.equal(evToRevenue(12_000, 0), null)
  })

  test('FCF yield is a percentage of market capitalisation', () => {
    assert.equal(fcfYield(500, 10_000), 5)
    assert.equal(fcfYield(-500, 10_000), -5, 'cash burn is a negative yield, not null')
  })

  test('dividend and buyback yields', () => {
    assert.equal(dividendYield(2, 50), 4)
    assert.equal(buybackYield(-500, 10_000), 5, 'repurchases are reported as an outflow')
    assert.equal(payoutRatio(-400, 1000), 40)
    assert.equal(payoutRatio(-400, -1000), null)
  })
})

describe('growth', () => {
  test('period growth is a percentage of the prior period', () => {
    assert.equal(growth(110, 100), 10)
    assert.equal(growth(90, 100), -10)
  })

  test('growth from a non-positive base is refused', () => {
    assert.equal(growth(110, 0), null)
    assert.equal(
      growth(50, -100),
      null,
      'growth from a negative base is the classic screening artefact',
    )
  })

  test('CAGR compounds over the period', () => {
    const rate = cagr(100, 200, 10)
    assert.ok(rate !== null)
    assert.ok(Math.abs(rate - 7.177) < 0.01, `expected ~7.18%, got ${rate}`)
  })

  test('CAGR requires positive endpoints and a positive horizon', () => {
    assert.equal(cagr(-100, 200, 5), null)
    assert.equal(cagr(100, -200, 5), null)
    assert.equal(cagr(100, 200, 0), null)
  })

  test('share count growth is negative when buybacks shrink the base', () => {
    assert.equal(shareCountGrowth(95, 100), -5)
  })
})

describe('accrual quality', () => {
  test('accrual ratio uses average total assets when a prior period exists', () => {
    // (1000 − 600) / ((10000 + 8000) / 2) = 400 / 9000 = 4.44%
    const ratio = accrualRatio(1000, 600, 10_000, 8000)
    assert.ok(ratio !== null)
    assert.ok(Math.abs(ratio - 4.444) < 0.01, `expected ~4.44%, got ${ratio}`)
  })

  test('falls back to closing assets when no prior period is supplied', () => {
    assert.equal(accrualRatio(1000, 600, 10_000), 4)
  })

  test('is negative when cash generation exceeds earnings', () => {
    assert.equal(accrualRatio(600, 1000, 10_000), -4)
  })

  test('growth divergence is the gap in percentage points', () => {
    assert.equal(growthDivergence(25, 10), 15)
    assert.equal(growthDivergence(null, 10), null)
  })

  test('stock compensation intensity', () => {
    assert.equal(sbcIntensity(100, 1000), 10)
    assert.equal(sbcToOcf(100, 500), 20)
    assert.equal(sbcToOcf(100, -500), null, 'not meaningful against negative cash flow')
  })
})

describe('no metric ever leaks NaN or Infinity', () => {
  const unary: Array<[string, (a: number, b: number) => number | null]> = [
    ['freeCashFlow', freeCashFlow],
    ['grossMargin', grossMargin],
    ['netDebtToEbitda', netDebtToEbitda],
    ['roe', roe],
    ['growth', growth],
    ['priceEarnings', priceEarnings],
    ['evToEbitda', evToEbitda],
    ['fcfYield', fcfYield],
    ['inventoryTurns', inventoryTurns],
    ['currentRatio', currentRatio],
  ]

  for (const [name, fn] of unary) {
    test(name, () => {
      for (const a of bad) {
        for (const b of bad) {
          const result = fn(a as number, b as number)
          assert.ok(
            result === null || Number.isFinite(result),
            `${name}(${String(a)}, ${String(b)}) returned ${String(result)}`,
          )
        }
      }
      // Zeros are the other classic source of Infinity.
      for (const pair of [
        [0, 0],
        [1, 0],
        [0, 1],
        [-1, 0],
      ] as const) {
        const result = fn(pair[0], pair[1])
        assert.ok(
          result === null || Number.isFinite(result),
          `${name}(${pair[0]}, ${pair[1]}) returned ${String(result)}`,
        )
      }
    })
  }
})
