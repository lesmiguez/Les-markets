/**
 * Demo macro provider.
 *
 * Series are synthetic but structurally honest: monthly series step monthly,
 * quarterly series step quarterly, the yield curve is internally consistent
 * with the 10-year on the market strip, and spreads are computed from the
 * curve rather than invented independently.
 */

import type {
  CurveComparison,
  MacroCategory,
  MacroSeries,
  MacroSeriesMeta,
  MacroObservation,
  YieldCurve,
  YieldCurvePoint,
  YieldCurveSet,
  TreasuryTenor,
} from '../../domain/types.ts'
import { demoProvenance } from '../../domain/provenance.ts'
import type { HealthReport, MacroDataProvider, ProviderIdentity } from '../types.ts'
import { rng, round } from './random.ts'
import { getWorld } from './world.ts'

const IDENTITY: ProviderIdentity = {
  id: 'demo',
  name: 'LES Demo Engine',
  isDemo: true,
  attribution: 'Synthetic macro data. Not official statistics.',
}

interface SeriesSeed extends MacroSeriesMeta {
  /** Most recent value. */
  base: number
  /** Typical absolute move between observations. */
  step: number
  /** Long-run level the series reverts towards. */
  anchor: number
  /** Number of historical observations to generate. */
  history: number
  decimals: number
}

/**
 * The catalogue.
 *
 * `sourceId` is the FRED series identifier the live adapter would request.
 * They are recorded here so the demo and live catalogues line up one-to-one;
 * see docs/DATA_PROVIDERS.md on verifying identifiers before enabling live
 * mode, and on the series (notably the ISM surveys) that are not
 * redistributable through FRED and need their own source.
 */
