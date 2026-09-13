/**
 * Quality-of-earnings tests.
 *
 * The module's contract is that a flag only appears when the arithmetic
 * supports it, that a clean set of statements produces no concern-level
 * flags, and that every flag carries the evidence that produced it.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { assessQualityOfEarnings } from '../src/calc/quality.ts'
import type { FinancialPeriod } from '../src/domain/types.ts'
import { demoProvenance } from '../src/domain/provenance.ts'

const prov = demoProvenance('test', '2025-12-31T00:00:00.000Z')

function period(year: number, overrides: Partial<FinancialPeriod> = {}): FinancialPeriod {
  return {
    period: { label: `FY${year}`, type: 'annual', endDate: `${year}-12-31`, fiscalYear: year },
    revenue: 1_000_000,
    costOfRevenue: 600_000,
    grossProfit: 400_000,
    operatingIncome: 200_000,
    ebitda: 260_000,
    depreciationAmortisation: 60_000,
    netIncome: 150_000,
    sharesDiluted: 1_000_000,
    accountsReceivable: 120_000,
    inventory: 90_000,
    totalAssets: 2_000_000,
    operatingCashFlow: 210_000,
    capitalExpenditures: -60_000,
    freeCashFlow: 150_000,
    stockBasedCompensation: 10_000,
    provenance: prov,
    ...overrides,
  }
}

describe('healthy statements', () => {
  const assessment = assessQualityOfEarnings('TEST', [period(2024), period(2025)])

  test('produces an assessment', () => {
    assert.ok(assessment)
  })

  test('reports the earnings-to-cash bridge', () => {
    assert.equal(assessment?.bridge.netIncome, 150_000)
    assert.equal(assessment?.bridge.operatingCashFlow, 210_000)
    assert.equal(assessment?.bridge.freeCashFlow, 150_000)
    assert.equal(assessment?.bridge.cashConversionPct, 140)
  })

  test('raises no concern-level flags on clean statements', () => {
    const concerns = assessment?.signals.filter((s) => s.severity === 'concern') ?? []
    assert.equal(concerns.length, 0, concerns.map((c) => c.title).join('; '))
  })

  test('notes unusually strong cash generation as information, not alarm', () => {
    const strong = assessment?.signals.find((s) => s.id === 'cash-conversion-strong')
    assert.ok(strong, 'conversion of 140% deserves an explanation')
    assert.equal(strong?.severity, 'info')
  })

  test('reports how many checks actually ran', () => {
    assert.ok((assessment?.coverage.ran ?? 0) >= 6)
    assert.equal(assessment?.coverage.total, 7)
  })
})

describe('deteriorating cash conversion', () => {
  test('flags operating cash flow well below net income', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, { operatingCashFlow: 90_000, freeCashFlow: 30_000 }),
    ])
    const signal = assessment?.signals.find((s) => s.id === 'cash-conversion')
    assert.ok(signal, 'conversion of 60% must be flagged')
    assert.equal(signal?.severity, 'concern')
    assert.ok(signal?.evidence.includes('÷'), 'the arithmetic must be shown')
  })
})

describe('receivables and inventory', () => {
  test('flags receivables outgrowing revenue', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, { revenue: 1_050_000, accountsReceivable: 180_000 }),
    ])
    const signal = assessment?.signals.find((s) => s.id === 'receivables')
    assert.ok(signal, '50% receivable growth against 5% revenue growth must be flagged')
    assert.equal(signal?.severity, 'concern')
    assert.ok(signal?.detail.includes('Days sales outstanding'))
  })

  test('flags inventory building ahead of sales', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, { revenue: 1_020_000, inventory: 140_000 }),
    ])
    const signal = assessment?.signals.find((s) => s.id === 'inventory')
    assert.ok(signal)
    assert.equal(signal?.severity, 'concern')
  })

  test('proportional growth in receivables is not flagged', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, {
        revenue: 1_200_000,
        accountsReceivable: 144_000,
        inventory: 108_000,
        costOfRevenue: 720_000,
      }),
    ])
    assert.equal(
      assessment?.signals.find((s) => s.id === 'receivables'),
      undefined,
    )
    assert.equal(
      assessment?.signals.find((s) => s.id === 'inventory'),
      undefined,
    )
  })
})

describe('margins and dilution', () => {
  test('flags a material gross margin decline', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, { grossProfit: 350_000, costOfRevenue: 650_000 }),
    ])
    const signal = assessment?.signals.find((s) => s.id === 'gross-margin')
    assert.ok(signal, '40% to 35% is a 500bp decline')
    assert.equal(signal?.severity, 'concern')
    assert.ok(signal?.detail.includes('basis points'))
  })

  test('flags rising diluted share count', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, { sharesDiluted: 1_080_000 }),
    ])
    const signal = assessment?.signals.find((s) => s.id === 'dilution')
    assert.ok(signal)
    assert.equal(signal?.severity, 'concern')
  })

  test('notes a meaningful buyback', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, { sharesDiluted: 940_000 }),
    ])
    const signal = assessment?.signals.find((s) => s.id === 'buyback')
    assert.ok(signal)
    assert.equal(signal?.severity, 'info')
  })

  test('flags stock compensation running heavy against revenue', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, { stockBasedCompensation: 180_000 }),
    ])
    const signal = assessment?.signals.find((s) => s.id === 'sbc')
    assert.ok(signal, '18% of revenue is material')
    assert.equal(signal?.severity, 'concern')
  })
})

describe('accruals', () => {
  test('flags elevated accruals', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      // (400,000 − 100,000) / 2,000,000 = 15%
      period(2025, { netIncome: 400_000, operatingCashFlow: 100_000 }),
    ])
    const signal = assessment?.signals.find((s) => s.id === 'accruals')
    assert.ok(signal)
    assert.equal(signal?.severity, 'concern')
  })
})

describe('degraded inputs', () => {
  test('a single period still produces a bridge', () => {
    const assessment = assessQualityOfEarnings('TEST', [period(2025)])
    assert.ok(assessment)
    assert.equal(assessment?.priorPeriodLabel, null)
    assert.ok(assessment && assessment.coverage.ran < assessment.coverage.total)
  })

  test('no periods produces no assessment rather than an empty one', () => {
    assert.equal(assessQualityOfEarnings('TEST', []), null)
  })

  test('missing fields reduce coverage instead of producing false flags', () => {
    const sparse: FinancialPeriod = {
      period: { label: 'FY2025', type: 'annual', endDate: '2025-12-31', fiscalYear: 2025 },
      revenue: 1_000_000,
      provenance: prov,
    }
    const assessment = assessQualityOfEarnings('TEST', [sparse])
    assert.ok(assessment)
    assert.equal(assessment?.signals.length, 0)
    assert.ok((assessment?.coverage.ran ?? 99) <= 1)
  })

  test('signals are ordered with concerns first', () => {
    const assessment = assessQualityOfEarnings('TEST', [
      period(2024),
      period(2025, { operatingCashFlow: 90_000, sharesDiluted: 940_000 }),
    ])
    const severities = assessment?.signals.map((s) => s.severity) ?? []
    const order = { concern: 0, watch: 1, info: 2 }
    for (let i = 1; i < severities.length; i++) {
      assert.ok(
        order[severities[i - 1] as keyof typeof order] <=
          order[severities[i] as keyof typeof order],
        'the most serious observation must lead',
      )
    }
  })
})
