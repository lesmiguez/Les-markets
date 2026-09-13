/**
 * SEC XBRL normalisation and period disambiguation.
 *
 * Every test here corresponds to a way the company facts API will hand you a
 * number that is real, well-formed, and the wrong one for the cell you are
 * about to put it in:
 *
 *   - a nine-month year-to-date figure offered alongside the third quarter
 *   - `fy`/`fp` describing the filing rather than the fact
 *   - a restatement, or a 10-K/A, sitting beside the value it replaced
 *   - the same economic line tagged under three different concepts
 *   - a fiscal year that does not end in December
 *   - a concept that is present but means something else
 *
 * The fixtures are hand-built rather than captured, because each one isolates a
 * single failure. A real company-facts response contains all of them at once
 * and would prove nothing about which rule was doing the work.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  buildTtm,
  daysBetween,
  discoverPeriods,
  fiscalYearFor,
  indexFacts,
  resolvePeriod,
  type CompanyFactsResponse,
  type DiscoveredPeriod,
  type XbrlFact,
} from '../src/providers/live/secFacts.ts'
import { CONCEPT_RULES, applySign, conceptRule } from '../src/providers/live/secConcepts.ts'

// -----------------------------------------------------------------------------
// Fixture construction
// -----------------------------------------------------------------------------

interface FactSpec {
  concept: string
  unit?: string
  start?: string
  end: string
  val: number
  form?: string
  filed?: string
  fy?: number
  fp?: string
  accn?: string
}

/** Assemble a company-facts response in the SEC's own nesting. */
function facts(specs: readonly FactSpec[]): CompanyFactsResponse {
  const out: CompanyFactsResponse = {
    cik: 320193,
    entityName: 'Fixture Industries, Inc.',
    facts: { 'us-gaap': {} },
  }
  const gaap = out.facts?.['us-gaap'] as Record<string, { units: Record<string, XbrlFact[]> }>

  for (const spec of specs) {
    const unit = spec.unit ?? 'USD'
    const entry = (gaap[spec.concept] ??= { units: {} })
    const bucket = (entry.units[unit] ??= [])
    bucket.push({
      ...(spec.start ? { start: spec.start } : {}),
      end: spec.end,
      val: spec.val,
      accn: spec.accn ?? `0000320193-${(spec.filed ?? '2026-01-01').slice(2, 4)}-000001`,
      form: spec.form ?? '10-K',
      filed: spec.filed ?? '2026-01-01',
      ...(spec.fy !== undefined ? { fy: spec.fy } : {}),
      ...(spec.fp ? { fp: spec.fp } : {}),
    })
  }
  return out
}

const find = (periods: readonly DiscoveredPeriod[], label: string): DiscoveredPeriod => {
  const hit = periods.find((p) => p.label === label)
  assert.ok(hit, `no period labelled ${label} was discovered`)
  return hit
}

// -----------------------------------------------------------------------------

describe('window classification', () => {
  test('day counts come out right across a year boundary', () => {
    assert.equal(daysBetween('2024-01-01', '2024-12-31'), 365)
    assert.equal(daysBetween('2024-09-29', '2024-12-28'), 90)
  })

  test('a fiscal year is labelled by the year its period ends in', () => {
    assert.equal(fiscalYearFor('2024-09-28'), 2024)
    assert.equal(fiscalYearFor('2024-12-31'), 2024)
  })

  test('a 52-week year ending in the first days of January belongs to the year before', () => {
    // A fiscal year running to 2 January 2025 is fiscal 2024 with a 53rd week,
    // not a two-day fiscal 2025.
    assert.equal(fiscalYearFor('2025-01-02'), 2024)
    // A retailer's year ending 31 January is genuinely the new label, though.
    assert.equal(fiscalYearFor('2025-01-31'), 2025)
  })

  test('the filer’s own fiscal year label wins over the calendar guess', () => {
    // Walmart-style: fiscal 2025 ends 31 January 2025, and the 10-K says so.
    const index = indexFacts(
      facts([
        {
          concept: 'Revenues',
          start: '2024-02-01',
          end: '2025-01-31',
          val: 680_000,
          form: '10-K',
          fy: 2025,
          fp: 'FY',
          filed: '2025-03-14',
        },
      ]),
    )
    assert.equal(fiscalYearFor('2025-01-31', index), 2025)
  })
})

