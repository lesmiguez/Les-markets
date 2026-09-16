/**
 * Assembling SEC company facts into the statements the product displays.
 *
 * The normalisation rules are tested in `secFacts.test.ts`. What is tested here
 * is what the rest of the application receives: which periods appear in the
 * statements list, what the provenance says about where each figure came from,
 * and what happens to the things the SEC does not publish.
 *
 * The last of those matters most. A company-facts response supports a complete
 * income statement and no valuation multiple at all, because every multiple is
 * a ratio to a price. The correct output is an empty valuation with the reason
 * attached — not a multiple built from a demo price, which would be neither
 * reported nor synthetic while looking like both.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { buildProfile, buildStatements, emptyValuation } from '../src/providers/live/sec.ts'
import {
  indexFacts,
  type CompanyFactsResponse,
  type XbrlFact,
} from '../src/providers/live/secFacts.ts'
import {
  archiveCik,
  buildTickerMap,
  normaliseCik,
  type SubmissionsResponse,
} from '../src/providers/live/secClient.ts'
import { isDemo, sourceChain } from '../src/domain/provenance.ts'

const RETRIEVED = '2026-09-13T12:00:00.000Z'

interface Spec {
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

function factsOf(specs: readonly Spec[]): CompanyFactsResponse {
  const gaap: Record<string, { units: Record<string, XbrlFact[]> }> = {}
  for (const spec of specs) {
    const entry = (gaap[spec.concept] ??= { units: {} })
    const bucket = (entry.units[spec.unit ?? 'USD'] ??= [])
    bucket.push({
      ...(spec.start ? { start: spec.start } : {}),
      end: spec.end,
      val: spec.val,
      accn: spec.accn ?? '0000320193-25-000001',
      form: spec.form ?? '10-K',
      filed: spec.filed ?? '2025-02-10',
      ...(spec.fy !== undefined ? { fy: spec.fy } : {}),
      ...(spec.fp ? { fp: spec.fp } : {}),
    })
  }
  return { cik: 320193, entityName: 'Fixture Industries, Inc.', facts: { 'us-gaap': gaap } }
}

/** Two complete fiscal years, plus three quarters of a third. */
const FILER = factsOf([
  ...annualYear(2023, '2023-01-01', '2023-12-31', 350, '2024-02-10', '0000320193-24-000001'),
  ...annualYear(2024, '2024-01-01', '2024-12-31', 400, '2025-02-10', '0000320193-25-000001'),
  // Nine months of 2024 and of 2025, so a trailing twelve months can be built.
  {
    concept: 'Revenues',
    start: '2024-01-01',
    end: '2024-09-30',
    val: 290,
    form: '10-Q',
    filed: '2024-10-28',
    accn: '0000320193-24-000030',
  },
  {
    concept: 'Revenues',
    start: '2025-01-01',
    end: '2025-09-30',
    val: 320,
    form: '10-Q',
    filed: '2025-10-28',
    accn: '0000320193-25-000030',
  },
  // The discrete third quarter of 2025, which shares its end date with the
  // nine-month figure above.
  {
    concept: 'Revenues',
    start: '2025-07-01',
    end: '2025-09-30',
    val: 110,
    form: '10-Q',
    filed: '2025-10-28',
    accn: '0000320193-25-000030',
  },
  {
    concept: 'Assets',
    end: '2025-09-30',
    val: 1_250,
    form: '10-Q',
    filed: '2025-10-28',
    accn: '0000320193-25-000030',
  },
])

function annualYear(
  fy: number,
  start: string,
  end: string,
  revenue: number,
  filed: string,
  accn: string,
): Spec[] {
  const base = { start, end, form: '10-K', fy, fp: 'FY', filed, accn }
  return [
    { ...base, concept: 'Revenues', val: revenue },
    { ...base, concept: 'CostOfRevenue', val: revenue * 0.6 },
    { ...base, concept: 'NetIncomeLoss', val: revenue * 0.2 },
    { ...base, concept: 'NetCashProvidedByUsedInOperatingActivities', val: revenue * 0.25 },
    { ...base, concept: 'PaymentsToAcquirePropertyPlantAndEquipment', val: revenue * 0.08 },
    { ...base, concept: 'Assets', start: undefined as unknown as string, val: revenue * 3 },
  ]
}

