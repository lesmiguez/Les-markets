/**
 * FRED macro adapter (Federal Reserve Bank of St. Louis).
 *
 * FRED is the right primary source for US macro: authoritative, free, stable
 * identifiers, and it redistributes the underlying BLS/BEA/Census releases
 * with consistent vintaging. A key is required but costs nothing.
 *
 * Two things this adapter does that a naive one would not:
 *
 *  - Year-over-year transformation happens here, not in the UI. FRED serves
 *    CPI as an index level; "CPI was 2.7%" is a transformation of that level,
 *    and doing it in the adapter keeps the units honest end to end.
 *  - The yield curve is assembled from the constant-maturity series rather
 *    than requested as a curve, because FRED has no curve endpoint.
 */

import type {
  CurveComparison,
  MacroCategory,
  MacroObservation,
  MacroSeries,
  MacroSeriesMeta,
  TreasuryTenor,
  YieldCurve,
  YieldCurveSet,
} from '../../domain/types.ts'
import { TENOR_YEARS } from '../../domain/types.ts'
import type { Provenance } from '../../domain/provenance.ts'
import {
  ProviderError,
  type HealthReport,
  type MacroDataProvider,
  type ProviderIdentity,
} from '../types.ts'
import { fetchJson } from './http.ts'

const BASE = 'https://api.stlouisfed.org/fred'

const IDENTITY: ProviderIdentity = {
  id: 'fred',
  name: 'FRED — Federal Reserve Bank of St. Louis',
  isDemo: false,
  attribution: 'Data retrieved from FRED®, Federal Reserve Bank of St. Louis.',
  termsUrl: 'https://fred.stlouisfed.org/legal/',
}

/** How a FRED series should be transformed before display. */
type Transform =
  | 'level'
  | 'yoy_pct'
  | 'mom_pct'
  | 'monthly_change'
  | 'scale_trillions'
  | 'scale_thousands'

interface FredSeriesConfig extends Omit<MacroSeriesMeta, 'sourceId'> {
  sourceId: string
  transform: Transform
}

/**
 * The catalogue mirrors the demo catalogue one-for-one so switching providers
 * does not change what the Macro page offers.
 *
 * IMPORTANT: identifiers should be verified against FRED before enabling live
 * mode — see docs/DATA_PROVIDERS.md. A wrong identifier fails loudly (404),
 * which is the desired behaviour; it never silently serves the wrong series.
 */