describe('year-to-date is never mistaken for a quarter', () => {
  /**
   * A third-quarter 10-Q as filers actually tag it: the discrete three months
   * and the nine months to the same end date, both present, both real.
   */
  const q3Filing = facts([
    // Fiscal year 2024, for the calendar anchor.
    {
      concept: 'Revenues',
      start: '2024-01-01',
      end: '2024-12-31',
      val: 400,
      form: '10-K',
      fy: 2024,
      fp: 'FY',
      filed: '2025-02-10',
    },
    // Q3 2025: three months.
    {
      concept: 'Revenues',
      start: '2025-07-01',
      end: '2025-09-30',
      val: 110,
      form: '10-Q',
      filed: '2025-10-28',
    },
    // ... and nine months, to the very same date.
    {
      concept: 'Revenues',
      start: '2025-01-01',
      end: '2025-09-30',
      val: 320,
      form: '10-Q',
      filed: '2025-10-28',
    },
    // The 2025 fiscal year, so the sub-annual windows have a year to sit in.
    {
      concept: 'Revenues',
      start: '2025-01-01',
      end: '2025-12-31',
      val: 430,
      form: '10-K',
      fy: 2025,
      fp: 'FY',
      filed: '2026-02-10',
    },
  ])

  test('the two windows are discovered as different periods', () => {
    const periods = discoverPeriods(indexFacts(q3Filing))
    const q3 = find(periods, 'Q3 2025')
    const ytd = find(periods, '2025 through Q3')

    assert.equal(q3.kind, 'quarter')
    assert.equal(ytd.kind, 'ytd')
    assert.equal(q3.end, ytd.end, 'they share an end date, which is the whole problem')
    assert.notEqual(q3.start, ytd.start)
  })

  test('the quarter reports the quarter, not the nine months', () => {
    const index = indexFacts(q3Filing)
    const periods = discoverPeriods(index)
    const q3 = resolvePeriod(index, find(periods, 'Q3 2025'))

    assert.equal(
      q3.facts.get('revenue')?.value,
      110,
      'a nine-month figure in the quarterly column is three times too large and entirely plausible',
    )
  })

  test('the year-to-date window reports the nine months', () => {
    const index = indexFacts(q3Filing)
    const periods = discoverPeriods(index)
    const ytd = resolvePeriod(index, find(periods, '2025 through Q3'))
    assert.equal(ytd.facts.get('revenue')?.value, 320)
  })

  test('year-to-date windows are not offered as quarterly periods', () => {
    const periods = discoverPeriods(indexFacts(q3Filing))
    assert.ok(
      periods.filter((p) => p.kind === 'quarter').every((p) => p.days <= 105),
      'nothing longer than a quarter may be typed as one',
    )
  })

  test('a first quarter is both the quarter and the year to date', () => {
    const index = indexFacts(
      facts([
        {
          concept: 'Revenues',
          start: '2025-01-01',
          end: '2025-12-31',
          val: 430,
          form: '10-K',
          fy: 2025,
          fp: 'FY',
          filed: '2026-02-10',
        },
        {
          concept: 'Revenues',
          start: '2025-01-01',
          end: '2025-03-31',
          val: 100,
          form: '10-Q',
          filed: '2025-04-28',
        },
      ]),
    )
    const periods = discoverPeriods(index)
    assert.equal(find(periods, 'Q1 2025').kind, 'quarter')
    assert.equal(find(periods, '2025 through Q1').kind, 'ytd')
  })
})

describe('fy and fp describe the filing, not the fact', () => {
  test('comparatives in a 10-K are not all filed under the filing’s year', () => {
    // One 10-K for fiscal 2025 carrying two prior years as comparatives. Every
    // fact says fy: 2025, fp: 'FY' — that is what the API returns.
    const index = indexFacts(
      facts([
        {
          concept: 'Revenues',
          start: '2023-01-01',
          end: '2023-12-31',
          val: 300,
          form: '10-K',
          fy: 2025,
          fp: 'FY',
          filed: '2026-02-10',
        },
        {
          concept: 'Revenues',
          start: '2024-01-01',
          end: '2024-12-31',
          val: 400,
          form: '10-K',
          fy: 2025,
          fp: 'FY',
          filed: '2026-02-10',
        },
        {
          concept: 'Revenues',
          start: '2025-01-01',
          end: '2025-12-31',
          val: 430,
          form: '10-K',
          fy: 2025,
          fp: 'FY',
          filed: '2026-02-10',
        },
      ]),
    )

    const annual = discoverPeriods(index).filter((p) => p.kind === 'annual')
    assert.deepEqual(
      annual.map((p) => p.label),
      ['FY2023', 'FY2024', 'FY2025'],
      'three fiscal years, not three copies of 2025',
    )
    assert.deepEqual(
      annual.map((p) => resolvePeriod(index, p).facts.get('revenue')?.value),
      [300, 400, 430],
    )
  })
})

