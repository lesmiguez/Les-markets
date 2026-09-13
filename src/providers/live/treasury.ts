/**
 * U.S. Treasury daily par yield curve adapter.
 *
 * The Treasury publishes the par curve itself, which makes it the primary
 * source — FRED redistributes the same numbers a step removed. No key, no
 * registration, and the data is in the public domain.
 *
 * Three rules this adapter holds to, because each has a failure mode that would
 * put a wrong number on a screen:
 *
 *  - A tenor is emitted only where the source carries a value for that date.
 *    Treasury does not publish every column on every date, and an interpolated
 *    3-year presented beside a reported 2-year is a fabrication however
 *    reasonable the arithmetic.
 *  - A comparison date that is a weekend, a holiday or otherwise unpublished
 *    resolves to the most recent prior *observation*, and the curve carries
 *    that observation's real date. "One month ago" means the last curve on or
 *    before that date, and the interface is told which date it actually got.
 *  - Spreads are computed here, in code, and are labelled `calculated` with
 *    both legs' provenance attached. Treasury reports yields; it does not
 *    report 2s10s.
 *
 * Used for the curve only; the rest of the macro catalogue comes from FRED. A
 * `MacroDataProvider` that serves the curve and delegates everything else lets
 * the registry compose the two.
 */

import type {
  CurveComparison,
  MacroCategory,
  MacroSeries,
  RateSpread,
  TreasuryTenor,
  YieldCurve,
  YieldCurveSet,
} from '../../domain/types.ts'
import { TENOR_YEARS, TREASURY_TENORS } from '../../domain/types.ts'
import type { Provenance } from '../../domain/provenance.ts'
import {
  ProviderError,
  type HealthReport,
  type MacroDataProvider,
  type ProviderIdentity,
} from '../types.ts'
import { fetchText, parseCsv } from './http.ts'

const IDENTITY: ProviderIdentity = {
  id: 'treasury',
  name: 'U.S. Department of the Treasury',
  isDemo: false,
  attribution: 'Daily Treasury Par Yield Curve Rates, U.S. Department of the Treasury.',
  termsUrl:
    'https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics',
}

const CSV_URL =
  'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve&field_tdr_date_value={year}&page&_format=csv'

const TEXT_VIEW_URL =
  'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve'

/**
 * Treasury's column headings, mapped onto our tenors.
 *
 * Treasury has used more than one heading for the same tenor across years —
 * "1 Mo" and "1 Month", "1.5 Month" with and without the trailing unit — so
 * each tenor lists every heading seen, matched case- and space-insensitively.
 * A heading that is not recognised is ignored rather than guessed at.
 */
const COLUMN_HEADINGS: Record<TreasuryTenor, readonly string[]> = {
  '1M': ['1 Mo', '1 Month'],
  '1.5M': ['1.5 Month', '1.5 Mo', '1.5 Month '],
  '2M': ['2 Mo', '2 Month'],
  '3M': ['3 Mo', '3 Month'],
  '4M': ['4 Mo', '4 Month'],
  '6M': ['6 Mo', '6 Month'],
  '1Y': ['1 Yr', '1 Year'],
  '2Y': ['2 Yr', '2 Year'],
  '3Y': ['3 Yr', '3 Year'],
  '5Y': ['5 Yr', '5 Year'],
  '7Y': ['7 Yr', '7 Year'],
  '10Y': ['10 Yr', '10 Year'],
  '20Y': ['20 Yr', '20 Year'],
  '30Y': ['30 Yr', '30 Year'],
}

const normaliseHeading = (raw: string): string => raw.trim().toLowerCase().replace(/\s+/g, ' ')

/** Heading (normalised) → tenor, built once from the table above. */
const TENOR_BY_HEADING = new Map<string, TreasuryTenor>(
  Object.entries(COLUMN_HEADINGS).flatMap(([tenor, headings]) =>
    headings.map((heading) => [normaliseHeading(heading), tenor as TreasuryTenor] as const),
  ),
)

export interface CurveRow {
  date: string
  values: Partial<Record<TreasuryTenor, number>>
}

/**
 * The spreads the curve panel displays.
 *
 * Each is a difference between two reported par yields. They are listed here,
 * next to the source that supplies their legs, so that adding one is a data
 * change rather than a code change — and so the set displayed can never drift
 * from the set that is actually computable.
 */