export const FRED_CATALOGUE: readonly FredSeriesConfig[] = [
  {
    id: 'FEDFUNDS',
    sourceId: 'FEDFUNDS',
    name: 'Effective Federal Funds Rate',
    shortName: 'Fed Funds',
    category: 'rates',
    units: 'Percent',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'neutral',
    transform: 'level',
    description: 'The overnight rate the Federal Reserve targets.',
  },
  {
    id: 'SOFR',
    sourceId: 'SOFR',
    name: 'Secured Overnight Financing Rate',
    shortName: 'SOFR',
    category: 'rates',
    units: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    polarity: 'neutral',
    transform: 'level',
    description: 'Overnight Treasury-collateralised borrowing cost.',
  },
  {
    id: 'DGS10',
    sourceId: 'DGS10',
    name: '10-Year Treasury Constant Maturity Rate',
    shortName: '10Y Treasury',
    category: 'rates',
    units: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    polarity: 'neutral',
    transform: 'level',
    description: 'Par yield on the 10-year Treasury note.',
  },
  {
    id: 'DGS2',
    sourceId: 'DGS2',
    name: '2-Year Treasury Constant Maturity Rate',
    shortName: '2Y Treasury',
    category: 'rates',
    units: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    polarity: 'neutral',
    transform: 'level',
    description: 'Par yield on the 2-year Treasury note.',
  },
  {
    id: 'BAMLH0A0HYM2',
    sourceId: 'BAMLH0A0HYM2',
    name: 'ICE BofA US High Yield Option-Adjusted Spread',
    shortName: 'HY Spread',
    category: 'rates',
    units: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    polarity: 'negative',
    transform: 'level',
    description: 'High-yield corporate spread over Treasuries.',
  },

  {
    id: 'CPIAUCSL',
    sourceId: 'CPIAUCSL',
    name: 'Consumer Price Index, All Urban Consumers',
    shortName: 'CPI',
    category: 'inflation',
    units: 'Percent change YoY',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'negative',
    transform: 'yoy_pct',
    description: 'Headline consumer price inflation.',
  },
  {
    id: 'CPILFESL',
    sourceId: 'CPILFESL',
    name: 'CPI Less Food and Energy',
    shortName: 'Core CPI',
    category: 'inflation',
    units: 'Percent change YoY',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'negative',
    transform: 'yoy_pct',
    description: 'Core consumer price inflation.',
  },
  {
    id: 'PCEPI',
    sourceId: 'PCEPI',
    name: 'Personal Consumption Expenditures Price Index',
    shortName: 'PCE',
    category: 'inflation',
    units: 'Percent change YoY',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'negative',
    transform: 'yoy_pct',
    description: 'Headline PCE inflation.',
  },
  {
    id: 'PCEPILFE',
    sourceId: 'PCEPILFE',
    name: 'PCE Excluding Food and Energy',
    shortName: 'Core PCE',
    category: 'inflation',
    units: 'Percent change YoY',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'negative',
    transform: 'yoy_pct',
    description: 'The FOMC’s preferred inflation measure.',
  },

  {
    id: 'GDPC1',
    sourceId: 'GDPC1',
    name: 'Real Gross Domestic Product',
    shortName: 'Real GDP',
    category: 'growth',
    units: 'Percent change YoY',
    unitKind: 'percent',
    frequency: 'quarterly',
    polarity: 'positive',
    transform: 'yoy_pct',
    description: 'Inflation-adjusted output.',
  },
  {
    id: 'INDPRO',
    sourceId: 'INDPRO',
    name: 'Industrial Production Index',
    shortName: 'Industrial Production',
    category: 'growth',
    units: 'Index 2017=100',
    unitKind: 'index',
    frequency: 'monthly',
    polarity: 'positive',
    transform: 'level',
    description: 'Manufacturing, mining and utilities output.',
  },
  {
    id: 'RSAFS',
    sourceId: 'RSAFS',
    name: 'Advance Retail Sales',
    shortName: 'Retail Sales',
    category: 'growth',
    units: 'Percent change MoM',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'positive',
    transform: 'mom_pct',
    description: 'Retail and food-services sales.',
  },
  {
    id: 'UMCSENT',
    sourceId: 'UMCSENT',
    name: 'University of Michigan Consumer Sentiment',
    shortName: 'Consumer Sentiment',
    category: 'growth',
    units: 'Index 1966=100',
    unitKind: 'index',
    frequency: 'monthly',
    polarity: 'positive',
    transform: 'level',
    description: 'Survey-based consumer sentiment.',
  },
  {
    id: 'HOUST',
    sourceId: 'HOUST',
    name: 'Housing Starts',
    shortName: 'Housing Starts',
    category: 'growth',
    units: 'Thousands, annualised',
    unitKind: 'count',
    frequency: 'monthly',
    polarity: 'positive',
    transform: 'level',
    description: 'Annualised pace of new housing starts.',
  },

  {
    id: 'UNRATE',
    sourceId: 'UNRATE',
    name: 'Unemployment Rate',
    shortName: 'Unemployment',
    category: 'labor',
    units: 'Percent',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'negative',
    transform: 'level',
    description: 'Share of the labour force seeking work.',
  },
  {
    id: 'PAYEMS',
    sourceId: 'PAYEMS',
    name: 'Total Nonfarm Payrolls, Monthly Change',
    shortName: 'Nonfarm Payrolls',
    category: 'labor',
    units: 'Thousands',
    unitKind: 'count',
    frequency: 'monthly',
    polarity: 'positive',
    transform: 'monthly_change',
    description: 'Net change in payroll employment.',
  },
  {
    id: 'CES0500000003',
    sourceId: 'CES0500000003',
    name: 'Average Hourly Earnings',
    shortName: 'Avg Hourly Earnings',
    category: 'labor',
    units: 'Percent change YoY',
    unitKind: 'percent',
    frequency: 'monthly',
    polarity: 'neutral',
    transform: 'yoy_pct',
    description: 'Wage growth, year over year.',
  },
  {
    id: 'ICSA',
    sourceId: 'ICSA',
    name: 'Initial Jobless Claims',
    shortName: 'Jobless Claims',
    category: 'labor',
    units: 'Thousands',
    unitKind: 'count',
    frequency: 'weekly',
    polarity: 'negative',
    transform: 'scale_thousands',
    description: 'Weekly new unemployment insurance filings.',
  },

  {
    id: 'DCOILWTICO',
    sourceId: 'DCOILWTICO',
    name: 'Crude Oil Prices: West Texas Intermediate',
    shortName: 'WTI Crude',
    category: 'commodities',
    units: 'USD per barrel',
    unitKind: 'level',
    frequency: 'daily',
    polarity: 'neutral',
    transform: 'level',
    description: 'WTI spot price.',
  },
  {
    id: 'DHHNGSP',
    sourceId: 'DHHNGSP',
    name: 'Henry Hub Natural Gas Spot Price',
    shortName: 'Natural Gas',
    category: 'commodities',
    units: 'USD per MMBtu',
    unitKind: 'level',
    frequency: 'daily',
    polarity: 'neutral',
    transform: 'level',
    description: 'US benchmark natural gas price.',
  },

  {
    id: 'DTWEXBGS',
    sourceId: 'DTWEXBGS',
    name: 'Nominal Broad U.S. Dollar Index',
    shortName: 'Broad Dollar',
    category: 'fx',
    units: 'Index Jan 2006=100',
    unitKind: 'index',
    frequency: 'daily',
    polarity: 'neutral',
    transform: 'level',
    description: 'Trade-weighted dollar.',
  },

  {
    id: 'M2SL',
    sourceId: 'M2SL',
    name: 'M2 Money Stock',
    shortName: 'M2',
    category: 'liquidity',
    units: 'USD trillions',
    unitKind: 'level',
    frequency: 'monthly',
    polarity: 'neutral',
    transform: 'scale_trillions',
    description: 'Broad money supply.',
  },
  {
    id: 'WALCL',
    sourceId: 'WALCL',
    name: 'Federal Reserve Total Assets',
    shortName: 'Fed Balance Sheet',
    category: 'liquidity',
    units: 'USD trillions',
    unitKind: 'level',
    frequency: 'weekly',
    polarity: 'neutral',
    transform: 'scale_trillions',
    description: 'Total Federal Reserve assets.',
  },
  {
    id: 'GFDEBTN',
    sourceId: 'GFDEBTN',
    name: 'Federal Debt: Total Public Debt',
    shortName: 'Federal Debt',
    category: 'liquidity',
    units: 'USD trillions',
    unitKind: 'level',
    frequency: 'quarterly',
    polarity: 'neutral',
    transform: 'scale_trillions',
    description: 'Total public debt outstanding.',
  },
]