describe('amendments and restatements', () => {
  const original: FactSpec = {
    concept: 'Revenues',
    start: '2024-01-01',
    end: '2024-12-31',
    val: 400,
    form: '10-K',
    fy: 2024,
    fp: 'FY',
    filed: '2025-02-10',
    accn: '0000320193-25-000001',
  }

  test('an amended filing supersedes the one it amends', () => {
    const index = indexFacts(
      facts([
        original,
        {
          ...original,
          val: 385,
          form: '10-K/A',
          filed: '2025-05-02',
          accn: '0000320193-25-000042',
        },
      ]),
    )
    const period = find(discoverPeriods(index), 'FY2024')
    const fact = resolvePeriod(index, period).facts.get('revenue')

    assert.equal(fact?.value, 385)
    assert.equal(fact?.form, '10-K/A')
    assert.equal(fact?.accession, '0000320193-25-000042', 'the reader can see which filing this is')
  })

  test('a restatement in a later filing wins over the figure as first reported', () => {
    const index = indexFacts(
      facts([
        original,
        // The same period, restated in the following year's 10-K.
        { ...original, val: 392, filed: '2026-02-10', accn: '0000320193-26-000001', fy: 2025 },
      ]),
    )
    const period = find(discoverPeriods(index), 'FY2024')
    assert.equal(resolvePeriod(index, period).facts.get('revenue')?.value, 392)
  })

  test('filed on the same day, the audited annual figure outranks the quarterly one', () => {
    const index = indexFacts(
      facts([
        {
          concept: 'Revenues',
          start: '2024-01-01',
          end: '2024-03-31',
          val: 95,
          form: '10-Q',
          filed: '2024-04-30',
        },
        {
          concept: 'Revenues',
          start: '2024-01-01',
          end: '2024-03-31',
          val: 97,
          form: '10-K',
          filed: '2024-04-30',
        },
        {
          concept: 'Revenues',
          start: '2024-01-01',
          end: '2024-12-31',
          val: 400,
          form: '10-K',
          fy: 2024,
          fp: 'FY',
          filed: '2025-02-10',
        },
      ]),
    )
    const period = find(discoverPeriods(index), 'Q1 2024')
    assert.equal(resolvePeriod(index, period).facts.get('revenue')?.value, 97)
  })

  test('a duplicate of the same value from the same filing changes nothing', () => {
    const index = indexFacts(facts([original, original]))
    const periods = discoverPeriods(index).filter((p) => p.kind === 'annual')
    assert.equal(periods.length, 1, 'one period, not two')
    assert.equal(
      resolvePeriod(index, periods[0] as DiscoveredPeriod).facts.get('revenue')?.value,
      400,
    )
  })
})

describe('one metric, many concepts', () => {
  const year = (concept: string, val: number): FactSpec => ({
    concept,
    start: '2024-01-01',
    end: '2024-12-31',
    val,
    form: '10-K',
    fy: 2024,
    fp: 'FY',
    filed: '2025-02-10',
  })

  const revenueFrom = (specs: readonly FactSpec[]) => {
    const index = indexFacts(facts(specs))
    const period = find(discoverPeriods(index), 'FY2024')
    return resolvePeriod(index, period).facts.get('revenue')
  }

  test('the ASC 606 concept is preferred where a filer reports several', () => {
    const fact = revenueFrom([
      year('Revenues', 100),
      year('RevenueFromContractWithCustomerExcludingAssessedTax', 400),
      year('SalesRevenueNet', 250),
    ])
    assert.equal(fact?.value, 400)
    assert.equal(fact?.concept, 'us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax')
  })

  test('an older filing resolves through an alternative concept', () => {
    const fact = revenueFrom([year('SalesRevenueNet', 250)])
    assert.equal(fact?.value, 250)
    assert.equal(fact?.concept, 'us-gaap:SalesRevenueNet')
  })

  test('the concept selected travels with the number', () => {
    const fact = revenueFrom([year('Revenues', 100)])
    assert.equal(fact?.basis, 'reported')
    assert.equal(fact?.concept, 'us-gaap:Revenues')
    assert.equal(fact?.form, '10-K')
    assert.equal(fact?.filed, '2025-02-10')
  })

  test('a metric with no declared concept reported is unavailable, not zero', () => {
    const index = indexFacts(facts([year('Revenues', 100)]))
    const resolved = resolvePeriod(index, find(discoverPeriods(index), 'FY2024'))

    assert.equal(resolved.facts.get('inventory'), undefined)
    assert.ok(resolved.unavailable.includes('inventory'))
    assert.ok(resolved.unavailable.includes('totalAssets'))
  })

  test('a fact in the wrong unit is not accepted for the metric', () => {
    // Revenue tagged in shares is not revenue, however plausible the number.
    const index = indexFacts(
      facts([year('Revenues', 100), { ...year('Revenues', 999), unit: 'shares' }]),
    )
    const fact = resolvePeriod(index, find(discoverPeriods(index), 'FY2024')).facts.get('revenue')
    assert.equal(fact?.value, 100)
    assert.equal(fact?.unit, 'USD')
  })
})

