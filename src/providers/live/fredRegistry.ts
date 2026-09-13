/**
 * FRED series registry.
 *
 * One place that knows which official series LES | Markets uses, what each one
 * is, and what we do to it before it reaches a screen. Nothing else in the
 * codebase may name a FRED identifier: a component that reaches for `CPIAUCSL`
 * directly is a component that can silently disagree with the data dictionary.
 *
 * Every entry carries enough metadata to answer, without leaving the file:
 *
 *   - what is this series, officially, and who publishes it
 *   - how often does it update, and how often is it revised
 *   - what units does FRED serve it in, and is it seasonally adjusted
 *   - what transformation do we apply, and why
 *   - where does a reader go to check it
 *
 * `docs/DATA_DICTIONARY.md` is generated from this file by `npm run docs`, and a
 * test fails if the checked-in document has drifted — so a series cannot be
 * added, retired or re-transformed without the documentation moving with it.
 *
 * Selection principle: FRED serves over 800,000 series. Almost none of them
 * belong here. A series earns a place only if it changes what a reader would
 * conclude on one of the seven macro screens — not because it exists, and not
 * because a competitor displays it.
 */

import type {
  MacroCategory,
  MacroFrequency,
  MacroSeriesMeta,
  TreasuryTenor,
} from '../../domain/types.ts'

/**
 * What we do to a FRED series before display.
 *
 * FRED serves what the source agency publishes. CPI arrives as an index level
 * around 320; nobody wants to read that, and "CPI is 2.7%" is a *transformation*
 * of it. Doing that here rather than in a component keeps the declared units
 * honest end to end, and makes the transformation auditable.
 *
 * The two scaling transforms are named for their arithmetic rather than their
 * destination, because the same division serves different pairs of units: FRED
 * publishes the Fed's balance sheet in millions and M2 in billions, and both
 * are displayed in trillions. Naming the divisor keeps `sourceUnits` and
 * `displayUnits` as the only statement of what the number means.
 */
export type Transform =
  /** Serve the published value unchanged. */
  | 'level'
  /** Percentage change against the observation twelve months earlier. */
  | 'yoy_pct'
  /** Percentage change against the prior observation. */
  | 'mom_pct'
  /** Absolute change against the prior observation, in the source's own units. */
  | 'period_change'
  /** Divide by one thousand. */
  | 'scale_thousands'
  /** Divide by one million. */
  | 'scale_millions'

/**
 * When the source agency publishes, in plain terms.
 *
 * This is the *release* schedule, not the observation frequency: the Fed's
 * balance sheet is observed on a Wednesday and published on the Thursday, and a
 * reader wondering why today's figure has not moved wants the second date.
 */
export type UpdateCadence =
  | 'daily, each business day'
  | 'weekly, Thursdays'
  | 'weekly, Wednesdays'
  | 'monthly, mid-month'
  | 'monthly, first Friday'
  | 'monthly, fourth Tuesday'
  | 'monthly, end of month'
  | 'monthly, early in the following month'
  | 'quarterly, with revisions'

export interface FredSeriesEntry {
  /** Our identifier. Stable across provider changes; what the UI routes on. */
  id: string
  /** The official FRED series identifier. The only place this ever appears. */
  seriesId: string
  /** The agency that produces the underlying statistic, not the redistributor. */
  sourceAgency: string
  name: string
  shortName: string
  category: MacroCategory
  /** Units as FRED serves them, before our transformation. */
  sourceUnits: string
  /** Units after our transformation — what the reader sees. */
  displayUnits: string
  unitKind: 'percent' | 'index' | 'level' | 'ratio' | 'count'
  frequency: MacroFrequency
  seasonalAdjustment: 'seasonally adjusted' | 'not seasonally adjusted' | 'not applicable'
  updateCadence: UpdateCadence
  transform: Transform
  /** Whether a rise in this series is generally read as good, bad or neutral. */
  polarity: 'positive' | 'negative' | 'neutral'
  description: string
  /** Why this series is in the product at all. Forces the selection to be argued. */
  rationale: string
  /** Whether revisions are routine enough that a reader should expect them. */
  revisionRisk: 'low' | 'moderate' | 'high'
}