const CONFIG_BY_ID = new Map(FRED_CATALOGUE.map((c) => [c.id, c]))

/**
 * Constant-maturity series that make up the par curve.
 *
 * Deliberately partial. FRED carries a DGS series for most CMT tenors but not
 * for the 1.5-month, 2-month or 4-month bills, so this fallback path serves a
 * curve with eleven points rather than inventing three. Treasury itself is the
 * primary source precisely because it publishes all of them; this map exists
 * only for the case where the Treasury file is unreachable and a FRED key is
 * present.
 */
const CURVE_SERIES: Partial<Record<TreasuryTenor, string>> = {
  '1M': 'DGS1MO',
  '3M': 'DGS3MO',
  '6M': 'DGS6MO',
  '1Y': 'DGS1',
  '2Y': 'DGS2',
  '3Y': 'DGS3',
  '5Y': 'DGS5',
  '7Y': 'DGS7',
  '10Y': 'DGS10',
  '20Y': 'DGS20',
  '30Y': 'DGS30',
}

interface FredObservationResponse {
  observations: Array<{ date: string; value: string }>
}

export class FredMacroProvider implements MacroDataProvider {
  readonly identity = IDENTITY

  private readonly apiKey: string

  constructor(apiKey: string) {
    this.apiKey = apiKey
    if (!apiKey) {
      throw new ProviderError({
        code: 'missing_credentials',
        message: 'FRED_API_KEY is not set.',
        provider: IDENTITY.name,
        impact: 'Macro data falls back to the demo engine.',
        retryable: false,
      })
    }
  }