describe('statements assembly', () => {
  const built = buildStatements(indexFacts(FILER), RETRIEVED)

  test('annual and quarterly periods are offered; year-to-date windows are not', () => {
    const labels = built.periods.map((p) => p.period.label)
    assert.ok(labels.includes('FY2023'))
    assert.ok(labels.includes('FY2024'))
    assert.ok(labels.includes('Q3 2025'))
    assert.ok(
      !labels.some((l) => l.includes('through')),
      'a nine-month figure in a list of quarters is the confusion this layer exists to prevent',
    )
  })

  test('periods carry their real end dates and fiscal labels', () => {
    const fy2024 = built.periods.find((p) => p.period.label === 'FY2024')
    assert.equal(fy2024?.period.endDate, '2024-12-31')
    assert.equal(fy2024?.period.type, 'annual')
    assert.equal(fy2024?.period.fiscalYear, 2024)

    const q3 = built.periods.find((p) => p.period.label === 'Q3 2025')
    assert.equal(q3?.period.type, 'quarterly')
    assert.equal(q3?.period.fiscalQuarter, 3)
  })

  test('the quarter carries the quarter, not the nine months', () => {
    const q3 = built.periods.find((p) => p.period.label === 'Q3 2025')
    assert.equal(q3?.revenue, 110)
  })

  test('a reported period names the filing it came from', () => {
    const fy2024 = built.periods.find((p) => p.period.label === 'FY2024')
    assert.match(fy2024?.provenance.source ?? '', /10-K filed 2025-02-10/)
    assert.match(fy2024?.provenance.source ?? '', /0000320193-25-000001/)
    assert.equal(fy2024?.provenance.quality, 'eod')
    assert.equal(isDemo(fy2024?.provenance as never), false)
  })

  test('the provenance says how much of the statement is our arithmetic', () => {
    const fy2024 = built.periods.find((p) => p.period.label === 'FY2024')
    // Gross profit and free cash flow are derived; the rest are as filed.
    assert.match(fy2024?.provenance.note ?? '', /as reported/)
    assert.match(fy2024?.provenance.note ?? '', /calculated from them/)
    assert.match(fy2024?.provenance.note ?? '', /not reported in a form this layer accepts/)
  })

  test('free cash flow is present and is the subtraction, not a reported line', () => {
    const fy2024 = built.periods.find((p) => p.period.label === 'FY2024')
    // OCF 100 − capex 32
    assert.equal(fy2024?.operatingCashFlow, 100)
    assert.equal(fy2024?.capitalExpenditures, -32)
    assert.equal(fy2024?.freeCashFlow, 68)
  })

  test('each line records whether the filer reported it or we computed it', () => {
    const fy2024 = built.periods.find((p) => p.period.label === 'FY2024')

    assert.equal(fy2024?.basis?.revenue, 'reported')
    assert.equal(fy2024?.basis?.operatingCashFlow, 'reported')
    assert.equal(
      fy2024?.basis?.grossProfit,
      'derived',
      'the filer did not tag gross profit, so it is our subtraction',
    )
    assert.equal(
      fy2024?.basis?.freeCashFlow,
      'derived',
      'nobody reports free cash flow — it is not a GAAP measure',
    )
    assert.equal(fy2024?.basis?.inventory, undefined, 'an unresolved line has no basis')
  })

  test('every line of a trailing period is our arithmetic', () => {
    const ttm = buildStatements(indexFacts(FILER), RETRIEVED).ttm
    assert.equal(ttm?.basis?.revenue, 'derived')
    assert.equal(ttm?.basis?.totalAssets, 'derived')
  })

  test('a line the filer did not tag is absent, not zero', () => {
    const fy2024 = built.periods.find((p) => p.period.label === 'FY2024')
    assert.equal(fy2024?.inventory, undefined)
    assert.equal(fy2024?.totalEquity, undefined)
  })

  test('periods come back in chronological order', () => {
    const dates = built.periods.map((p) => p.period.endDate)
    assert.deepEqual([...dates].sort(), dates)
  })
})