const CATALOGUE: readonly SeriesSeed[] = [
  // --- Rates -----------------------------------------------------------------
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
    description:
      'The overnight rate at which depository institutions lend reserve balances to each other. The policy rate the Federal Reserve targets.',
    base: 4.33,
    step: 0.02,
    anchor: 3.4,
    history: 72,
    decimals: 2,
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
    description:
      'Cost of borrowing cash overnight collateralised by Treasury securities. The reference rate that replaced USD LIBOR.',
    base: 4.31,
    step: 0.015,
    anchor: 3.4,
    history: 280,
    decimals: 2,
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
    description:
      'Par yield on the 10-year Treasury note. The discount rate against which most long-duration assets are valued.',
    base: 4.18,
    step: 0.045,
    anchor: 4.0,
    history: 260,
    decimals: 2,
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
    description:
      'Par yield on the 2-year note. Tracks expectations for the policy rate over the coming two years more closely than any other point on the curve.',
    base: 3.92,
    step: 0.04,
    anchor: 3.8,
    history: 260,
    decimals: 2,
  },
  {
    id: 'BAMLH0A0HYM2',
    sourceId: 'BAMLH0A0HYM2',
    name: 'ICE BofA US High Yield Index Option-Adjusted Spread',
    shortName: 'HY Spread',
    category: 'rates',
    units: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    polarity: 'negative',
    description:
      'Spread of US high-yield corporate bonds over Treasuries. Widens before equity markets acknowledge stress; one of the more reliable risk gauges.',
    base: 3.12,
    step: 0.06,
    anchor: 3.8,
    history: 260,
    decimals: 2,
  },

  // --- Inflation --------------------------------------------------------------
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
    description:
      'Headline consumer price inflation, year over year. Includes food and energy, which is why it is noisier than core.',
    base: 2.7,
    step: 0.14,
    anchor: 2.4,
    history: 60,
    decimals: 1,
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
    description:
      'Core consumer inflation. Strips the two most volatile components to show the underlying trend the Fed reacts to.',
    base: 3.1,
    step: 0.1,
    anchor: 2.5,
    history: 60,
    decimals: 1,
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
    description:
      'The Federal Reserve’s preferred inflation measure. Reweights spending as consumers substitute, so it typically runs below CPI.',
    base: 2.4,
    step: 0.12,
    anchor: 2.0,
    history: 60,
    decimals: 1,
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
    description:
      'Core PCE — the series the FOMC forecasts and, in practice, the one that determines policy.',
    base: 2.6,
    step: 0.09,
    anchor: 2.0,
    history: 60,
    decimals: 1,
  },

  // --- Growth -----------------------------------------------------------------
  {
    id: 'GDPC1',
    sourceId: 'GDPC1',
    name: 'Real Gross Domestic Product',
    shortName: 'Real GDP',
    category: 'growth',
    units: 'Percent change, annualised',
    unitKind: 'percent',
    frequency: 'quarterly',
    polarity: 'positive',
    description: 'Inflation-adjusted output growth, annualised quarter over quarter.',
    base: 2.6,
    step: 0.7,
    anchor: 2.0,
    history: 24,
    decimals: 1,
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
    description:
      'Output of manufacturing, mining and utilities. The cleanest monthly read on the goods economy.',
    base: 103.4,
    step: 0.5,
    anchor: 103,
    history: 60,
    decimals: 1,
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
    description:
      'Month-over-month change in retail and food-services sales. Nominal, so it flatters when prices rise.',
    base: 0.4,
    step: 0.35,
    anchor: 0.3,
    history: 60,
    decimals: 1,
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
    description:
      'Survey-based consumer sentiment. Weakly predictive of spending, strongly reflective of gasoline prices.',
    base: 71.2,
    step: 2.4,
    anchor: 74,
    history: 60,
    decimals: 1,
  },
  {
    id: 'HOUST',
    sourceId: 'HOUST',
    name: 'New Privately-Owned Housing Units Started',
    shortName: 'Housing Starts',
    category: 'growth',
    units: 'Thousands, annualised',
    unitKind: 'count',
    frequency: 'monthly',
    polarity: 'positive',
    description:
      'Annualised pace of housing starts. Among the most rate-sensitive series in the economy.',
    base: 1348,
    step: 55,
    anchor: 1400,
    history: 60,
    decimals: 0,
  },
  {
    id: 'ISMMFG',
    name: 'ISM Manufacturing PMI',
    shortName: 'ISM Manufacturing',
    category: 'growth',
    units: 'Index',
    unitKind: 'index',
    frequency: 'monthly',
    polarity: 'positive',
    description:
      'Diffusion index of manufacturing activity. Above 50 indicates expansion. Not redistributable via FRED — requires a licensed source.',
    base: 48.6,
    step: 1.1,
    anchor: 50,
    history: 60,
    decimals: 1,
  },
  {
    id: 'ISMSVC',
    name: 'ISM Services PMI',
    shortName: 'ISM Services',
    category: 'growth',
    units: 'Index',
    unitKind: 'index',
    frequency: 'monthly',
    polarity: 'positive',
    description:
      'Diffusion index of services activity. Above 50 indicates expansion. Not redistributable via FRED — requires a licensed source.',
    base: 53.4,
    step: 1.2,
    anchor: 53,
    history: 60,
    decimals: 1,
  },

  // --- Labor ------------------------------------------------------------------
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
    description:
      'Share of the labour force actively seeking work. Lags the cycle, and rises fast once it starts.',
    base: 4.2,
    step: 0.1,
    anchor: 4.3,
    history: 60,
    decimals: 1,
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
    description:
      'Net change in payroll employment. The single most market-moving monthly release, and heavily revised.',
    base: 142,
    step: 58,
    anchor: 150,
    history: 60,
    decimals: 0,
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
    description:
      'Wage growth year over year. Read against productivity: wage growth alone does not determine unit labour costs.',
    base: 3.9,
    step: 0.12,
    anchor: 3.5,
    history: 60,
    decimals: 1,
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
    description:
      'Weekly new filings for unemployment insurance. The highest-frequency labour signal available.',
    base: 221,
    step: 12,
    anchor: 225,
    history: 104,
    decimals: 0,
  },

  // --- Commodities ------------------------------------------------------------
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
    description:
      'WTI spot price. Feeds headline inflation within weeks and industrial margins within a quarter.',
    base: 71.4,
    step: 1.6,
    anchor: 74,
    history: 260,
    decimals: 2,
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
    description:
      'US benchmark natural gas price. Dominated by weather and storage in the short run.',
    base: 2.84,
    step: 0.14,
    anchor: 3.1,
    history: 260,
    decimals: 2,
  },
  {
    id: 'GOLD',
    name: 'Gold Price',
    shortName: 'Gold',
    category: 'commodities',
    units: 'USD per troy ounce',
    unitKind: 'level',
    frequency: 'daily',
    polarity: 'neutral',
    description:
      'Gold spot. Trades against real yields and the dollar more than against headline inflation.',
    base: 2648,
    step: 22,
    anchor: 2600,
    history: 260,
    decimals: 2,
  },
  {
    id: 'COPPER',
    name: 'Copper Price',
    shortName: 'Copper',
    category: 'commodities',
    units: 'USD per pound',
    unitKind: 'level',
    frequency: 'daily',
    polarity: 'positive',
    description: 'Copper spot. Widely used as a real-time proxy for global industrial demand.',
    base: 4.21,
    step: 0.07,
    anchor: 4.1,
    history: 260,
    decimals: 2,
  },
  {
    id: 'STEELHR',
    name: 'US Hot-Rolled Coil Steel',
    shortName: 'HRC Steel',
    category: 'commodities',
    units: 'USD per short ton',
    unitKind: 'level',
    frequency: 'weekly',
    polarity: 'neutral',
    description:
      'Domestic hot-rolled coil price. A direct input cost for machinery, construction and autos.',
    base: 712,
    step: 22,
    anchor: 760,
    history: 104,
    decimals: 0,
  },

  // --- FX ---------------------------------------------------------------------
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
    description:
      'Trade-weighted dollar against a broad basket. A stronger dollar tightens global financial conditions.',
    base: 121.4,
    step: 0.42,
    anchor: 120,
    history: 260,
    decimals: 2,
  },
  {
    id: 'DXY',
    name: 'U.S. Dollar Index (DXY)',
    shortName: 'DXY',
    category: 'fx',
    units: 'Index',
    unitKind: 'index',
    frequency: 'daily',
    polarity: 'neutral',
    description:
      'Dollar against six major currencies, euro-dominated. The quoted dollar benchmark in markets.',
    base: 103.6,
    step: 0.36,
    anchor: 103,
    history: 260,
    decimals: 2,
  },

  // --- Liquidity --------------------------------------------------------------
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
    description:
      'Broad money supply. Its 2020–22 expansion and subsequent contraction was the largest on record.',
    base: 21.42,
    step: 0.06,
    anchor: 21.6,
    history: 60,
    decimals: 2,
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
    description:
      'Total assets held by the Federal Reserve. Contracting balance sheet withdraws reserves from the system.',
    base: 6.84,
    step: 0.03,
    anchor: 6.6,
    history: 104,
    decimals: 2,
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
    description:
      'Total public debt outstanding. Its growth rate, not its level, is what moves term premium.',
    base: 36.2,
    step: 0.42,
    anchor: 38,
    history: 24,
    decimals: 2,
  },
  {
    id: 'MTSDS133FMS',
    sourceId: 'MTSDS133FMS',
    name: 'Federal Surplus or Deficit',
    shortName: 'Federal Deficit',
    category: 'liquidity',
    units: 'USD billions, monthly',
    unitKind: 'level',
    frequency: 'monthly',
    polarity: 'negative',
    description:
      'Monthly federal budget balance. Persistent deficits at full employment are historically unusual.',
    base: -128,
    step: 62,
    anchor: -140,
    history: 48,
    decimals: 0,
  },
]