export const SPREAD_DEFINITIONS: ReadonlyArray<{
  key: string
  label: string
  long: TreasuryTenor
  short: TreasuryTenor
  description: string
}> = [
  {
    key: '2s10s',
    label: '2s10s',
    long: '10Y',
    short: '2Y',
    description:
      'Ten-year par yield minus two-year. The standard measure of curve slope, and the one with the longest history as a cycle indicator.',
  },
  {
    key: '3m10y',
    label: '10Y − 3M',
    long: '10Y',
    short: '3M',
    description:
      'Ten-year minus three-month. The Federal Reserve’s own preferred recession-signal spread, because the front leg is closer to the policy rate than the two-year is.',
  },
  {
    key: '5s30s',
    label: '30Y − 5Y',
    long: '30Y',
    short: '5Y',
    description:
      'Thirty-year minus five-year. The belly-to-long-end slope, driven more by term premium and duration demand than by policy expectations.',
  },
  {
    key: '10s30s',
    label: '30Y − 10Y',
    long: '30Y',
    short: '10Y',
    description:
      'Thirty-year minus ten-year. The far end of the curve on its own, where pension and insurance liability matching dominates.',
  },
]

export class TreasuryCurveProvider implements MacroDataProvider {
  readonly identity = IDENTITY

  /** Non-curve requests are delegated; Treasury publishes only rates. */
  private readonly delegate: MacroDataProvider | undefined

  constructor(delegate?: MacroDataProvider) {
    this.delegate = delegate
  }