describe('derivations are arithmetic on reported facts, and say so', () => {
  const build = (specs: readonly FactSpec[]) => {
    const index = indexFacts(facts(specs))
    return resolvePeriod(index, find(discoverPeriods(index), 'FY2024'))
  }

  const year = (concept: string, val: number, unit?: string): FactSpec => ({
    concept,
    start: '2024-01-01',
    end: '2024-12-31',
    val,
    form: '10-K',
    fy: 2024,
    fp: 'FY',
    filed: '2025-02-10',
    ...(unit ? { unit } : {}),
  })

  test('a reported gross profit is preferred to the subtraction', () => {
    const resolved = build([
      year('Revenues', 400),
      year('CostOfRevenue', 250),
      year('GrossProfit', 148),
    ])
    const fact = resolved.facts.get('grossProfit')
    assert.equal(fact?.value, 148, 'the filer’s own figure, not our 150')
    assert.equal(fact?.basis, 'reported')
  })

  test('gross profit falls back to revenue minus cost, marked derived', () => {
    const fact = build([year('Revenues', 400), year('CostOfRevenue', 250)]).facts.get('grossProfit')
    assert.equal(fact?.value, 150)
    assert.equal(fact?.basis, 'derived')
    assert.equal(fact?.formula, 'Revenue − cost of revenue')
    assert.equal(fact?.concept, undefined, 'a derived figure is not attributed to a concept')
  })

  test('a derivation missing a required input does not run', () => {
    const resolved = build([year('Revenues', 400)])
    assert.equal(resolved.facts.get('grossProfit'), undefined)
    assert.ok(resolved.unavailable.includes('grossProfit'))
  })
})

describe('free cash flow is a calculation, never an SEC figure', () => {
  const cashFlowYear = (specs: readonly FactSpec[]) => {
    const index = indexFacts(facts(specs))
    return resolvePeriod(index, find(discoverPeriods(index), 'FY2024'))
  }

  const year = (concept: string, val: number): FactSpec => ({
    concept,
    start: '2024-01-01',
    end: '2024-12-31',
    val,
    form: '10-K',
    fy: 2024,
    fp: 'FY',
    filed: '2025-02-10',
  })

  test('no concept can supply it', () => {
    const rule = conceptRule('freeCashFlow')
    assert.deepEqual(rule?.preferred, [])
    assert.deepEqual(rule?.alternatives, [])
    assert.ok(rule?.derivation, 'it exists only as our arithmetic')
  })

  test('it is operating cash flow less capital expenditure, marked derived', () => {
    const resolved = cashFlowYear([
      year('NetCashProvidedByUsedInOperatingActivities', 120_000),
      year('PaymentsToAcquirePropertyPlantAndEquipment', 30_000),
    ])
    const fcf = resolved.facts.get('freeCashFlow')

    assert.equal(fcf?.value, 90_000)
    assert.equal(fcf?.basis, 'derived')
    assert.equal(fcf?.formula, 'Operating cash flow − capital expenditure')
  })

  test('a filer reporting capex as a negative gets the same answer', () => {
    // The identical statement, tagged the other way round. Both conventions are
    // in the wild and the subtraction must not flip between them.
    const resolved = cashFlowYear([
      year('NetCashProvidedByUsedInOperatingActivities', 120_000),
      year('PaymentsToAcquirePropertyPlantAndEquipment', -30_000),
    ])
    assert.equal(resolved.facts.get('freeCashFlow')?.value, 90_000)
  })

  test('capex is held as an outflow whichever way it was filed', () => {
    for (const reported of [30_000, -30_000]) {
      const resolved = cashFlowYear([
        year('NetCashProvidedByUsedInOperatingActivities', 120_000),
        year('PaymentsToAcquirePropertyPlantAndEquipment', reported),
      ])
      assert.equal(resolved.facts.get('capitalExpenditures')?.value, -30_000)
    }
  })

  test('without capex it is unavailable rather than equal to operating cash flow', () => {
    const resolved = cashFlowYear([year('NetCashProvidedByUsedInOperatingActivities', 120_000)])
    assert.equal(resolved.facts.get('freeCashFlow'), undefined)
    assert.ok(resolved.unavailable.includes('freeCashFlow'))
  })

  test('sign conventions are applied as declared', () => {
    assert.equal(applySign(-500, 'as_reported'), -500)
    assert.equal(applySign(-500, 'positive'), 500)
    assert.equal(applySign(500, 'negative'), -500)
  })
})

