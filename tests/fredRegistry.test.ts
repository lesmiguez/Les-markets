/**
 * The FRED series registry and the data dictionary.
 *
 * Three things are being defended here, each with a failure mode that would put
 * a wrong number on a screen while looking entirely plausible:
 *
 *   - the registry is the *only* place a FRED identifier appears, so a reader
 *     checking the data dictionary is checking the thing that actually runs
 *   - a transformed series is declared as a calculation, with units that match
 *     what the transformation produces
 *   - the checked-in documentation matches the registry exactly
 *
 * The third is the one that rots silently. A dictionary that was true in March
 * is worse than no dictionary, because it will be believed.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  FRED_CURVE_SERIES,
  FRED_SERIES,
  describeTransform,
  fredSeries,
  fredSeriesFor,
  fredSeriesUrl,
  isCalculated,
  macroMeta,
} from '../src/providers/live/fredRegistry.ts'
import { applyTransform, observationLimit, seriesProvenance } from '../src/providers/live/fred.ts'
import { renderDataDictionary } from '../tools/dataDictionary.ts'
import { TREASURY_TENORS, type MacroObservation } from '../src/domain/types.ts'
import { isDemo } from '../src/domain/provenance.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative: string): string => readFileSync(path.join(ROOT, relative), 'utf8')

describe('the registry is the single source of FRED identifiers', () => {
  test('the adapter names no series of its own', () => {
    const adapter = read('src/providers/live/fred.ts')
    const named = FRED_SERIES.map((e) => e.seriesId).filter((id) => adapter.includes(id))
    assert.deepEqual(
      named,
      [],
      'a series identifier in the adapter can disagree with the registry, and therefore with the documentation',
    )
  })

  test('no view or panel reaches for a FRED identifier directly', () => {
    // The demo engine mirrors FRED's identifiers on purpose, so that switching
    // providers does not change what the macro screen routes on; and the teach
    // drawer maps those same keys to explanations. Neither issues a request.
    const offenders: string[] = []
    for (const file of ['src/views/macro.ts', 'src/panels/macroHistory.ts', 'src/shell/app.ts']) {
      const text = read(file)
      for (const entry of FRED_SERIES) {
        if (text.includes(`'${entry.seriesId}'`)) offenders.push(`${file}: ${entry.seriesId}`)
      }
    }
    assert.deepEqual(offenders, [])
  })

  test('identifiers are unique in both directions', () => {
    assert.equal(new Set(FRED_SERIES.map((e) => e.id)).size, FRED_SERIES.length)
    assert.equal(new Set(FRED_SERIES.map((e) => e.seriesId)).size, FRED_SERIES.length)
  })

  test('lookup by identifier, and by category', () => {
    assert.equal(fredSeries('CPIAUCSL')?.seriesId, 'CPIAUCSL')
    assert.equal(fredSeries('NOT_A_SERIES'), undefined)
    assert.ok(fredSeriesFor('inflation').every((e) => e.category === 'inflation'))
    assert.equal(fredSeriesFor().length, FRED_SERIES.length)
  })

  test('every entry links to its own source', () => {
    for (const entry of FRED_SERIES) {
      assert.equal(fredSeriesUrl(entry), `https://fred.stlouisfed.org/series/${entry.seriesId}`)
    }
  })
})

describe('every entry is completely described', () => {
  test('no field is left blank', () => {
    for (const entry of FRED_SERIES) {
      for (const field of [
        'id',
        'seriesId',
        'sourceAgency',
        'name',
        'shortName',
        'category',
        'sourceUnits',
        'displayUnits',
        'description',
        'rationale',
      ] as const) {
        assert.ok(
          entry[field].trim().length > 0,
          `${entry.seriesId} has no ${field}; the data dictionary would have a hole in it`,
        )
      }
    }
  })

  test('a rationale is an argument, not a label', () => {
    for (const entry of FRED_SERIES) {
      assert.ok(
        entry.rationale.length > 40,
        `${entry.seriesId} does not say why it is in the product`,
      )
    }
  })

  test('a percentage-change series declares percentage units', () => {
    for (const entry of FRED_SERIES) {
      if (entry.transform !== 'yoy_pct' && entry.transform !== 'mom_pct') continue
      assert.equal(
        entry.unitKind,
        'percent',
        `${entry.seriesId} is transformed into a rate but does not declare percent units`,
      )
      assert.match(entry.displayUnits, /percent/i)
    }
  })

  test('an untransformed series displays the units it was published in', () => {
    for (const entry of FRED_SERIES) {
      if (entry.transform !== 'level') continue
      assert.equal(
        entry.displayUnits,
        entry.sourceUnits,
        `${entry.seriesId} claims to be served as published but changes its units`,
      )
    }
  })

  test('a scaled series keeps its concept and changes only its units', () => {
    for (const entry of FRED_SERIES) {
      if (!entry.transform.startsWith('scale_')) continue
      assert.notEqual(entry.displayUnits, entry.sourceUnits)
      assert.equal(
        isCalculated(entry),
        false,
        `${entry.seriesId} is a unit conversion, not a calculation — it is the same reported fact`,
      )
    }
  })
})

describe('transformations', () => {
  const monthly = (values: number[], startYear = 2025): MacroObservation[] =>
    values.map((value, i) => ({
      date: `${startYear + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`,
      value,
    }))

  test('a level is passed through untouched', () => {
    const input = monthly([1, 2, 3])
    assert.deepEqual(applyTransform(input, 'level', 'monthly'), input)
  })

  test('millions become trillions', () => {
    const out = applyTransform(
      [{ date: '2026-09-03', value: 6_600_000 }],
      'scale_millions',
      'weekly',
    )
    assert.equal(out[0]?.value, 6.6)
  })

  test('billions become trillions', () => {
    const out = applyTransform(
      [{ date: '2026-08-01', value: 21_400 }],
      'scale_thousands',
      'monthly',
    )
    assert.equal(out[0]?.value, 21.4)
  })

  test('a period change is the first difference, and drops the first observation', () => {
    const out = applyTransform(monthly([159_000, 159_150, 159_230]), 'period_change', 'monthly')
    assert.equal(out.length, 2)
    assert.equal(out[0]?.value, 150)
    assert.equal(out[0]?.date, '2025-02-01', 'the change is dated to the later month')
  })

  test('year-over-year compares against the observation a year back, by date', () => {
    // Thirteen monthly index levels: the first YoY point can only be the last.
    const levels = Array.from({ length: 13 }, (_, i) => 100 + i)
    const out = applyTransform(monthly(levels), 'yoy_pct', 'monthly')
    assert.equal(out.length, 1)
    assert.equal(out[0]?.date, '2026-01-01')
    assert.equal(out[0]?.value, 12) // 112 vs 100
  })

  test('a gap in the series does not silently become a thirteen-month comparison', () => {
    // January 2025 then February 2026 — thirteen months apart, outside tolerance.
    const out = applyTransform(
      [
        { date: '2025-01-01', value: 100 },
        { date: '2026-02-01', value: 112 },
      ],
      'yoy_pct',
      'monthly',
    )
    assert.deepEqual(out, [], 'no comparison is better than one labelled with the wrong interval')
  })

  test('year-over-year requests an extra year of history', () => {
    const cpi = fredSeries('CPIAUCSL')
    const unrate = fredSeries('UNRATE')
    assert.ok(cpi && unrate)
    assert.ok(
      observationLimit(cpi) > observationLimit(unrate),
      'without the extra year the first twelve points would be missing',
    )
  })
})

describe('provenance carries the whole story', () => {
  test('a reported series is an observation, not a calculation', () => {
    const entry = fredSeries('UNRATE')
    assert.ok(entry)
    const p = seriesProvenance(
      entry,
      { date: '2026-08-01', value: 4.3 },
      '2026-09-13T12:00:00.000Z',
    )

    assert.equal(p.quality, 'eod')
    assert.equal(p.formula, undefined)
    assert.equal(p.asOf, '2026-08-01T00:00:00.000Z', 'when it was observed')
    assert.equal(p.retrievedAt, '2026-09-13T12:00:00.000Z', 'when we fetched it')
    assert.match(p.source ?? '', /UNRATE/)
    assert.match(p.note ?? '', /Bureau of Labor Statistics/)
    assert.equal(isDemo(p), false)
  })

  test('a transformed series is a calculation, and says what the arithmetic was', () => {
    const entry = fredSeries('CPIAUCSL')
    assert.ok(entry)
    const p = seriesProvenance(entry, { date: '2026-08-01', value: 2.7 })

    assert.equal(p.quality, 'calculated')
    assert.match(p.formula ?? '', /twelve months earlier/)
    assert.match(p.formula ?? '', /index 1982-1984=100/, 'the inputs are named in their own units')
  })

  test('a unit conversion stays a reported observation', () => {
    const entry = fredSeries('WALCL')
    assert.ok(entry)
    const p = seriesProvenance(entry, { date: '2026-09-09', value: 6.6 })

    assert.equal(p.quality, 'eod', 'trillions and millions are the same fact')
    assert.match(p.note ?? '', /divided by one million/)
  })

  test('the release cadence and revision risk reach the reader', () => {
    const entry = fredSeries('PAYEMS')
    assert.ok(entry)
    const p = seriesProvenance(entry, { date: '2026-08-01', value: 150 })
    assert.match(p.note ?? '', /first Friday/)
    assert.match(p.note ?? '', /Revisions: high/)
  })

  test('a series with no observation still dates its provenance', () => {
    const entry = fredSeries('ICSA')
    assert.ok(entry)
    const p = seriesProvenance(entry, null, '2026-09-13T12:00:00.000Z')
    assert.equal(p.asOf, '2026-09-13T12:00:00.000Z')
  })
})

describe('projection onto the domain model', () => {
  test('the card shows display units and keeps the source identifier', () => {
    const entry = fredSeries('M2SL')
    assert.ok(entry)
    const meta = macroMeta(entry)

    assert.equal(meta.units, 'Trillions of dollars', 'what sits under the number on the card')
    assert.equal(meta.sourceId, 'M2SL', 'so a reader can trace it back')
    assert.equal(meta.id, entry.id)
    assert.equal(meta.polarity, entry.polarity)
  })
})

describe('the fallback curve is honest about being partial', () => {
  test('it names only tenors FRED actually carries', () => {
    for (const tenor of Object.keys(FRED_CURVE_SERIES)) {
      assert.ok(
        (TREASURY_TENORS as readonly string[]).includes(tenor),
        `${tenor} is not an official Treasury tenor`,
      )
    }
  })

  test('the bill tenors FRED does not publish are absent, not invented', () => {
    for (const tenor of ['1.5M', '2M', '4M'] as const) {
      assert.equal(
        FRED_CURVE_SERIES[tenor],
        undefined,
        'FRED has no constant-maturity series for this tenor; inventing one would fabricate a point',
      )
    }
  })
})

describe('the data dictionary matches the code', () => {
  test('the checked-in document is what the registry renders', () => {
    // Compared as a boolean rather than with assert.equal: a diff of two
    // 25,000-character documents tells a reader nothing they can act on, and
    // the remedy is one command.
    assert.ok(
      read('docs/DATA_DICTIONARY.md') === renderDataDictionary(),
      'docs/DATA_DICTIONARY.md has drifted from the series registry — run `npm run docs`',
    )
  })

  test('every series is documented, with its identifier and its transformation', () => {
    const doc = read('docs/DATA_DICTIONARY.md')
    for (const entry of FRED_SERIES) {
      assert.ok(doc.includes(`\`${entry.seriesId}\``), `${entry.seriesId} is undocumented`)
      assert.ok(doc.includes(entry.rationale), `${entry.seriesId} does not say why it is here`)
      assert.ok(
        doc.includes(describeTransform(entry)),
        `${entry.seriesId} does not disclose its transformation`,
      )
    }
  })

  test('every Treasury tenor is documented', () => {
    const doc = read('docs/DATA_DICTIONARY.md')
    for (const tenor of TREASURY_TENORS) assert.ok(doc.includes(`| ${tenor} |`))
  })

  test('calculated series are marked as calculations', () => {
    const doc = read('docs/DATA_DICTIONARY.md')
    for (const entry of FRED_SERIES.filter(isCalculated)) {
      const block = doc.slice(doc.indexOf(`#### ${entry.shortName} — \`${entry.seriesId}\``))
      assert.match(
        block.slice(0, 1200),
        /Classification\*\* — calculated by LES \| Markets/,
        `${entry.seriesId} is derived but the dictionary does not say so`,
      )
    }
  })

  test('the dictionary never claims synthetic data is live', () => {
    const doc = read('docs/DATA_DICTIONARY.md')
    assert.match(doc, /Synthetic\. Never shown as anything else/)
    assert.match(doc, /never claims the synthetic data is live/)
  })
})