  async health(): Promise<HealthReport> {
    try {
      const rows = await this.rows(new Date().getUTCFullYear())
      return {
        ok: rows.length > 0,
        checkedAt: new Date().toISOString(),
        ...(rows.length === 0
          ? { message: 'Treasury returned no rows for the current year.' }
          : {}),
      }
    } catch (err) {
      return {
        ok: false,
        checkedAt: new Date().toISOString(),
        message: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async catalogue(category?: MacroCategory): Promise<MacroSeries[]> {
    if (!this.delegate) return []
    return this.delegate.catalogue(category)
  }

  async series(id: string): Promise<MacroSeries> {
    if (!this.delegate) {
      throw new ProviderError({
        code: 'unsupported',
        message: 'The Treasury adapter serves the yield curve only.',
        provider: IDENTITY.name,
        retryable: false,
      })
    }
    return this.delegate.series(id)
  }

  async yieldCurve(
    comparisons: readonly CurveComparison[] = ['1D', '1W', '1M', '1Y'],
  ): Promise<YieldCurveSet> {
    const thisYear = new Date().getUTCFullYear()
    // A one-year comparison needs the previous calendar year as well; early in
    // January the current year's file may hold only a handful of rows.
    const rows = mergeRows([await this.rows(thisYear - 1), await this.rows(thisYear)])

    const latest = rows[rows.length - 1]
    if (!latest) {
      throw new ProviderError({
        code: 'empty_curve',
        message: 'Treasury returned no par yield rows.',
        provider: IDENTITY.name,
        impact: 'The yield curve cannot be displayed.',
      })
    }

    const retrievedAt = new Date().toISOString()
    const current = buildCurve(latest, retrievedAt)
    const built = resolveComparisons(rows, latest, comparisons, retrievedAt)

    return { current, comparisons: built, spreads: computeSpreads(current, built['1D']) }
  }

  // ---------------------------------------------------------------------------

  private async rows(year: number): Promise<CurveRow[]> {
    const url = CSV_URL.replaceAll('{year}', String(year))
    const csv = await fetchText(url, {
      provider: IDENTITY.name,
      impact: 'The yield curve cannot be displayed.',
      headers: { accept: 'text/csv' },
    })
    return parseCurveCsv(csv)
  }
}

// -----------------------------------------------------------------------------
// Pure helpers — exported so the parsing and selection rules can be tested
// without a network.
// -----------------------------------------------------------------------------

/**
 * Parse one year of Treasury par-yield CSV.
 *
 * Rows are returned oldest-first. A row with no recognised tenor value is
 * dropped rather than emitted empty, and an unrecognised column is ignored.
 */
export function parseCurveCsv(text: string): CurveRow[] {
  const rows: CurveRow[] = []

  for (const raw of parseCsv(text)) {
    const date = normaliseDate(raw['Date'] ?? raw['date'] ?? '')
    if (!date) continue

    const values: Partial<Record<TreasuryTenor, number>> = {}
    for (const [heading, cell] of Object.entries(raw)) {
      const tenor = TENOR_BY_HEADING.get(normaliseHeading(heading))
      if (!tenor) continue
      if (cell === undefined || cell === '' || cell.toUpperCase() === 'N/A') continue
      const value = Number(cell)
      // A zero par yield is a real observation (it has happened); only
      // non-numeric cells are skipped.
      if (Number.isFinite(value)) values[tenor] = value
    }

    if (Object.keys(values).length > 0) rows.push({ date, values })
  }

  // Treasury serves newest-first within a file. Sort rather than assume.
  return rows.sort((a, b) => a.date.localeCompare(b.date))
}

/** Merge year files, de-duplicating by date and keeping the later parse. */
function mergeRows(groups: CurveRow[][]): CurveRow[] {
  const byDate = new Map<string, CurveRow>()
  for (const group of groups) {
    for (const row of group) byDate.set(row.date, row)
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

/** Build a `YieldCurve` for one row, emitting only the tenors it carries. */
export function buildCurve(row: CurveRow, retrievedAt: string): YieldCurve {
  return {
    date: row.date,
    points: TREASURY_TENORS.filter((tenor) => row.values[tenor] !== undefined).map((tenor) => ({
      tenor,
      years: TENOR_YEARS[tenor],
      yield: row.values[tenor] as number,
    })),
    provenance: {
      provider: IDENTITY.name,
      source: 'Daily Treasury Par Yield Curve Rates',
      sourceUrl: TEXT_VIEW_URL,
      retrievedAt,
      asOf: `${row.date}T00:00:00.000Z`,
      quality: 'eod',
    },
  }
}

const OFFSET_DAYS: Record<CurveComparison, number> = { '1D': 1, '1W': 7, '1M': 30, '1Y': 365 }

/**
 * Resolve each requested comparison to a real observation.
 *
 * "One month ago" is not a date the Treasury necessarily published on. The
 * target date is computed, then walked back to the most recent row at or before
 * it — which is the prior *trading* day for `1D`, and the last published curve
 * before a holiday for the rest. The curve that comes back carries its own real
 * date, so nothing downstream has to assume the offset was exact.
 */
export function resolveComparisons(
  rows: readonly CurveRow[],
  latest: CurveRow,
  comparisons: readonly CurveComparison[],
  retrievedAt: string,
): Partial<Record<CurveComparison, YieldCurve>> {
  const built: Partial<Record<CurveComparison, YieldCurve>> = {}
  const latestMs = Date.parse(`${latest.date}T00:00:00.000Z`)
  if (!Number.isFinite(latestMs)) return built

  for (const key of comparisons) {
    const target = new Date(latestMs - OFFSET_DAYS[key] * 86_400_000).toISOString().slice(0, 10)
    // Walk back from the newest row to the first one at or before the target.
    let match: CurveRow | undefined
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i] as CurveRow
      if (row.date <= target) {
        match = row
        break
      }
    }
    if (match) built[key] = buildCurve(match, retrievedAt)
  }
  return built
}

/**
 * Curve spreads.
 *
 * These are LES Markets calculations, not Treasury observations, and they say
 * so: `quality: 'calculated'`, a stated formula, and the provenance of both
 * legs attached so a reader can follow the chain back to the published yields.
 *
 * A spread whose legs are not both present on the current curve is omitted
 * rather than approximated from a neighbouring tenor.
 */
export function computeSpreads(current: YieldCurve, prior?: YieldCurve): RateSpread[] {
  const yieldAt = (curve: YieldCurve | undefined, tenor: TreasuryTenor): number | undefined =>
    curve?.points.find((p) => p.tenor === tenor)?.yield

  const out: RateSpread[] = []
  for (const definition of SPREAD_DEFINITIONS) {
    const long = yieldAt(current, definition.long)
    const short = yieldAt(current, definition.short)
    if (long === undefined || short === undefined) continue

    const value = round(long - short, 6)

    const priorLong = yieldAt(prior, definition.long)
    const priorShort = yieldAt(prior, definition.short)
    const change =
      priorLong !== undefined && priorShort !== undefined
        ? round(value - (priorLong - priorShort), 6)
        : 0

    out.push({
      key: definition.key,
      label: definition.label,
      value,
      change,
      description: definition.description,
      provenance: spreadProvenance(definition, current, prior),
    })
  }
  return out
}

function spreadProvenance(
  definition: (typeof SPREAD_DEFINITIONS)[number],
  current: YieldCurve,
  prior?: YieldCurve,
): Provenance {
  const formula = `${definition.long} par yield − ${definition.short} par yield`
  const derivedFrom: Provenance[] = [current.provenance]
  if (prior) derivedFrom.push(prior.provenance)

  return {
    provider: 'LES Markets',
    source: formula,
    retrievedAt: current.provenance.retrievedAt,
    asOf: current.provenance.asOf,
    quality: 'calculated',
    formula,
    derivedFrom,
    note: 'Computed by LES Markets from the published par yields. The Treasury reports yields, not spreads.',
  }
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/** Treasury serves MM/DD/YYYY; normalise to ISO. */
export function normaliseDate(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const parts = trimmed.split('/')
  if (parts.length === 3) {
    const [month, day, year] = parts
    if (!month || !day || !year) return null
    const yyyy = year.length === 2 ? `20${year}` : year
    const iso = `${yyyy}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null
  }

  // Already ISO, or something Date can read.
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10)
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : null
}