const CATALOGUE_BY_ID = new Map(CATALOGUE.map((s) => [s.id, s]))

// -----------------------------------------------------------------------------
// Yield curve
// -----------------------------------------------------------------------------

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

/**
 * Base curve shape: a front end still above the belly, with the long end
 * steepening — a curve normalising out of inversion. Chosen because it makes
 * the spread panel show something worth reading rather than a flat line.
 */
const BASE_CURVE: Record<TreasuryTenor, number> = {
  '1M': 4.55,
  '3M': 4.48,
  '6M': 4.35,
  '1Y': 4.16,
  '2Y': 3.92,
  '5Y': 3.88,
  '10Y': 4.18,
  '30Y': 4.42,
}

function buildCurve(date: Date, shiftBps: number, twistBps: number): YieldCurve {
  const r = rng(`curve:${date.toISOString().slice(0, 10)}`)
  const points: YieldCurvePoint[] = (Object.keys(BASE_CURVE) as TreasuryTenor[]).map((tenor) => {
    const years = TENOR_YEARS[tenor]
    // A twist pivots the curve around the 2-year point.
    const twist = (Math.log(years) - Math.log(2)) * (twistBps / 100) * 0.28
    const value = (BASE_CURVE[tenor] ?? 4) + shiftBps / 100 + twist + r.gauss(0, 0.012)
    return { tenor, years, yield: round(Math.max(0.05, value), 3) }
  })
  return {
    date: date.toISOString().slice(0, 10),
    points,
    provenance: demoProvenance(
      `treasury-curve:${date.toISOString().slice(0, 10)}`,
      date.toISOString(),
    ),
  }
}