describe('the trailing twelve months is labelled as a calculation', () => {
  const built = buildStatements(indexFacts(FILER), RETRIEVED)

  test('it is attributed to LES Markets, never to the SEC', () => {
    assert.equal(built.ttm?.provenance.provider, 'LES Markets')
    assert.equal(built.ttm?.provenance.quality, 'calculated')
  })

  test('it shows the arithmetic and the periods behind it', () => {
    assert.equal(built.ttm?.provenance.formula, 'FY2024 + 2025 through Q3 − 2024 through Q3')
    assert.equal(built.ttm?.revenue, 430) // 400 + 320 − 290
  })

  test('the chain reaches back to the filings the figures came from', () => {
    const chain = sourceChain(built.ttm?.provenance as never)
    assert.ok(
      chain.some((p) => /10-K filed/.test(p.source)),
      'a reader following the chain must arrive at a filing',
    )
    assert.equal(isDemo(built.ttm?.provenance as never), false)
  })

  test('the balance sheet on a trailing period is the latest, not a sum', () => {
    assert.equal(built.ttm?.totalAssets, 1_250)
  })
})

describe('what the SEC does not publish', () => {
  test('valuation multiples come back empty, with the reason attached', () => {
    const valuation = emptyValuation(RETRIEVED)
    assert.equal(valuation.peTrailing, undefined)
    assert.equal(valuation.evEbitda, undefined)
    assert.match(valuation.provenance.note ?? '', /share price/)
    assert.match(valuation.provenance.note ?? '', /neither reported nor synthetic/)
  })

  test('the reason does not claim a price provider is missing', () => {
    // It said exactly that for a year after one was added, which sent a reader
    // to configure something that was already configured. The adapter's honest
    // statement is about itself — a filing has no share price in it — not about
    // what the rest of the application has been wired to.
    const note = emptyValuation(RETRIEVED).provenance.note ?? ''
    assert.doesNotMatch(note, /no equity price provider is configured/i)
    assert.doesNotMatch(note, /not configured/i)
  })

  test('the profile leaves unknown fields absent rather than inventing them', () => {
    const submissions: SubmissionsResponse = {
      name: 'Fixture Industries, Inc.',
      sic: '3559',
      sicDescription: 'Special Industry Machinery',
      exchanges: ['Nasdaq'],
      addresses: { business: { city: 'Cupertino', stateOrCountry: 'CA' } },
    }
    const profile = buildProfile('FIX', '0000320193', 'Fixture', submissions, RETRIEVED)

    assert.equal(profile.instrument.name, 'Fixture Industries, Inc.')
    assert.equal(profile.instrument.exchange, 'Nasdaq')
    assert.equal(profile.instrument.industry, 'Special Industry Machinery')
    assert.equal(profile.instrument.cik, '0000320193')
    assert.equal(profile.headquarters, 'Cupertino, CA')

    assert.equal(profile.employees, undefined, 'the SEC does not publish headcount')
    assert.equal(profile.ceo, undefined)
    assert.equal(profile.founded, undefined)
    assert.equal(profile.website, undefined)
    assert.match(profile.provenance.note ?? '', /absent rather than estimated/)
  })

  test('a company with no financial statements produces no periods', () => {
    const built = buildStatements(indexFacts({ cik: 1, facts: {} }), RETRIEVED)
    assert.deepEqual(built.periods, [])
    assert.equal(built.ttm, undefined)
  })
})

describe('company identification comes from the SEC’s own index', () => {
  test('CIKs are padded to the ten digits EDGAR expects', () => {
    assert.equal(normaliseCik(320193), '0000320193')
    assert.equal(normaliseCik('320193'), '0000320193')
    assert.equal(normaliseCik('0000320193'), '0000320193')
    assert.equal(normaliseCik('CIK0000320193'), '0000320193')
  })

  test('a value that is not a CIK is rejected rather than padded into one', () => {
    assert.equal(normaliseCik(''), null)
    assert.equal(normaliseCik(null), null)
    assert.equal(normaliseCik('12345678901'), null)
  })

  test('archive paths take the unpadded form', () => {
    assert.equal(archiveCik('0000320193'), '320193')
  })

  test('the ticker index is read as the SEC publishes it', () => {
    const map = buildTickerMap({
      '0': { cik_str: 320193, ticker: 'aapl', title: 'Apple Inc.' },
      '1': { cik_str: 18230, ticker: 'CAT', title: 'Caterpillar Inc.' },
      // Entries without a ticker exist in the file and are not companies a
      // user can search for.
      '2': { cik_str: 99999, ticker: '', title: 'No Ticker Co' },
    })

    assert.equal(map.get('AAPL')?.cik, '0000320193')
    assert.equal(map.get('AAPL')?.name, 'Apple Inc.')
    assert.equal(map.get('CAT')?.cik, '0000018230')
    assert.equal(map.size, 2)
  })
})