const FRED_SERIES_URL = (seriesId: string): string =>
  `https://fred.stlouisfed.org/series/${seriesId}`

/**
 * The catalogue.
 *
 * Ordered within each category by how a reader would want to meet them: the
 * policy rate before the market rates it implies, headline before core.
 */
export const FRED_SERIES: readonly FredSeriesEntry[] = [
  // ---------------------------------------------------------------------------
  // Rates
  // ---------------------------------------------------------------------------
  {
    id: 'FEDFUNDS',
    seriesId: 'FEDFUNDS',
    sourceAgency: 'Board of Governors of the Federal Reserve System',
    name: 'Effective Federal Funds Rate',
    shortName: 'Fed Funds',
    category: 'rates',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'monthly, early in the following month',
    transform: 'level',
    polarity: 'neutral',
    description:
      'The volume-weighted median rate at which depository institutions lend reserve balances overnight.',
    rationale:
      'The anchor of the entire front end. Every other rate on this screen is, in part, a statement about where this one is going.',
    revisionRisk: 'low',
  },
  {
    id: 'DFEDTARU',
    seriesId: 'DFEDTARU',
    sourceAgency: 'Board of Governors of the Federal Reserve System',
    name: 'Federal Funds Target Range — Upper Limit',
    shortName: 'Target upper',
    category: 'rates',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description: 'The upper bound of the FOMC’s target range for the federal funds rate.',
    rationale:
      'The effective rate says where money actually traded; the target range says what the committee intended. The gap between them is itself information about funding conditions.',
    revisionRisk: 'low',
  },
  {
    id: 'DFEDTARL',
    seriesId: 'DFEDTARL',
    sourceAgency: 'Board of Governors of the Federal Reserve System',
    name: 'Federal Funds Target Range — Lower Limit',
    shortName: 'Target lower',
    category: 'rates',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description: 'The lower bound of the FOMC’s target range for the federal funds rate.',
    rationale: 'The other half of the range; without it the band cannot be drawn.',
    revisionRisk: 'low',
  },
  {
    id: 'SOFR',
    seriesId: 'SOFR',
    sourceAgency: 'Federal Reserve Bank of New York',
    name: 'Secured Overnight Financing Rate',
    shortName: 'SOFR',
    category: 'rates',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description:
      'The cost of borrowing cash overnight collateralised by Treasury securities, measured across roughly a trillion dollars of daily transactions.',
    rationale:
      'The reference rate that replaced LIBOR. Spikes here are the earliest visible sign of funding stress, and they precede anything the equity market notices.',
    revisionRisk: 'low',
  },
  {
    id: 'DGS2',
    seriesId: 'DGS2',
    sourceAgency: 'U.S. Department of the Treasury, redistributed by FRED',
    name: '2-Year Treasury Constant Maturity Rate',
    shortName: '2Y Treasury',
    category: 'rates',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description: 'Par yield on the 2-year Treasury note, constant maturity.',
    rationale:
      'The front end’s read on where policy is going. The Treasury is the authoritative publisher and serves the curve panel directly; this FRED redistribution of the same numbers exists because the macro screen needs a series with history, and it is labelled as a redistribution rather than as a Treasury report.',
    revisionRisk: 'low',
  },
  {
    id: 'DGS10',
    seriesId: 'DGS10',
    sourceAgency: 'U.S. Department of the Treasury, redistributed by FRED',
    name: '10-Year Treasury Constant Maturity Rate',
    shortName: '10Y Treasury',
    category: 'rates',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description: 'Par yield on the 10-year Treasury note, constant maturity.',
    rationale:
      'The global discount rate. Same redistribution caveat as the 2-year: the curve panel is sourced from the Treasury itself, and this series carries the history behind the card.',
    revisionRisk: 'low',
  },
  {
    id: 'BAMLH0A0HYM2',
    seriesId: 'BAMLH0A0HYM2',
    sourceAgency: 'ICE Data Indices, via FRED',
    name: 'ICE BofA US High Yield Index Option-Adjusted Spread',
    shortName: 'HY Spread',
    category: 'rates',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'negative',
    description:
      'The option-adjusted spread of the US high-yield corporate index over the Treasury curve.',
    rationale:
      'The credit market’s price of corporate default risk. When equities and credit disagree, credit has historically been the one to believe.',
    revisionRisk: 'low',
  },

  // ---------------------------------------------------------------------------
  // Inflation
  // ---------------------------------------------------------------------------
  {
    id: 'CPIAUCSL',
    seriesId: 'CPIAUCSL',
    sourceAgency: 'U.S. Bureau of Labor Statistics',
    name: 'Consumer Price Index for All Urban Consumers: All Items',
    shortName: 'CPI',
    category: 'inflation',
    sourceUnits: 'Index 1982-1984=100',
    displayUnits: 'Percent change from a year ago',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, mid-month',
    transform: 'yoy_pct',
    polarity: 'negative',
    description: 'Headline consumer price inflation, all items including food and energy.',
    rationale:
      'The number the public means by "inflation", and the one indexed contracts and TIPS settle against.',
    revisionRisk: 'low',
  },
  {
    id: 'CPILFESL',
    seriesId: 'CPILFESL',
    sourceAgency: 'U.S. Bureau of Labor Statistics',
    name: 'Consumer Price Index for All Urban Consumers: All Items Less Food and Energy',
    shortName: 'Core CPI',
    category: 'inflation',
    sourceUnits: 'Index 1982-1984=100',
    displayUnits: 'Percent change from a year ago',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, mid-month',
    transform: 'yoy_pct',
    polarity: 'negative',
    description: 'Consumer price inflation excluding food and energy.',
    rationale:
      'Food and energy are volatile and largely outside policy’s reach; core is the better read on the trend the committee is actually responding to.',
    revisionRisk: 'low',
  },
  {
    id: 'PCEPI',
    seriesId: 'PCEPI',
    sourceAgency: 'U.S. Bureau of Economic Analysis',
    name: 'Personal Consumption Expenditures Price Index',
    shortName: 'PCE',
    category: 'inflation',
    sourceUnits: 'Index 2017=100',
    displayUnits: 'Percent change from a year ago',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, end of month',
    transform: 'yoy_pct',
    polarity: 'negative',
    description:
      'Headline inflation on the consumption basket, with weights that update as households substitute.',
    rationale:
      'Runs persistently below CPI because its weights adapt. Worth showing beside CPI precisely because the gap is structural rather than noise.',
    revisionRisk: 'moderate',
  },
  {
    id: 'PCEPILFE',
    seriesId: 'PCEPILFE',
    sourceAgency: 'U.S. Bureau of Economic Analysis',
    name: 'Personal Consumption Expenditures Price Index Excluding Food and Energy',
    shortName: 'Core PCE',
    category: 'inflation',
    sourceUnits: 'Index 2017=100',
    displayUnits: 'Percent change from a year ago',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, end of month',
    transform: 'yoy_pct',
    polarity: 'negative',
    description: 'Core inflation on the consumption basket.',
    rationale:
      'The FOMC’s stated target variable. Whatever else is on this screen, this is the one the committee is answering to.',
    revisionRisk: 'moderate',
  },

  // ---------------------------------------------------------------------------
  // Growth
  // ---------------------------------------------------------------------------
  {
    id: 'GDPC1',
    seriesId: 'GDPC1',
    sourceAgency: 'U.S. Bureau of Economic Analysis',
    name: 'Real Gross Domestic Product',
    shortName: 'Real GDP',
    category: 'growth',
    sourceUnits: 'Billions of chained 2017 dollars',
    displayUnits: 'Percent change from a year ago',
    unitKind: 'percent',
    frequency: 'quarterly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'quarterly, with revisions',
    transform: 'yoy_pct',
    polarity: 'positive',
    description: 'Inflation-adjusted output of the US economy.',
    rationale: 'The denominator of most things. Slow, heavily revised, and unavoidable.',
    revisionRisk: 'high',
  },
  {
    id: 'INDPRO',
    seriesId: 'INDPRO',
    sourceAgency: 'Board of Governors of the Federal Reserve System',
    name: 'Industrial Production: Total Index',
    shortName: 'Industrial Production',
    category: 'growth',
    sourceUnits: 'Index 2017=100',
    displayUnits: 'Index 2017=100',
    unitKind: 'index',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, mid-month',
    transform: 'level',
    polarity: 'positive',
    description: 'Real output of manufacturing, mining and utilities.',
    rationale:
      'Monthly rather than quarterly, and cyclically sensitive — it turns before GDP confirms.',
    revisionRisk: 'moderate',
  },
  {
    id: 'RSAFS',
    seriesId: 'RSAFS',
    sourceAgency: 'U.S. Census Bureau',
    name: 'Advance Retail Sales: Retail Trade and Food Services',
    shortName: 'Retail Sales',
    category: 'growth',
    sourceUnits: 'Millions of dollars',
    displayUnits: 'Percent change from a year ago',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, mid-month',
    transform: 'yoy_pct',
    polarity: 'positive',
    description: 'Nominal sales at retail and food-service establishments.',
    rationale:
      'Consumption is roughly two-thirds of the economy and this is the timeliest read on it. Note it is nominal: in an inflationary period it flatters real activity.',
    revisionRisk: 'moderate',
  },
  {
    id: 'UMCSENT',
    seriesId: 'UMCSENT',
    sourceAgency: 'University of Michigan',
    name: 'University of Michigan: Consumer Sentiment',
    shortName: 'Consumer Sentiment',
    category: 'growth',
    sourceUnits: 'Index 1966:Q1=100',
    displayUnits: 'Index 1966:Q1=100',
    unitKind: 'index',
    frequency: 'monthly',
    seasonalAdjustment: 'not seasonally adjusted',
    updateCadence: 'monthly, end of month',
    transform: 'level',
    polarity: 'positive',
    description: 'Survey measure of household expectations for their own and national conditions.',
    rationale:
      'A sentiment series, not an activity series. Kept because the divergence between what households say and what they spend is itself a recurring signal.',
    revisionRisk: 'low',
  },
  {
    id: 'HOUST',
    seriesId: 'HOUST',
    sourceAgency: 'U.S. Census Bureau',
    name: 'New Privately-Owned Housing Units Started: Total Units',
    shortName: 'Housing Starts',
    category: 'growth',
    sourceUnits: 'Thousands of units, annual rate',
    displayUnits: 'Thousands of units, annual rate',
    unitKind: 'count',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, mid-month',
    transform: 'level',
    polarity: 'positive',
    description: 'Privately-owned housing units on which construction began, at an annual rate.',
    rationale:
      'The most rate-sensitive part of the real economy, and therefore the first place a change in policy shows up in activity rather than in prices.',
    revisionRisk: 'high',
  },

  // ---------------------------------------------------------------------------
  // Labor
  // ---------------------------------------------------------------------------
  {
    id: 'UNRATE',
    seriesId: 'UNRATE',
    sourceAgency: 'U.S. Bureau of Labor Statistics',
    name: 'Unemployment Rate',
    shortName: 'Unemployment',
    category: 'labor',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, first Friday',
    transform: 'level',
    polarity: 'negative',
    description: 'Share of the labour force without work and actively seeking it.',
    rationale:
      'Half of the Federal Reserve’s dual mandate. Read alongside participation, because the rate can fall for two opposite reasons.',
    revisionRisk: 'moderate',
  },
  {
    id: 'PAYEMS',
    seriesId: 'PAYEMS',
    sourceAgency: 'U.S. Bureau of Labor Statistics',
    name: 'All Employees, Total Nonfarm',
    shortName: 'Nonfarm Payrolls',
    category: 'labor',
    sourceUnits: 'Thousands of persons',
    displayUnits: 'Thousands of persons, change from prior month',
    unitKind: 'count',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, first Friday',
    transform: 'period_change',
    polarity: 'positive',
    description:
      'Net change in employment on nonfarm payrolls, from the establishment survey. FRED publishes the level; the monthly change is what the release is read for.',
    rationale:
      'The single most market-moving monthly release. Revised substantially and repeatedly, which is itself worth a reader knowing.',
    revisionRisk: 'high',
  },
  {
    id: 'CIVPART',
    seriesId: 'CIVPART',
    sourceAgency: 'U.S. Bureau of Labor Statistics',
    name: 'Labor Force Participation Rate',
    shortName: 'Participation',
    category: 'labor',
    sourceUnits: 'Percent',
    displayUnits: 'Percent',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, first Friday',
    transform: 'level',
    polarity: 'positive',
    description: 'Share of the civilian non-institutional population in the labour force.',
    rationale:
      'The denominator behind the unemployment rate. Without it a falling jobless rate is uninterpretable — people finding work and people giving up look identical.',
    revisionRisk: 'moderate',
  },
  {
    id: 'CES0500000003',
    seriesId: 'CES0500000003',
    sourceAgency: 'U.S. Bureau of Labor Statistics',
    name: 'Average Hourly Earnings of All Employees, Total Private',
    shortName: 'Avg Hourly Earnings',
    category: 'labor',
    sourceUnits: 'Dollars per hour',
    displayUnits: 'Percent change from a year ago',
    unitKind: 'percent',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, first Friday',
    transform: 'yoy_pct',
    polarity: 'neutral',
    description: 'Average hourly earnings across all private employees.',
    rationale:
      'The wage leg of the inflation question. Deliberately polarity-neutral: rising wages are good for households and awkward for the inflation path, and this application does not pretend to know which the reader cares about.',
    revisionRisk: 'moderate',
  },
  {
    id: 'ICSA',
    seriesId: 'ICSA',
    sourceAgency: 'U.S. Employment and Training Administration',
    name: 'Initial Claims',
    shortName: 'Jobless Claims',
    category: 'labor',
    sourceUnits: 'Claims',
    displayUnits: 'Thousands of claims',
    unitKind: 'count',
    frequency: 'weekly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'weekly, Thursdays',
    transform: 'scale_thousands',
    polarity: 'negative',
    description: 'New filings for unemployment insurance in the week.',
    rationale:
      'Weekly, barely revised, and the fastest labour-market signal available. Noisy week to week; the four-week trend is what carries the information.',
    revisionRisk: 'low',
  },

  // ---------------------------------------------------------------------------
  // Commodities
  //
  // FRED is a redistributor of EIA and LME reference prices here, not a
  // real-time quote feed. These are daily settlement prices published with a lag
  // and are labelled end-of-day throughout; the application does not present
  // them as live commodity quotes.
  // ---------------------------------------------------------------------------
  {
    id: 'DCOILWTICO',
    seriesId: 'DCOILWTICO',
    sourceAgency: 'U.S. Energy Information Administration',
    name: 'Crude Oil Prices: West Texas Intermediate (WTI) — Cushing, Oklahoma',
    shortName: 'WTI Crude',
    category: 'commodities',
    sourceUnits: 'Dollars per barrel',
    displayUnits: 'Dollars per barrel',
    unitKind: 'level',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description: 'Spot price of WTI crude at Cushing.',
    rationale:
      'The energy input that shows up in headline inflation within weeks and in industrial margins within a quarter.',
    revisionRisk: 'low',
  },
  {
    id: 'DHHNGSP',
    seriesId: 'DHHNGSP',
    sourceAgency: 'U.S. Energy Information Administration',
    name: 'Henry Hub Natural Gas Spot Price',
    shortName: 'Natural Gas',
    category: 'commodities',
    sourceUnits: 'Dollars per million BTU',
    displayUnits: 'Dollars per million BTU',
    unitKind: 'level',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description: 'Spot price of natural gas at the Henry Hub benchmark.',
    rationale:
      'The other half of the energy input, and the one that drives utility bills and industrial power costs rather than pump prices.',
    revisionRisk: 'low',
  },

  // ---------------------------------------------------------------------------
  // FX
  // ---------------------------------------------------------------------------
  {
    id: 'DTWEXBGS',
    seriesId: 'DTWEXBGS',
    sourceAgency: 'Board of Governors of the Federal Reserve System',
    name: 'Nominal Broad U.S. Dollar Index',
    shortName: 'Broad Dollar',
    category: 'fx',
    sourceUnits: 'Index Jan 2006=100',
    displayUnits: 'Index Jan 2006=100',
    unitKind: 'index',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description:
      'The dollar against a trade-weighted basket of the currencies of the United States’ major trading partners.',
    rationale:
      'The Federal Reserve’s own trade-weighted measure, which is the honest one for macro work. The widely-quoted DXY is a 1970s basket that is more than half euro and carries no Chinese renminbi at all.',
    revisionRisk: 'low',
  },

  // ---------------------------------------------------------------------------
  // Liquidity and financial conditions
  // ---------------------------------------------------------------------------
  {
    id: 'WALCL',
    seriesId: 'WALCL',
    sourceAgency: 'Board of Governors of the Federal Reserve System',
    name: 'Assets: Total Assets: Total Assets (Less Eliminations from Consolidation)',
    shortName: 'Fed Balance Sheet',
    category: 'liquidity',
    sourceUnits: 'Millions of dollars',
    displayUnits: 'Trillions of dollars',
    unitKind: 'level',
    frequency: 'weekly',
    seasonalAdjustment: 'not seasonally adjusted',
    updateCadence: 'weekly, Thursdays',
    transform: 'scale_millions',
    polarity: 'neutral',
    description: 'Total assets held by the Federal Reserve System.',
    rationale:
      'The size of the central bank’s footprint. The direction matters more than the level: the slope is quantitative tightening or easing made visible.',
    revisionRisk: 'low',
  },
  {
    id: 'WRESBAL',
    seriesId: 'WRESBAL',
    sourceAgency: 'Board of Governors of the Federal Reserve System',
    name: 'Reserve Balances with Federal Reserve Banks',
    shortName: 'Bank Reserves',
    category: 'liquidity',
    sourceUnits: 'Billions of dollars',
    displayUnits: 'Billions of dollars',
    unitKind: 'level',
    frequency: 'weekly',
    seasonalAdjustment: 'not seasonally adjusted',
    updateCadence: 'weekly, Thursdays',
    transform: 'level',
    polarity: 'neutral',
    description: 'Deposits held by depository institutions at the Federal Reserve.',
    rationale:
      'The liability side of the balance sheet that actually constrains bank behaviour. When reserves get scarce, funding markets tell you before anything else does.',
    revisionRisk: 'low',
  },
  {
    id: 'RRPONTSYD',
    seriesId: 'RRPONTSYD',
    sourceAgency: 'Federal Reserve Bank of New York',
    name: 'Overnight Reverse Repurchase Agreements: Treasury Securities Sold by the Federal Reserve',
    shortName: 'Overnight RRP',
    category: 'liquidity',
    sourceUnits: 'Billions of dollars',
    displayUnits: 'Billions of dollars',
    unitKind: 'level',
    frequency: 'daily',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'daily, each business day',
    transform: 'level',
    polarity: 'neutral',
    description: 'Cash parked overnight at the Federal Reserve through the reverse repo facility.',
    rationale:
      'The drain that absorbed excess liquidity after 2021 and then emptied. Its balance is the clearest single read on whether there is still slack in the system.',
    revisionRisk: 'low',
  },
  {
    id: 'M2SL',
    seriesId: 'M2SL',
    sourceAgency: 'Board of Governors of the Federal Reserve System',
    name: 'M2 Money Stock',
    shortName: 'M2',
    category: 'liquidity',
    sourceUnits: 'Billions of dollars',
    displayUnits: 'Trillions of dollars',
    unitKind: 'level',
    frequency: 'monthly',
    seasonalAdjustment: 'seasonally adjusted',
    updateCadence: 'monthly, fourth Tuesday',
    transform: 'scale_thousands',
    polarity: 'neutral',
    description: 'Currency, deposits, and retail money-market balances.',
    rationale:
      'Included for the level and the rate of change, not as a forecasting variable — the money-to-inflation relationship is far weaker than its 1970s reputation suggests, and the product does not imply otherwise.',
    revisionRisk: 'moderate',
  },
  {
    id: 'GFDEBTN',
    seriesId: 'GFDEBTN',
    sourceAgency: 'U.S. Department of the Treasury, Fiscal Service',
    name: 'Federal Debt: Total Public Debt',
    shortName: 'Federal Debt',
    category: 'liquidity',
    sourceUnits: 'Millions of dollars',
    displayUnits: 'Trillions of dollars',
    unitKind: 'level',
    frequency: 'quarterly',
    seasonalAdjustment: 'not seasonally adjusted',
    updateCadence: 'quarterly, with revisions',
    transform: 'scale_millions',
    polarity: 'neutral',
    description: 'Total public debt outstanding, including intragovernmental holdings.',
    rationale:
      'The supply side of the Treasury market. Sits beside the balance sheet because the two together say who is holding the debt and who is financing it.',
    revisionRisk: 'low',
  },
  {
    id: 'NFCI',
    seriesId: 'NFCI',
    sourceAgency: 'Federal Reserve Bank of Chicago',
    name: 'Chicago Fed National Financial Conditions Index',
    shortName: 'Financial Conditions',
    category: 'liquidity',
    sourceUnits: 'Index, zero is average',
    displayUnits: 'Index, zero is average',
    unitKind: 'ratio',
    frequency: 'weekly',
    seasonalAdjustment: 'not applicable',
    updateCadence: 'weekly, Wednesdays',
    transform: 'level',
    polarity: 'negative',
    description:
      'A summary of over one hundred measures of risk, credit and leverage. Zero is the historical average; positive is tighter than average, negative is looser.',
    rationale:
      'The one authoritative financial-conditions index published by a Reserve Bank rather than a sell-side desk. Positive readings are tighter conditions, which is why its polarity is negative.',
    revisionRisk: 'moderate',
  },
]