export class DemoMacroProvider implements MacroDataProvider {
  readonly identity = IDENTITY

  async health(): Promise<HealthReport> {
    return { ok: true, checkedAt: new Date().toISOString() }
  }

  async catalogue(category?: MacroCategory): Promise<MacroSeries[]> {
    const seeds = category ? CATALOGUE.filter((s) => s.category === category) : CATALOGUE
    return seeds.map((seed) => this.build(seed))
  }

  async series(id: string): Promise<MacroSeries> {
    const seed = CATALOGUE_BY_ID.get(id)
    if (!seed) {
      throw new Error(`Unknown macro series: ${id}`)
    }
    return this.build(seed)
  }

  async yieldCurve(
    comparisons: readonly CurveComparison[] = ['1D', '1W', '1M', '1Y'],
  ): Promise<YieldCurveSet> {
    const world = getWorld()
    // Tie the curve to the 10-year on the market strip so the two never disagree.
    const tenYear = world.moves.get('US10Y')
    const todayShift = tenYear ? (tenYear.close - (BASE_CURVE['10Y'] ?? 4.18)) * 100 : 0

    const today = new Date()
    const current = buildCurve(today, todayShift, 0)

    const offsets: Record<CurveComparison, { days: number; shift: number; twist: number }> = {
      '1D': {
        days: 1,
        shift: todayShift - (tenYear ? (tenYear.close - tenYear.previousClose) * 100 : 0),
        twist: -1.5,
      },
      '1W': { days: 7, shift: todayShift - 9, twist: -6 },
      '1M': { days: 30, shift: todayShift - 17, twist: -14 },
      '1Y': { days: 365, shift: todayShift + 26, twist: -68 },
    }

    const built: Partial<Record<CurveComparison, YieldCurve>> = {}
    for (const key of comparisons) {
      const offset = offsets[key]
      const date = new Date(today.getTime() - offset.days * 86_400_000)
      built[key] = buildCurve(date, offset.shift, offset.twist)
    }

    return { current, comparisons: built }
  }

  // ---------------------------------------------------------------------------

  private build(seed: SeriesSeed): MacroSeries {
    const observations = generateObservations({ ...seed, base: currentLevelFor(seed) })
    const latest = observations[observations.length - 1] ?? null
    const previous = observations[observations.length - 2] ?? null

    const perYear: Record<string, number> = {
      daily: 252,
      weekly: 52,
      monthly: 12,
      quarterly: 4,
      annual: 1,
    }
    const lag = perYear[seed.frequency] ?? 12
    const yearAgo = observations[observations.length - 1 - lag]

    const {
      base: _base,
      step: _step,
      anchor: _anchor,
      history: _history,
      decimals: _decimals,
      ...meta
    } = seed

    return {
      meta,
      observations,
      latest,
      previous,
      change: latest && previous ? round(latest.value - previous.value, seed.decimals + 1) : null,
      yoy: latest && yearAgo ? round(latest.value - yearAgo.value, seed.decimals + 1) : null,
      provenance: demoProvenance(
        seed.id,
        latest ? `${latest.date}T00:00:00.000Z` : new Date().toISOString(),
      ),
    }
  }
}

/**
 * Rate series must agree with the yield curve on the same screen.
 *
 * The curve is anchored to the ten-year on the market strip, so the macro
 * catalogue reads its current level from the curve rather than from its own
 * seed. Without this, the Rates page shows the ten-year at two different
 * values in two panels a hundred pixels apart — the exact self-contradiction
 * that makes synthetic data look broken.
 */
function currentLevelFor(seed: SeriesSeed): number {
  const world = getWorld()
  const tenYear = world.moves.get('US10Y')?.close
  if (tenYear === undefined) return seed.base

  const shift = tenYear - (BASE_CURVE['10Y'] ?? 4.18)
  switch (seed.id) {
    case 'DGS10':
      return round(tenYear, seed.decimals)
    case 'DGS2':
      return round((BASE_CURVE['2Y'] ?? 3.92) + shift, seed.decimals)
    // Policy and overnight rates track the front of the curve, damped —
    // the ten-year moves far more than the funds rate does.
    case 'FEDFUNDS':
    case 'SOFR':
      return round(seed.base + shift * 0.25, seed.decimals)
    default:
      return seed.base
  }
}

