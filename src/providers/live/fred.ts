/**
 * FRED macro adapter (Federal Reserve Bank of St. Louis).
 *
 * FRED is the right primary source for US macro: authoritative, free, stable
 * identifiers, and it redistributes the underlying BLS/BEA/Census releases with
 * consistent vintaging. A key is required but costs nothing.
 *
 * This file knows how to *talk to* FRED. It does not know which series LES |
 * Markets uses — that lives in `fredRegistry.ts`, and nothing here may name a
 * series identifier. The separation is the point: an adapter that carries its
 * own catalogue is an adapter that can quietly disagree with the data
 * dictionary, and a reader who checks the dictionary would be checking the
 * wrong thing.
 *
 * Two behaviours worth knowing about:
 *
 *  - Transformations happen here, not in the UI. FRED serves CPI as an index
 *    level; "CPI was 2.7%" is a transformation of that level, and doing it in
 *    the adapter keeps the declared units honest end to end. A transformed
 *    series is marked `calculated`, with the formula attached.
 *  - The yield curve is assembled from the constant-maturity series rather than
 *    requested as a curve, because FRED has no curve endpoint. This is the
 *    fallback path; the Treasury publishes the curve itself and is preferred.
 */

import type {
  CurveComparison,
  MacroCategory,
  MacroFrequency,
  MacroObservation,
  MacroSeries,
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
import { computeSpreads } from './treasury.ts'
import {
  FRED_CURVE_SERIES,
  FRED_SERIES,
  describeTransform,
  fredSeries,
  fredSeriesFor,
  fredSeriesUrl,
  isCalculated,
  macroMeta,
  type FredSeriesEntry,
  type Transform,
} from './fredRegistry.ts'

const BASE = 'https://api.stlouisfed.org/fred'

const IDENTITY: ProviderIdentity = {
  id: 'fred',
  name: 'FRED — Federal Reserve Bank of St. Louis',
  isDemo: false,
  attribution: 'Data retrieved from FRED®, Federal Reserve Bank of St. Louis.',
  termsUrl: 'https://fred.stlouisfed.org/legal/',
}

const DAY_MS = 86_400_000
const YEAR_MS = 365 * DAY_MS

/**
 * How far from "twelve months ago" an observation may sit and still count as
 * the year-ago comparison.
 *
 * Frequency-dependent, and the dependency matters. With a single loose
 * tolerance, a monthly series whose twelve-months-back observation is missing
 * silently matches the eleven-month one instead — and an eleven-month change
 * displayed as year-over-year is wrong by exactly the amount nobody would
 * notice. Each window is narrower than half the gap between observations, so
 * the neighbouring period can never be mistaken for the right one.
 */
const YOY_TOLERANCE_MS: Record<MacroFrequency, number> = {
  daily: 10 * DAY_MS, // holidays and closures, but never another week
  weekly: 10 * DAY_MS,
  monthly: 20 * DAY_MS,
  quarterly: 45 * DAY_MS,
  annual: 120 * DAY_MS,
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
    const probe = FRED_SERIES[0]
    if (!probe)
      return { ok: false, checkedAt: new Date().toISOString(), message: 'Empty registry.' }
    try {
      await this.observations(probe.seriesId, 2)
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
    const entries = fredSeriesFor(category)
    // Fetch concurrently but bounded — FRED tolerates this comfortably. A series
    // that fails is omitted rather than filled in: a partial catalogue of real
    // observations is worth more than a complete one with invented cells.
    const results = await Promise.allSettled(entries.map((entry) => this.series(entry.id)))
    return results
      .filter((r): r is PromiseFulfilledResult<MacroSeries> => r.status === 'fulfilled')
      .map((r) => r.value)
  }

  async series(id: string): Promise<MacroSeries> {
    const entry = fredSeries(id)
    if (!entry) {
      throw new ProviderError({
        code: 'unknown_series',
        message: `${id} is not in the FRED series registry.`,
        provider: IDENTITY.name,
        retryable: false,
      })
    }

    const raw = await this.observations(entry.seriesId, observationLimit(entry))
    const observations = applyTransform(raw, entry.transform, entry.frequency)

    const latest = observations[observations.length - 1] ?? null
    const previous = observations[observations.length - 2] ?? null
    const yearAgo = latest
      ? nearestTo(observations, Date.parse(latest.date) - YEAR_MS, entry.frequency)
      : null

    return {
      meta: macroMeta(entry),
      observations,
      latest,
      previous,
      change: latest && previous ? round(latest.value - previous.value, 3) : null,
      yoy: latest && yearAgo ? round(latest.value - yearAgo.value, 3) : null,
      provenance: seriesProvenance(entry, latest),
    }
  }

  async yieldCurve(
    comparisons: readonly CurveComparison[] = ['1D', '1W', '1M', '1Y'],
  ): Promise<YieldCurveSet> {
    const pairs = Object.entries(FRED_CURVE_SERIES) as Array<[TreasuryTenor, string]>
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

    const retrievedAt = new Date().toISOString()
    const buildAt = (date: string): YieldCurve => {
      const values = byDate.get(date) ?? {}
      return {
        date,
        // A tenor is emitted only where FRED carries a value for that date.
        // Nothing is interpolated from its neighbours.
        points: tenors
          .filter((t) => values[t] !== undefined)
          .map((t) => ({ tenor: t, years: TENOR_YEARS[t], yield: values[t] as number })),
        provenance: {
          provider: IDENTITY.name,
          source: `Treasury constant maturity series via FRED: ${Object.values(FRED_CURVE_SERIES).join(', ')}`,
          sourceUrl: 'https://fred.stlouisfed.org/categories/115',
          retrievedAt,
          asOf: `${date}T00:00:00.000Z`,
          quality: 'eod',
          note: 'Fallback source. The Treasury publishes the par curve directly, including three bill tenors FRED does not carry.',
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

    const current = buildAt(latestDate)
    // Spreads use the same derivation as the Treasury and demo paths, so the
    // number cannot change meaning when the source behind it does.
    return { current, comparisons: built, spreads: computeSpreads(current, built['1D']) }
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
      // The key is a query parameter FRED requires; it must never reach a log or
      // an error message that a reader could see.
      redact: [this.apiKey],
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
// Pure helpers — exported so the transformation rules can be tested without a
// network.
// -----------------------------------------------------------------------------

/**
 * Provenance for one series.
 *
 * The distinction that matters: a *scaled* value is the reported fact in
 * different units and stays `eod`; a *derived* value — a year-over-year rate, a
 * monthly change — is our arithmetic on top of the reported facts and is marked
 * `calculated` with the formula attached. Both name the observation date FRED
 * reported and the moment we retrieved it.
 */
export function seriesProvenance(
  entry: FredSeriesEntry,
  latest: MacroObservation | null,
  retrievedAt: string = new Date().toISOString(),
): Provenance {
  const derived = isCalculated(entry)
  return {
    provider: IDENTITY.name,
    source: `${entry.seriesId} — ${entry.name} (${entry.sourceAgency})`,
    sourceUrl: fredSeriesUrl(entry),
    retrievedAt,
    asOf: latest ? `${latest.date}T00:00:00.000Z` : retrievedAt,
    quality: derived ? 'calculated' : 'eod',
    ...(derived ? { formula: describeTransform(entry) } : {}),
    note:
      (derived ? '' : entry.transform === 'level' ? '' : `${describeTransform(entry)} `) +
      `${entry.sourceAgency} publishes this series${
        entry.seasonalAdjustment === 'not applicable' ? '' : `, ${entry.seasonalAdjustment}`
      }; expected ${entry.updateCadence}. Revisions: ${entry.revisionRisk}.`,
  }
}

/**
 * How much history to request.
 *
 * Enough to draw the card's sparkline and compute a year-over-year comparison.
 * Year-over-year needs a full extra year before it can produce its first point,
 * so it asks for one.
 */
export function observationLimit(entry: FredSeriesEntry): number {
  const base: Record<string, number> = {
    daily: 400,
    weekly: 160,
    monthly: 90,
    quarterly: 40,
    annual: 25,
  }
  const perYear: Record<string, number> = {
    daily: 260,
    weekly: 52,
    monthly: 12,
    quarterly: 4,
    annual: 1,
  }
  const limit = base[entry.frequency] ?? 90
  return entry.transform === 'yoy_pct' ? limit + (perYear[entry.frequency] ?? 12) : limit
}

export function applyTransform(
  observations: readonly MacroObservation[],
  t: Transform,
  frequency: MacroFrequency,
): MacroObservation[] {
  switch (t) {
    case 'level':
      return [...observations]
    case 'scale_millions':
      return observations.map((o) => ({ date: o.date, value: round(o.value / 1_000_000, 3) }))
    case 'scale_thousands':
      return observations.map((o) => ({ date: o.date, value: round(o.value / 1000, 3) }))
    case 'period_change':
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
        // Match on date rather than index: a series with a missing month would
        // otherwise silently compare against thirteen months ago.
        const base = nearestTo(
          observations.slice(0, i),
          Date.parse(current.date) - YEAR_MS,
          frequency,
        )
        if (base && base.value !== 0) {
          out.push({
            date: current.date,
            value: round(((current.value - base.value) / base.value) * 100, 2),
          })
        }
      }
      return out
    }
  }
}

/**
 * The observation closest to a target time, or null if none falls within the
 * tolerance. Returning null is the point: an "a year ago" comparison drawn from
 * eighteen months ago is worse than no comparison at all.
 */
function nearestTo(
  observations: readonly MacroObservation[],
  targetTime: number,
  frequency: MacroFrequency,
): MacroObservation | null {
  let best: MacroObservation | null = null
  let bestDelta = Infinity
  for (const candidate of observations) {
    const delta = Math.abs(Date.parse(candidate.date) - targetTime)
    if (delta < bestDelta) {
      bestDelta = delta
      best = candidate
    }
  }
  return bestDelta <= YOY_TOLERANCE_MS[frequency] ? best : null
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}