/**
 * The constant-maturity series behind the fallback yield curve.
 *
 * Deliberately partial, and deliberately here rather than in the adapter. FRED
 * carries a DGS series for most CMT tenors but none for the 1.5-month, 2-month
 * or 4-month bills, so this path serves an eleven-point curve rather than
 * inventing three points. The Treasury is the primary source precisely because
 * it publishes all fourteen; this map is used only when the Treasury file is
 * unreachable and a FRED key is present.
 */
export const FRED_CURVE_SERIES: Partial<Record<TreasuryTenor, string>> = {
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

const BY_ID = new Map(FRED_SERIES.map((entry) => [entry.id, entry]))

export function fredSeries(id: string): FredSeriesEntry | undefined {
  return BY_ID.get(id)
}

export function fredSeriesFor(category?: MacroCategory): readonly FredSeriesEntry[] {
  return category ? FRED_SERIES.filter((entry) => entry.category === category) : FRED_SERIES
}

export function fredSeriesUrl(entry: FredSeriesEntry): string {
  return FRED_SERIES_URL(entry.seriesId)
}

/**
 * Project a registry entry onto the domain's series metadata.
 *
 * `units` is the *display* units, because that is what sits under the number on
 * the card. The source units survive in the data dictionary and in the
 * transformation note attached to the series' provenance.
 */
export function macroMeta(entry: FredSeriesEntry): MacroSeriesMeta {
  return {
    id: entry.id,
    name: entry.name,
    shortName: entry.shortName,
    category: entry.category,
    units: entry.displayUnits,
    unitKind: entry.unitKind,
    frequency: entry.frequency,
    sourceId: entry.seriesId,
    polarity: entry.polarity,
    description: entry.description,
  }
}

/** Plain-language description of what we do to the published numbers. */
export function describeTransform(entry: FredSeriesEntry): string {
  const source = entry.sourceUnits.toLowerCase()
  const display = entry.displayUnits.toLowerCase()
  switch (entry.transform) {
    case 'level':
      return 'Served as published.'
    case 'yoy_pct':
      return `Percentage change against the observation twelve months earlier, computed by LES Markets from the published ${source}.`
    case 'mom_pct':
      return `Percentage change against the prior published observation, computed by LES Markets from the published ${source}.`
    case 'period_change':
      return `Absolute change against the prior published observation, computed by LES Markets from the published ${source}.`
    case 'scale_thousands':
      return `Published in ${source}; divided by one thousand for display in ${display}.`
    case 'scale_millions':
      return `Published in ${source}; divided by one million for display in ${display}.`
  }
}

/** Whether the transformation makes the displayed number a calculation of ours. */
export function isCalculated(entry: FredSeriesEntry): boolean {
  return (
    entry.transform === 'yoy_pct' ||
    entry.transform === 'mom_pct' ||
    entry.transform === 'period_change'
  )
}