describe('trailing twelve months', () => {
  /**
   * A filer three quarters into fiscal 2025: the 2024 fiscal year is complete,
   * and the nine months of 2025 and of 2024 are both reported.
   */
  const midYear = facts([
    {
      concept: 'Revenues',
      start: '2024-01-01',
      end: '2024-12-31',
      val: 400,
      form: '10-K',
      fy: 2024,
      fp: 'FY',
      filed: '2025-02-10',
    },
    {
      concept: 'Revenues',
      start: '2024-01-01',
      end: '2024-09-30',
      val: 290,
      form: '10-Q',
      filed: '2024-10-28',
    },
    {
      concept: 'Revenues',
      start: '2025-01-01',
      end: '2025-09-30',
      val: 320,
      form: '10-Q',
      filed: '2025-10-28',
    },
    {
      concept: 'Assets',
      end: '2025-09-30',
      val: 1_250,
      form: '10-Q',
      filed: '2025-10-28',
    },
    {
      concept: 'Assets',
      end: '2024-12-31',
      val: 1_180,
      form: '10-K',
      fy: 2024,
      fp: 'FY',
      filed: '2025-02-10',
    },
    {
      concept: 'WeightedAverageNumberOfDilutedSharesOutstanding',
      unit: 'shares',
      start: '2025-01-01',
      end: '2025-09-30',
      val: 1_000,
      form: '10-Q',
      filed: '2025-10-28',
    },
    {
      concept: 'WeightedAverageNumberOfDilutedSharesOutstanding',
      unit: 'shares',
      start: '2024-01-01',
      end: '2024-12-31',
      val: 1_040,
      form: '10-K',
      fy: 2024,
      fp: 'FY',
      filed: '2025-02-10',
    },
  ])

  test('it is built from reported periods, not from four quarters', () => {
    const index = indexFacts(midYear)
    const ttm = buildTtm(index, discoverPeriods(index))
    assert.ok(ttm)

    // 400 + 320 − 290
    assert.equal(ttm.values.revenue, 430)
    assert.equal(ttm.formula, 'FY2024 + 2025 through Q3 − 2024 through Q3')
    assert.equal(ttm.period.endDate, '2025-09-30')
    assert.equal(ttm.period.type, 'ttm')
  })

  test('the periods behind it are preserved for the provenance chain', () => {
    const index = indexFacts(midYear)
    const ttm = buildTtm(index, discoverPeriods(index))
    assert.deepEqual(
      ttm?.inputs.map((p) => p.label),
      ['FY2024', '2025 through Q3', '2024 through Q3'],
    )
  })

  test('a balance-sheet line is the latest figure, never a sum of three', () => {
    const index = indexFacts(midYear)
    const ttm = buildTtm(index, discoverPeriods(index))
    assert.equal(ttm?.values.totalAssets, 1_250, 'assets at the close, not 1,180 + 1,250 − …')
  })

  test('a weighted-average share count is taken, not added', () => {
    const index = indexFacts(midYear)
    const ttm = buildTtm(index, discoverPeriods(index))
    assert.equal(ttm?.values.sharesDiluted, 1_000)
  })

  test('at a fiscal year end the trailing twelve months is the fiscal year', () => {
    const index = indexFacts(
      facts([
        {
          concept: 'Revenues',
          start: '2024-01-01',
          end: '2024-12-31',
          val: 400,
          form: '10-K',
          fy: 2024,
          fp: 'FY',
          filed: '2025-02-10',
        },
      ]),
    )
    const ttm = buildTtm(index, discoverPeriods(index))
    assert.equal(ttm?.values.revenue, 400)
    assert.match(ttm?.formula ?? '', /which is itself the trailing twelve months/)
    assert.equal(ttm?.period.endDate, '2024-12-31')
  })

  test('a metric missing from any one term is unavailable, not partially summed', () => {
    const index = indexFacts(
      facts([
        {
          concept: 'Revenues',
          start: '2024-01-01',
          end: '2024-12-31',
          val: 400,
          form: '10-K',
          fy: 2024,
          fp: 'FY',
          filed: '2025-02-10',
        },
        {
          concept: 'Revenues',
          start: '2025-01-01',
          end: '2025-09-30',
          val: 320,
          form: '10-Q',
          filed: '2025-10-28',
        },
        // No prior-year nine months, so the subtraction cannot be performed.
      ]),
    )
    const ttm = buildTtm(index, discoverPeriods(index))
    assert.equal(ttm, null, 'a year-to-date figure alone is not a trailing twelve months')
  })
})

