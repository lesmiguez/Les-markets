/**
 * V1 integrity.
 *
 * Six promises the product makes about itself, each one checkable, each one the
 * kind of thing that rots quietly. They are grouped here rather than spread
 * across the suites they touch because they share a single subject: whether a
 * reader can believe what is on the screen.
 *
 * Several are assertions about source files rather than about return values.
 * That is deliberate and it is the right tool for this particular class of
 * defect: "Compare must never read the demo engine" is a statement about what
 * the module is allowed to depend on, and a test that calls `compareView()`
 * with a stub would pass whether or not the import existed. The dependency is
 * the invariant, so the dependency is what is pinned.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ALERTS_DEFERRED, CALENDAR_DEFERRED, SCREENER_DEFERRED } from '../src/views/deferredSpecs.ts'
import { TRACKED_COMPANY_COUNT } from '../src/providers/demo/universe.ts'
import { provenanceLabel, isDemo } from '../src/domain/provenance.ts'
import { NAV } from '../src/shell/navigation.ts'
import type { Provenance } from '../src/domain/provenance.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8')

// -----------------------------------------------------------------------------
// 1. Compare cannot silently substitute demo company data
// -----------------------------------------------------------------------------

describe('Compare is built only from live sources', () => {
  const source = read('src/views/compare.ts')

  test('it imports nothing from the demo engine', () => {
    assert.doesNotMatch(
      source,
      /from '\.\.\/providers\/demo\//,
      'a comparison built on synthetic companies would answer a real question with invented data',
    )
  })

  test('its only data comes from the same two calls the company page makes', () => {
    assert.match(source, /api\.company\.fundamentals\(/)
    assert.match(source, /api\.market\.quotes\(/)
    // No third source: one arithmetic, not two.
    const apiCalls = [...source.matchAll(/api\.[a-z]+\.[a-zA-Z]+\(/g)].map((m) => m[0])
    assert.deepEqual(
      [...new Set(apiCalls)].sort(),
      ['api.company.fundamentals(', 'api.market.quotes('],
    )
  })

  test('every metric is an existing shared function, not a local reimplementation', () => {
    assert.match(source, /from '\.\.\/calc\/metrics\.ts'/)
  })

  test('each column states its own provenance', () => {
    // Two chips per column: the filings the figures came from, and the quote.
    assert.match(source, /provenanceChip\(side\.fundamentals\.provenance/)
    assert.match(source, /provenanceChip\(side\.quote\.provenance/)
  })

  test('a row is only a comparison when both sides reported the figure', () => {
    // The guard that stops a one-sided row from reading as a narrow win.
    assert.match(source, /const comparable = va !== null && vb !== null/)
  })

  test('a missing figure renders as absent rather than as zero', () => {
    assert.match(source, /v === null \? '—'/)
  })
})

// -----------------------------------------------------------------------------
// 2 & 3. Calendar and Alerts carry nothing fabricated
// -----------------------------------------------------------------------------

describe('the deferred screens show nothing simulated', () => {
  const cases = [
    ['Calendar', CALENDAR_DEFERRED, 'src/views/deferred.ts'],
    ['Alerts', ALERTS_DEFERRED, 'src/views/deferred.ts'],
    ['Screeners', SCREENER_DEFERRED, 'src/views/deferred.ts'],
  ] as const

  for (const [name, spec] of cases) {
    test(`${name} states plainly that nothing is displayed`, () => {
      assert.ok(spec.assurance.length > 0, 'the promise has to be on the page, not only in a commit')
      assert.match(spec.assurance, /\bno\b/i)
    })

    test(`${name} gives a concrete reason rather than a date`, () => {
      assert.ok(spec.because.length > 80, 'a reason short enough to be "coming soon" is not a reason')
      assert.doesNotMatch(spec.because, /coming soon/i)
    })

    test(`${name} only sends the reader to screens that work`, () => {
      for (const alt of spec.alternatives ?? []) {
        const target = NAV.find((n) => n.href === alt.href)
        assert.ok(target, `${alt.href} is not a navigation destination`)
        assert.equal(target?.phase, 1, `${alt.href} is itself not available`)
      }
    })
  }

  test('the view that renders them has no data source at all', () => {
    // The strongest form of "no fake events": nothing to fetch them with.
    const source = read('src/views/deferred.ts')
    assert.doesNotMatch(source, /providers\/client\.ts/)
    assert.doesNotMatch(source, /providers\/demo\//)
    assert.doesNotMatch(source, /\bapi\./)
  })

  test('Calendar promises no events and Alerts promises no alerts', () => {
    assert.match(CALENDAR_DEFERRED.assurance, /no events/i)
    assert.match(ALERTS_DEFERRED.assurance, /no alerts/i)
  })
})

// -----------------------------------------------------------------------------
// 4. Research holds nothing that was not typed by the reader
// -----------------------------------------------------------------------------

describe('Research contains no canned content', () => {
  const source = read('src/views/research.ts')

  test('it reads only the local store — no provider, no server', () => {
    assert.doesNotMatch(source, /providers\/demo\//)
    assert.doesNotMatch(source, /providers\/client\.ts/)
    assert.match(source, /from '\.\.\/persistence\/store\.ts'/)
  })

  test('a note only appears in the list once the reader has written something', () => {
    // `isFilled` is what stops an empty scaffold from looking like research.
    assert.match(source, /const isFilled =/)
    assert.match(source, /\.filter\(isFilled\)/)
  })

  test('the placeholder text is a prompt, never a prefilled answer', () => {
    // Every seeded string is a question put to the reader; none is a claim
    // about a company that could be mistaken for something they wrote.
    const sections = source.slice(source.indexOf('const SECTIONS'), source.indexOf('const isFilled'))
    const placeholders = [...sections.matchAll(/placeholder: '([^']+)'/g)].map((m) => m[1] as string)
    assert.ok(placeholders.length >= 8, 'every section should prompt')
    for (const text of placeholders) {
      assert.match(text, /\?$|keeping\.$/, `"${text}" reads as content rather than a prompt`)
    }
  })

  test('the screen says where the notes are stored', () => {
    assert.match(source, /Stored in this browser only/)
  })
})

// -----------------------------------------------------------------------------
// 5. The screener's universe is named, and it is not the market
// -----------------------------------------------------------------------------

describe('the tracked universe is never called the whole market', () => {
  test('the screener names its size and its limit', () => {
    const text = `${SCREENER_DEFERRED.summary} ${SCREENER_DEFERRED.because}`
    assert.match(text, new RegExp(String(TRACKED_COMPANY_COUNT)))
    assert.match(text, /this application follows|tracked/i)
  })

  test('nothing in the deferred copy claims market-wide coverage', () => {
    for (const spec of [SCREENER_DEFERRED, CALENDAR_DEFERRED, ALERTS_DEFERRED]) {
      const all = `${spec.summary} ${spec.because} ${spec.assurance}`
      assert.doesNotMatch(all, /\bthe entire (US )?market\b/i)
      assert.doesNotMatch(all, /\ball US (stocks|companies)\b/i)
    }
  })

  test('the mover lists name the universe on the panel', () => {
    assert.match(read('src/panels/movers.ts'), /not the whole market/i)
  })

  /**
   * The heat map's caveat lives in the data, not on the panel.
   *
   * The panel renders whatever the root node calls itself, and the label that
   * says "demo universe" is set by the provider. That is fine only because the
   * router sends `heatmap()` to the demo engine unconditionally — no live
   * source covers the constituents of an index — so the label always arrives.
   * Both halves are pinned, because either one changing alone would put an
   * unlabelled treemap of synthetic sectors on Market Pulse.
   */
  test('the heat map is always the demo engine, and always says so', () => {
    assert.match(
      read('src/providers/live/marketRouter.ts'),
      /heatmap\([^)]*\)[^{]*\{\s*return this\.routes\.demo\.heatmap/,
      'a live heat map would need index constituents, which no configured source supplies',
    )
    assert.match(read('src/providers/demo/market.ts'), /demo universe/)
    assert.match(read('src/panels/heatmap.ts'), /heat-summary-label/)
  })
})