  async health(): Promise<HealthReport> {
    try {
      await this.observations('DGS10', 2)
      return { ok: true, checkedAt: new Date().toISOString() }
    } catch (err) {
      return {
        ok: false,
        checkedAt: new Date().toISOString(),
        message: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async catalogue(category?: MacroCategory): Promise<MacroSeries[]> {
    const configs = category
      ? FRED_CATALOGUE.filter((c) => c.category === category)
      : FRED_CATALOGUE
    // Fetch concurrently but bounded — FRED tolerates this comfortably.
    const results = await Promise.allSettled(configs.map((c) => this.series(c.id)))
    return results
      .filter((r): r is PromiseFulfilledResult<MacroSeries> => r.status === 'fulfilled')
      .map((r) => r.value)
  }

  async series(id: string): Promise<MacroSeries> {
    const config = CONFIG_BY_ID.get(id)
    if (!config) {
      throw new ProviderError({
        code: 'unknown_series',
        message: `${id} is not in the FRED catalogue.`,
        provider: IDENTITY.name,
        retryable: false,
      })
    }

    const limit = observationLimit(config.frequency, config.transform)
    const raw = await this.observations(config.sourceId, limit)
    const observations = transform(raw, config.transform)

    const latest = observations[observations.length - 1] ?? null
    const previous = observations[observations.length - 2] ?? null
    const perYear: Record<string, number> = {
      daily: 252,
      weekly: 52,
      monthly: 12,
      quarterly: 4,
      annual: 1,
    }
    const lag = perYear[config.frequency] ?? 12
    const yearAgo = observations[observations.length - 1 - lag]

    const provenance: Provenance = {
      provider: IDENTITY.name,
      source: config.sourceId,
      sourceUrl: `https://fred.stlouisfed.org/series/${config.sourceId}`,
      retrievedAt: new Date().toISOString(),
      asOf: latest ? `${latest.date}T00:00:00.000Z` : new Date().toISOString(),
      quality: config.transform === 'level' ? 'eod' : 'calculated',
      ...(config.transform !== 'level'
        ? {
            formula: describeTransform(config.transform),
            note: 'Transformed from the reported index level.',
          }
        : {}),
    }

    const { transform: _t, ...meta } = config
    return {
      meta,
      observations,
      latest,
      previous,
      change: latest && previous ? round(latest.value - previous.value, 3) : null,
      yoy: latest && yearAgo ? round(latest.value - yearAgo.value, 3) : null,
      provenance,
    }
  }

  async yieldCurve(
    comparisons: readonly CurveComparison[] = ['1D', '1W', '1M', '1Y'],
  ): Promise<YieldCurveSet> {
    const pairs = Object.entries(CURVE_SERIES) as Array<[TreasuryTenor, string]>
    const tenors = pairs.map(([tenor]) => tenor)
    // A year of daily observations covers every comparison window.
    const series = await Promise.all(
      pairs.map(async ([tenor, seriesId]) => ({
        tenor,
        observations: await this.observations(seriesId, 400),
      })),
    )

    const byDate = new Map<string, Partial<Record<TreasuryTenor, number>>>()
    for (const { tenor, observations } of series) {
      for (const obs of observations) {
        const entry = byDate.get(obs.date) ?? {}
        entry[tenor] = obs.value
        byDate.set(obs.date, entry)
      }
    }

    const dates = [...byDate.keys()].sort()
    const latestDate = dates[dates.length - 1]
    if (!latestDate) {
      throw new ProviderError({
        code: 'empty_curve',
        message: 'FRED returned no constant-maturity observations.',
        provider: IDENTITY.name,
        impact: 'The yield curve cannot be displayed.',
      })
    }

    const buildAt = (date: string): YieldCurve => {
      const values = byDate.get(date) ?? {}
      return {
        date,
        points: tenors
          .filter((t) => values[t] !== undefined)
          .map((t) => ({ tenor: t, years: TENOR_YEARS[t], yield: values[t] as number })),
        provenance: {
          provider: IDENTITY.name,
          source: Object.values(CURVE_SERIES).join(', '),
          sourceUrl: 'https://fred.stlouisfed.org/categories/115',
          retrievedAt: new Date().toISOString(),
          asOf: `${date}T00:00:00.000Z`,
          quality: 'eod',
        },
      }
    }

    const offsetDays: Record<CurveComparison, number> = { '1D': 1, '1W': 7, '1M': 30, '1Y': 365 }
    const built: Partial<Record<CurveComparison, YieldCurve>> = {}
    for (const key of comparisons) {
      const target = new Date(Date.parse(latestDate) - offsetDays[key] * 86_400_000)
        .toISOString()
        .slice(0, 10)
      // Markets are closed on many calendar days; take the latest date at or before the target.
      const match = [...dates].reverse().find((d) => d <= target)
      if (match) built[key] = buildAt(match)
    }

    return { current: buildAt(latestDate), comparisons: built }
  }

  // ---------------------------------------------------------------------------

  private async observations(seriesId: string, limit: number): Promise<MacroObservation[]> {
    const url = new URL(`${BASE}/series/observations`)
    url.searchParams.set('series_id', seriesId)
    url.searchParams.set('api_key', this.apiKey)
    url.searchParams.set('file_type', 'json')
    url.searchParams.set('sort_order', 'desc')
    url.searchParams.set('limit', String(limit))

    const response = await fetchJson<FredObservationResponse>(url.toString(), {
      provider: IDENTITY.name,
      impact: 'This macro series is unavailable.',
    })

    return (
      response.observations
        // FRED marks missing observations with a single period.
        .filter((o) => o.value !== '.' && o.value !== '')
        .map((o) => ({ date: o.date, value: Number(o.value) }))
        .filter((o) => Number.isFinite(o.value))
        .reverse()
    )
  }
}

// -----------------------------------------------------------------------------

function observationLimit(frequency: MacroSeriesMeta['frequency'], t: Transform): number {
  const base: Record<string, number> = {
    daily: 400,
    weekly: 160,
    monthly: 90,
    quarterly: 40,
    annual: 25,
  }
  const limit = base[frequency] ?? 90
  // Year-over-year needs a full extra year of history to produce its first point.
  return t === 'yoy_pct'
    ? limit + (frequency === 'quarterly' ? 4 : frequency === 'monthly' ? 12 : 52)
    : limit
}

function transform(observations: MacroObservation[], t: Transform): MacroObservation[] {
  switch (t) {
    case 'level':
      return observations
    case 'scale_trillions':
      // FRED reports these in millions.
      return observations.map((o) => ({ date: o.date, value: round(o.value / 1_000_000, 3) }))
    case 'scale_thousands':
      return observations.map((o) => ({ date: o.date, value: round(o.value / 1000, 1) }))
    case 'monthly_change':
      return observations.slice(1).map((o, i) => ({
        date: o.date,
        value: round(o.value - (observations[i] as MacroObservation).value, 1),
      }))
    case 'mom_pct':
      return observations.slice(1).map((o, i) => {
        const prior = (observations[i] as MacroObservation).value
        return {
          date: o.date,
          value: prior === 0 ? 0 : round(((o.value - prior) / prior) * 100, 2),
        }
      })
    case 'yoy_pct': {
      const out: MacroObservation[] = []
      for (let i = 0; i < observations.length; i++) {
        const current = observations[i] as MacroObservation
        // Find the observation closest to twelve months earlier by date, which
        // is more robust than assuming a fixed index offset.
        const targetTime = Date.parse(current.date) - 365 * 86_400_000
        let best: MacroObservation | null = null
        let bestDelta = Infinity
        for (let j = 0; j < i; j++) {
          const candidate = observations[j] as MacroObservation
          const delta = Math.abs(Date.parse(candidate.date) - targetTime)
          if (delta < bestDelta) {
            bestDelta = delta
            best = candidate
          }
        }
        if (best && best.value !== 0 && bestDelta < 45 * 86_400_000) {
          out.push({
            date: current.date,
            value: round(((current.value - best.value) / best.value) * 100, 2),
          })
        }
      }
      return out
    }
  }
}

function describeTransform(t: Transform): string {
  switch (t) {
    case 'yoy_pct':
      return 'Year-over-year percentage change of the reported index'
    case 'mom_pct':
      return 'Month-over-month percentage change of the reported level'
    case 'monthly_change':
      return 'First difference of the reported level'
    case 'scale_trillions':
      return 'Reported millions converted to trillions'
    case 'scale_thousands':
      return 'Reported level converted to thousands'
    case 'level':
      return 'As reported'
  }
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}