describe('a fiscal year that does not end in December', () => {
  // Apple's shape: fiscal 2024 runs to 28 September 2024, Q1 to late December.
  const appleShaped = facts([
    {
      concept: 'RevenueFromContractWithCustomerExcludingAssessedTax',
      start: '2023-10-01',
      end: '2024-09-28',
      val: 391_035,
      form: '10-K',
      fy: 2024,
      fp: 'FY',
      filed: '2024-11-01',
    },
    {
      concept: 'RevenueFromContractWithCustomerExcludingAssessedTax',
      start: '2023-10-01',
      end: '2023-12-30',
      val: 119_575,
      form: '10-Q',
      filed: '2024-02-02',
    },
    {
      concept: 'RevenueFromContractWithCustomerExcludingAssessedTax',
      start: '2023-12-31',
      end: '2024-03-30',
      val: 90_753,
      form: '10-Q',
      filed: '2024-05-03',
    },
  ])

  test('the fiscal year is labelled by its own end, not by the calendar', () => {
    const periods = discoverPeriods(indexFacts(appleShaped))
    const annual = periods.find((p) => p.kind === 'annual')
    assert.equal(annual?.label, 'FY2024')
    assert.equal(annual?.end, '2024-09-28')
  })

  test('a quarter ending in December belongs to the following fiscal year', () => {
    const periods = discoverPeriods(indexFacts(appleShaped))
    const q1 = find(periods, 'Q1 2024')
    assert.equal(q1.end, '2023-12-30', 'fiscal Q1 2024 ended in calendar 2023')
    assert.equal(q1.fiscalQuarter, 1)
  })

  test('quarters are numbered from the fiscal year start', () => {
    const periods = discoverPeriods(indexFacts(appleShaped))
    assert.equal(find(periods, 'Q2 2024').end, '2024-03-30')
  })
})

describe('the rule set itself', () => {
  test('every metric has exactly one rule', () => {
    const metrics = CONCEPT_RULES.map((r) => r.metric)
    assert.equal(new Set(metrics).size, metrics.length)
  })

  test('a derivation only reads metrics resolved before it', () => {
    const seen = new Set<string>()
    for (const rule of CONCEPT_RULES) {
      for (const input of rule.derivation?.inputs ?? []) {
        assert.ok(
          seen.has(input.metric),
          `${rule.metric} derives from ${input.metric}, which is resolved later`,
        )
      }
      seen.add(rule.metric)
    }
  })

  test('no concept is claimed by two metrics', () => {
    const owner = new Map<string, string>()
    for (const rule of CONCEPT_RULES) {
      for (const concept of [...rule.preferred, ...rule.alternatives]) {
        const existing = owner.get(concept)
        assert.equal(
          existing,
          undefined,
          `${concept} is claimed by both ${existing} and ${rule.metric}`,
        )
        owner.set(concept, rule.metric)
      }
    }
  })

  test('every metric can be resolved some way', () => {
    for (const rule of CONCEPT_RULES) {
      assert.ok(
        rule.preferred.length > 0 || rule.alternatives.length > 0 || rule.derivation,
        `${rule.metric} has no route to a value at all`,
      )
    }
  })

  test('an instant is never summed into a trailing twelve months', () => {
    for (const rule of CONCEPT_RULES) {
      if (rule.kind === 'instant') assert.equal(rule.ttm, 'latest', rule.metric)
    }
  })
})