// -----------------------------------------------------------------------------
// 6. A synthetic observation cannot pass for a live one
// -----------------------------------------------------------------------------

const prov = (quality: Provenance['quality']): Provenance => ({
  provider: 'LES Demo Engine',
  source: 'Synthetic',
  retrievedAt: '2026-09-16T12:00:00.000Z',
  asOf: '2026-09-16T12:00:00.000Z',
  quality,
})

describe('provenance cannot be mistaken for a live observation', () => {
  test('a demo observation labels itself DEMO and answers isDemo', () => {
    assert.match(provenanceLabel(prov('demo')), /DEMO/)
    assert.equal(isDemo(prov('demo')), true)
    assert.equal(isDemo(prov('live')), false)
  })

  test('no quality renders as a bare "LIVE" unless it is live', () => {
    for (const quality of ['demo', 'eod', 'estimated', 'calculated', 'delayed'] as const) {
      assert.doesNotMatch(
        provenanceLabel(prov(quality)),
        /^LIVE\b/,
        `${quality} must not open with LIVE`,
      )
    }
  })

  /**
   * Every panel that draws a market figure has to say where it came from.
   *
   * This is the check that would have caught the company chart, which rendered
   * a synthetic year of prices with no label beneath a header reading
   * `LIVE · IEX`. The list is explicit rather than derived: a new panel should
   * have to be added here deliberately, with a reason, rather than inheriting a
   * pass from a glob.
   */
  test('the market-facing panels each render a source', () => {
    const labelled: Record<string, RegExp> = {
      'src/panels/chart.ts': /provenanceChip\(series\.provenance/,
      'src/panels/curve.ts': /provenanceChip\(/,
      'src/panels/indices.ts': /provenanceChip\(/,
      'src/panels/news.ts': /provenanceChip\(/,
      'src/panels/todaysRead.ts': /provenanceChip\(/,
      // The ribbon marks the synthetic tiles rather than chipping all nine; the
      // aggregate in the status bar cannot say *which* tile degraded.
      'src/panels/strip.ts': /provenance\.quality === 'demo'/,
      // Movers carries its caveat as a sentence instead, because the figures it
      // shows are about a universe rather than about an instrument.
      'src/panels/movers.ts': /not the whole market/i,
      // The heat map's caveat arrives on the node label from the provider; it
      // has its own test above, which pins both halves.
      'src/panels/heatmap.ts': /heat-summary-label/,
    }

    for (const [file, pattern] of Object.entries(labelled)) {
      assert.match(read(file), pattern, `${file} draws market figures with no stated source`)
    }
  })

  test('every panel is accounted for, so a new one cannot slip past unlabelled', () => {
    const declared = new Set([
      'chart.ts',
      'curve.ts',
      'indices.ts',
      'news.ts',
      'todaysRead.ts',
      'strip.ts',
      'movers.ts',
      'heatmap.ts',
      // Renders the reader's own holdings and derived exposure, not an
      // observation of the market; the portfolio screen carries the provenance.
      'portfolioIntel.ts',
      // A macro series chart inside the macro view, which states its source on
      // the panel that owns it.
      'macroHistory.ts',
      // A navigation card into Company Intelligence — no figures of its own.
      'companyIntel.ts',
    ])
    const actual = readdirSync(path.join(ROOT, 'src/panels'), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .map((entry) => entry.name)
    for (const file of actual) {
      assert.ok(declared.has(file), `src/panels/${file} is new — decide how it states its source`)
    }
  })
})

// -----------------------------------------------------------------------------
// Navigation tells the truth about what works
// -----------------------------------------------------------------------------

describe('navigation readiness matches what the routes actually render', () => {
  const app = read('src/shell/app.ts')

  test('Compare and Research are marked available and route to real views', () => {
    for (const id of ['compare', 'research']) {
      assert.equal(NAV.find((n) => n.id === id)?.phase, 1, `${id} should be available in V1`)
    }
    assert.match(app, /compareView\(/)
    assert.match(app, /researchView\(/)
  })

  test('Screeners, Calendar and Alerts are marked deferred and route to the deferred view', () => {
    for (const id of ['screeners', 'calendar', 'alerts']) {
      assert.notEqual(NAV.find((n) => n.id === id)?.phase, 1, `${id} must not claim to be available`)
      assert.match(app, new RegExp(`'/${id}'.*deferredView`), `${id} must render the deferred view`)
    }
  })

  test('the roadmap view that used to serve these routes is gone', () => {
    // It named source files and listed foundations — useful to whoever writes
    // the code, noise to whoever is trying to use the product.
    assert.doesNotMatch(app, /roadmapView/)
  })
})
