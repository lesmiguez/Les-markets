/**
 * Company Intelligence — the two defects found by auditing a live AAPL page.
 *
 * Both were invisible to the existing suite for the same reason: nothing tested
 * what the *page* ends up holding, only what each layer returns in isolation.
 *
 *  1. **EBITDA was never derived for a company whose fundamentals come from the
 *     SEC.** There is no XBRL concept for it — it is a non-GAAP measure and
 *     lives in a filing's narrative, not its tagged facts — so the normalisation
 *     layer resolved nothing and left it `undefined`. Operating income and
 *     depreciation were both sitting in the same period object. Two of the
 *     twelve metrics on the company snapshot are ratios to EBITDA, and both were
 *     permanently blank for every real filer.
 *
 *  2. **The price chart on the company page carried no source label.** The panel
 *     renders a provenance chip in its framed form and dropped it in the `bare`
 *     form, which is the one the company page uses. A chart whose bars came from
 *     the demo engine therefore rendered unlabelled directly beneath a header
 *     reading `LIVE · IEX` — one claim appearing to cover two observations that
 *     can come from different feeds, and sometimes from different providers
 *     entirely.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildStatements } from '../src/providers/live/sec.ts'
import { indexFacts, type CompanyFactsResponse, type XbrlFact } from '../src/providers/live/secFacts.ts'
import { CONCEPT_RULES } from '../src/providers/live/secConcepts.ts'
import { evToEbitda, netDebt, netDebtToEbitda } from '../src/calc/metrics.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RETRIEVED = '2026-09-16T12:00:00.000Z'

// -----------------------------------------------------------------------------
// A filer shaped like the one that exposed this
// -----------------------------------------------------------------------------

interface Spec {
  concept: string
  start?: string
  end: string
  val: number
}

function facts(specs: readonly Spec[]): CompanyFactsResponse {
  const gaap: Record<string, { units: Record<string, XbrlFact[]> }> = {}
  for (const spec of specs) {
    const entry = (gaap[spec.concept] ??= { units: {} })
    const bucket = (entry.units['USD'] ??= [])
    bucket.push({
      ...(spec.start ? { start: spec.start } : {}),
      end: spec.end,
      val: spec.val,
      accn: '0000320193-25-000001',
      form: '10-K',
      filed: '2025-11-01',
      fy: Number(spec.end.slice(0, 4)),
      fp: 'FY',
    })
  }
  return { cik: 320193, entityName: 'Fixture Industries, Inc.', facts: { 'us-gaap': gaap } }
}

/**
 * Proportions borrowed from a large-cap hardware filer, scaled to billions:
 * a wide operating margin, modest depreciation, more gross debt than cash. The
 * exact figures do not matter — what matters is that operating income and
 * depreciation are both present while EBITDA is not reported, which is the
 * situation every real SEC filer is in.
 */
const year = (fy: number, revenue: number): Spec[] => {
  const base = { start: `${fy}-01-01`, end: `${fy}-12-31` }
  return [
    { ...base, concept: 'Revenues', val: revenue },
    { ...base, concept: 'CostOfRevenue', val: revenue * 0.55 },
    { ...base, concept: 'OperatingIncomeLoss', val: revenue * 0.32 },
    { ...base, concept: 'DepreciationDepletionAndAmortization', val: revenue * 0.03 },
    { ...base, concept: 'NetIncomeLoss', val: revenue * 0.25 },
    { ...base, concept: 'NetCashProvidedByUsedInOperatingActivities', val: revenue * 0.35 },
    { ...base, concept: 'PaymentsToAcquirePropertyPlantAndEquipment', val: revenue * 0.025 },
    { concept: 'Assets', end: `${fy}-12-31`, val: revenue * 1.6 },
    { concept: 'StockholdersEquity', end: `${fy}-12-31`, val: revenue * 0.15 },
    { concept: 'LongTermDebtNoncurrent', end: `${fy}-12-31`, val: revenue * 0.22 },
    { concept: 'CashAndCashEquivalentsAtCarryingValue', end: `${fy}-12-31`, val: revenue * 0.08 },
    { concept: 'ShortTermInvestments', end: `${fy}-12-31`, val: revenue * 0.09 },
  ]
}

const FILER = facts([...year(2024, 380), ...year(2025, 410)])