/**
 * An Ornstein–Uhlenbeck path: mean-reverting noise around the series' anchor,
 * then shifted so the final observation is exactly the declared current level.
 *
 * Generating forward and shifting (rather than walking backwards from today)
 * matters: a backwards walk with a reversion term is unstable — the reversion
 * pushes *away* from the anchor in reverse time and the series diverges
 * exponentially into the past, which produces year-over-year changes in the
 * thousands of percentage points.
 */
function generateObservations(seed: SeriesSeed): MacroObservation[] {
  const r = rng(`macro:${seed.id}`)
  const REVERSION = 0.06

  const values: number[] = []
  let level = seed.anchor
  for (let i = 0; i < seed.history; i++) {
    level += r.gauss(0, seed.step) + (seed.anchor - level) * REVERSION
    values.push(level)
  }

  // Align the end of the path with the declared current level.
  const last = values[values.length - 1] as number
  const shift = seed.base - last

  const dates = observationDates(seed.frequency, seed.history)
  const out: MacroObservation[] = []
  for (let i = 0; i < values.length; i++) {
    const shifted = (values[i] as number) + shift
    // Percentages, counts and index levels do not go negative in the series
    // this catalogue covers, with the deliberate exception of the deficit.
    const floored = seed.base >= 0 ? Math.max(0, shifted) : shifted
    out.push({ date: dates[i] as string, value: round(floored, seed.decimals) })
  }
  return out
}

function observationDates(frequency: SeriesSeed['frequency'], count: number): string[] {
  const dates: string[] = []
  const cursor = new Date()
  cursor.setUTCHours(0, 0, 0, 0)

  for (let i = 0; i < count; i++) {
    dates.unshift(cursor.toISOString().slice(0, 10))
    switch (frequency) {
      case 'daily':
        cursor.setUTCDate(cursor.getUTCDate() - 1)
        if (cursor.getUTCDay() === 0) cursor.setUTCDate(cursor.getUTCDate() - 2)
        if (cursor.getUTCDay() === 6) cursor.setUTCDate(cursor.getUTCDate() - 1)
        break
      case 'weekly':
        cursor.setUTCDate(cursor.getUTCDate() - 7)
        break
      case 'monthly':
        cursor.setUTCMonth(cursor.getUTCMonth() - 1)
        break
      case 'quarterly':
        cursor.setUTCMonth(cursor.getUTCMonth() - 3)
        break
      case 'annual':
        cursor.setUTCFullYear(cursor.getUTCFullYear() - 1)
        break
    }
  }
  return dates
}

/** Spread definitions computed from the curve rather than generated separately. */
export function curveSpreads(
  curve: YieldCurve,
  prior?: YieldCurve,
): Array<{
  key: string
  label: string
  value: number
  change: number
  description: string
}> {
  const at = (c: YieldCurve, tenor: TreasuryTenor): number =>
    c.points.find((p) => p.tenor === tenor)?.yield ?? 0

  const spread = (a: TreasuryTenor, b: TreasuryTenor): { value: number; change: number } => {
    const value = round(at(curve, a) - at(curve, b), 3)
    const priorValue = prior ? round(at(prior, a) - at(prior, b), 3) : value
    return { value, change: round(value - priorValue, 3) }
  }

  const twosTens = spread('10Y', '2Y')
  const tensThrees = spread('10Y', '3M')
  const thirtyTens = spread('30Y', '10Y')

  return [
    {
      key: '2s10s',
      label: '2s10s',
      ...twosTens,
      description:
        'The 10-year less the 2-year. Negative means the market expects policy to be eased; the re-steepening out of inversion has historically coincided with the onset of slowdowns rather than preceding them.',
    },
    {
      key: '10y3m',
      label: '10Y − 3M',
      ...tensThrees,
      description:
        'The 10-year less 3-month bills. The Federal Reserve’s own research favours this measure over 2s10s as a recession indicator.',
    },
    {
      key: '30y10y',
      label: '30Y − 10Y',
      ...thirtyTens,
      description:
        'The long end of the curve. Steepening here is usually read as term premium — compensation for duration and issuance risk — rather than as a growth signal.',
    },
  ]
}

export const demoMacroProvider = new DemoMacroProvider()
