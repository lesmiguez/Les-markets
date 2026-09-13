/**
 * U.S. Treasury daily par yield curve adapter.
 *
 * The Treasury publishes the par curve itself, which makes it the primary
 * source — FRED redistributes the same numbers a step removed. No key, no
 * registration, and the data is in the public domain.
 *
 * Used for the yield curve only; the rest of the macro catalogue comes from
 * FRED. A `MacroDataProvider` that serves the curve and delegates everything
 * else lets the registry compose the two.
 */

import type {
  CurveComparison,
  MacroCategory,
  MacroSeries,
  TreasuryTenor,
  YieldCurve,
  YieldCurveSet,
} from '../../domain/types.ts'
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

/** Treasury's column headings, mapped onto our tenors. */
const COLUMN_BY_TENOR: Record<TreasuryTenor, string> = {
  '1M': '1 Mo',
  '3M': '3 Mo',
  '6M': '6 Mo',
  '1Y': '1 Yr',
  '2Y': '2 Yr',
  '5Y': '5 Yr',
  '10Y': '10 Yr',
  '30Y': '30 Yr',
}

const TENOR_YEARS: Record<TreasuryTenor, number> = {
  '1M': 1 / 12,
  '3M': 0.25,
  '6M': 0.5,
  '1Y': 1,
  '2Y': 2,
  '5Y': 5,
  '10Y': 10,
  '30Y': 30,
}

interface CurveRow {
  date: string
  values: Partial<Record<TreasuryTenor, number>>
}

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
    // A one-year comparison needs the previous calendar year as well.
    const rows = [...(await this.rows(thisYear - 1)), ...(await this.rows(thisYear))].sort((a, b) =>
      a.date.localeCompare(b.date),
    )

    const latest = rows[rows.length - 1]
    if (!latest) {
      throw new ProviderError({
        code: 'empty_curve',
        message: 'Treasury returned no par yield rows.',
        provider: IDENTITY.name,
        impact: 'The yield curve cannot be displayed.',
      })
    }

    const build = (row: CurveRow): YieldCurve => ({
      date: row.date,
      points: (Object.keys(COLUMN_BY_TENOR) as TreasuryTenor[])
        .filter((t) => row.values[t] !== undefined)
        .map((t) => ({ tenor: t, years: TENOR_YEARS[t], yield: row.values[t] as number })),
      provenance: {
        provider: IDENTITY.name,
        source: 'Daily Treasury Par Yield Curve Rates',
        sourceUrl:
          'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve',
        retrievedAt: new Date().toISOString(),
        asOf: `${row.date}T00:00:00.000Z`,
        quality: 'eod',
      },
    })

    const offsetDays: Record<CurveComparison, number> = { '1D': 1, '1W': 7, '1M': 30, '1Y': 365 }
    const built: Partial<Record<CurveComparison, YieldCurve>> = {}
    for (const key of comparisons) {
      const target = new Date(Date.parse(latest.date) - offsetDays[key] * 86_400_000)
        .toISOString()
        .slice(0, 10)
      const match = [...rows].reverse().find((r) => r.date <= target)
      if (match) built[key] = build(match)
    }

    return { current: build(latest), comparisons: built }
  }

  // ---------------------------------------------------------------------------

  private async rows(year: number): Promise<CurveRow[]> {
    const url = CSV_URL.replaceAll('{year}', String(year))
    const csv = await fetchText(url, {
      provider: IDENTITY.name,
      impact: 'The yield curve cannot be displayed.',
      headers: { accept: 'text/csv' },
    })

    return parseCsv(csv)
      .map((row) => {
        const rawDate = row['Date'] ?? ''
        const date = normaliseDate(rawDate)
        if (!date) return null
        const values: Partial<Record<TreasuryTenor, number>> = {}
        for (const [tenor, column] of Object.entries(COLUMN_BY_TENOR) as Array<
          [TreasuryTenor, string]
        >) {
          const raw = row[column]
          if (raw === undefined || raw === '' || raw === 'N/A') continue
          const value = Number(raw)
          if (Number.isFinite(value)) values[tenor] = value
        }
        return Object.keys(values).length > 0 ? { date, values } : null
      })
      .filter((r): r is CurveRow => r !== null)
  }
}

/** Treasury serves MM/DD/YYYY; normalise to ISO. */
function normaliseDate(raw: string): string | null {
  const parts = raw.trim().split('/')
  if (parts.length !== 3) {
    const parsed = Date.parse(raw)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : null
  }
  const [month, day, year] = parts
  if (!month || !day || !year) return null
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
}