describe('EBITDA is derived, because no filer reports it', () => {
  const built = buildStatements(indexFacts(FILER), RETRIEVED)
  const fy2025 = built.periods.find((p) => p.period.label === 'FY2025')

  test('the concept table carries a rule for it', () => {
    // The bug was an absence, so the absence is what the test names.
    const rule = CONCEPT_RULES.find((r) => r.metric === 'ebitda')
    assert.ok(rule, 'there must be a rule for ebitda')
    assert.equal(rule?.preferred.length, 0, 'EBITDA has no XBRL concept to prefer')
    assert.ok(rule?.derivation, 'so it can only ever be arithmetic')
  })

  test('a reported period carries EBITDA = operating income + D&A', () => {
    assert.ok(fy2025, 'FY2025 should be present')
    const ebit = fy2025?.operatingIncome
    const da = fy2025?.depreciationAmortisation
    assert.ok(ebit !== undefined && da !== undefined, 'both inputs are reported')
    assert.equal(fy2025?.ebitda, (ebit as number) + (da as number))
  })

  test('it is labelled as our arithmetic, not as a reported figure', () => {
    // A derived line that claimed to be filed would be the worse failure.
    assert.equal(fy2025?.basis?.['ebitda'], 'derived')
  })

  test('the trailing twelve months carries it too', () => {
    assert.ok(built.ttm, 'a TTM period should be built')
    assert.ok(built.ttm?.ebitda !== undefined, 'TTM EBITDA must not be blank')
    assert.equal(
      built.ttm?.ebitda,
      (built.ttm?.operatingIncome as number) + (built.ttm?.depreciationAmortisation as number),
    )
  })

  test('the two snapshot metrics that need it now compute', () => {
    // This is the user-visible half: both were permanently blank before.
    const ttm = built.ttm
    const nd = netDebt(ttm?.totalDebt, ttm?.cashAndEquivalents, ttm?.shortTermInvestments)
    assert.ok(netDebtToEbitda(nd, ttm?.ebitda) !== null, 'net debt / EBITDA must resolve')
    // EV is still unavailable without a price; given one, the ratio works.
    assert.ok(evToEbitda(1_000, ttm?.ebitda) !== null, 'EV / EBITDA must resolve given an EV')
  })

  test('a filer that reports no depreciation still gets no EBITDA', () => {
    // The derivation requires both inputs. Inventing one would be worse than
    // leaving the metric blank, which is what the `required` flags are for.
    const sparse = facts([
      ...year(2024, 380).filter((s) => s.concept !== 'DepreciationDepletionAndAmortization'),
      ...year(2025, 410).filter((s) => s.concept !== 'DepreciationDepletionAndAmortization'),
    ])
    const out = buildStatements(indexFacts(sparse), RETRIEVED)
    const p = out.periods.find((x) => x.period.label === 'FY2025')
    assert.equal(p?.ebitda, undefined)
  })
})

// -----------------------------------------------------------------------------
// The chart's source label
// -----------------------------------------------------------------------------

/**
 * Asserted against the source rather than a rendered tree.
 *
 * The panel needs a DOM to build, and this project has no DOM in tests by
 * design. What made the bug possible is structural and is visible in the
 * source: one branch of `chartPanel` rendered the chip and the other did not.
 * So the test pins the structure — both branches reference the same chip
 * builder — which is the property that was violated.
 */
describe('the company chart states its own source', () => {
  const source = readFileSync(path.join(ROOT, 'src/panels/chart.ts'), 'utf8')

  test('the bare branch renders the provenance chip', () => {
    const bare = source.slice(source.indexOf('if (options.bare)'))
    const branch = bare.slice(0, bare.indexOf('return panel('))
    assert.match(
      branch,
      /sourceChip\(\)/,
      'the bare chart — the one the company page uses — must show where its bars came from',
    )
  })

  test('both branches use one chip builder, so neither can drift from the other', () => {
    assert.equal(
      source.match(/provenanceChip\(/g)?.length,
      1,
      'exactly one call site: two would be two things to remember',
    )
    assert.equal(source.match(/sourceChip\(\)/g)?.length, 2, 'used by the bare and framed forms')
  })

  test('the chip reads the series provenance, not the quote', () => {
    // The whole point: the header's `LIVE · IEX` describes the quote, and the
    // bars are a different observation from a different feed.
    assert.match(source, /provenanceChip\(series\.provenance/)
  })
})
