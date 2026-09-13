/**
 * Domain model.
 *
 * These types are vendor-neutral on purpose. Adapters translate whatever
 * shape a provider returns into these; the UI knows only these. That is what
 * makes swapping a market-data vendor a one-file change rather than a rewrite.
 */

import type { DataPoint, Provenance } from './provenance.ts'

// -----------------------------------------------------------------------------
// Instruments
// -----------------------------------------------------------------------------

export type AssetClass =
  | 'equity'
  | 'index'
  | 'etf'
  | 'rate'
  | 'commodity'
  | 'currency'
  | 'crypto'
  | 'cash'

export interface Instrument {
  symbol: string
  name: string
  assetClass: AssetClass
  exchange?: string
  currency?: string
  sector?: string
  industry?: string
  /** SEC Central Index Key, zero-padded to 10 digits, for EDGAR lookups. */
  cik?: string
  country?: string
}

// -----------------------------------------------------------------------------
// Quotes and price series
// -----------------------------------------------------------------------------

export interface Quote {
  symbol: string
  last: number
  /** Absolute change on the session. */
  change: number
  /** Percentage change on the session, expressed in percentage points. */
  changePct: number
  open?: number
  high?: number
  low?: number
  previousClose?: number
  volume?: number
  /** Average daily volume, typically 30d. */
  avgVolume?: number
  marketCap?: number
  dayRange?: [number, number]
  week52Range?: [number, number]
  currency?: string
  provenance: Provenance
}

export interface Bar {
  /** Epoch milliseconds at the bar's open. */
  t: number
  o: number
  h: number
  l: number
  c: number
  v?: number
}

export type Timeframe = '1D' | '5D' | '1M' | '6M' | 'YTD' | '1Y' | '5Y' | 'MAX'

export interface PriceSeries {
  symbol: string
  timeframe: Timeframe
  bars: Bar[]
  /** Previous close, used to anchor the 1D baseline. */
  baseline?: number
  provenance: Provenance
}

/** A compact quote plus enough history for a sparkline. */
export interface QuoteWithSpark extends Quote {
  spark: number[]
}

// -----------------------------------------------------------------------------
// Market structure
// -----------------------------------------------------------------------------

export type MarketSession = 'pre' | 'open' | 'post' | 'closed' | 'holiday'

export interface MarketStatus {
  session: MarketSession
  /** ISO timestamp of the next session boundary. */
  nextChangeAt: string
  label: string
  provenance: Provenance
}

export interface MarketBreadth {
  advancers: number
  decliners: number
  unchanged: number
  /** Share of index weight that is advancing, 0..100. */
  advancingWeightPct: number
}

export interface SectorPerformance {
  key: string
  name: string
  changePct: number
  /** Market weight within the index, 0..1 — drives heat-map block size. */
  weight: number
  /** Best and worst constituents, when the provider can supply them. */
  leaders?: Array<{ symbol: string; changePct: number }>
  laggards?: Array<{ symbol: string; changePct: number }>
}

export interface HeatMapNode {
  key: string
  label: string
  sublabel?: string
  value: number
  changePct: number
  children?: HeatMapNode[]
}

export type MoverCategory = 'gainers' | 'losers' | 'active'

export interface Mover {
  symbol: string
  name: string
  last: number
  change: number
  changePct: number
  volume?: number
}

// -----------------------------------------------------------------------------
// Macro
// -----------------------------------------------------------------------------

export type MacroCategory =
  | 'rates'
  | 'inflation'
  | 'growth'
  | 'labor'
  | 'commodities'
  | 'fx'
  | 'liquidity'

export type MacroFrequency = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annual'

export interface MacroSeriesMeta {
  id: string
  name: string
  shortName: string
  category: MacroCategory
  units: string
  /** 'percent' renders as 4.18%, 'index' as 312.4, 'level' as 21.4T. */
  unitKind: 'percent' | 'index' | 'level' | 'ratio' | 'count'
  frequency: MacroFrequency
  /** Source series identifier, e.g. a FRED id. */
  sourceId?: string
  /** Whether a rise in this series is generally read as good, bad or neutral. */
  polarity: 'positive' | 'negative' | 'neutral'
  description: string
}

export interface MacroObservation {
  /** ISO date of the observation. */
  date: string
  value: number
}

export interface MacroSeries {
  meta: MacroSeriesMeta
  observations: MacroObservation[]
  latest: MacroObservation | null
  previous: MacroObservation | null
  /** Change vs prior observation. */
  change: number | null
  /** Change vs the observation twelve months back, where meaningful. */
  yoy: number | null
  provenance: Provenance
}

export const TREASURY_TENORS = ['1M', '3M', '6M', '1Y', '2Y', '5Y', '10Y', '30Y'] as const
export type TreasuryTenor = (typeof TREASURY_TENORS)[number]

export interface YieldCurvePoint {
  tenor: TreasuryTenor
  /** Years to maturity, used for correct log-ish x spacing. */
  years: number
  yield: number
}

export interface YieldCurve {
  date: string
  points: YieldCurvePoint[]
  provenance: Provenance
}

export type CurveComparison = '1D' | '1W' | '1M' | '1Y'

export interface YieldCurveSet {
  current: YieldCurve
  comparisons: Partial<Record<CurveComparison, YieldCurve>>
}

export interface RateSpread {
  key: string
  label: string
  value: number
  change: number
  description: string
}

// -----------------------------------------------------------------------------
// News
// -----------------------------------------------------------------------------

export interface NewsItem {
  id: string
  headline: string
  summary?: string
  source: string
  url?: string
  publishedAt: string
  symbols?: string[]
  topics?: string[]
  provenance: Provenance
}

// -----------------------------------------------------------------------------
// Company fundamentals
// -----------------------------------------------------------------------------

export type FiscalPeriodType = 'annual' | 'quarterly' | 'ttm'

export interface FiscalPeriod {
  /** Display label: FY2024, Q3 2024, TTM. */
  label: string
  type: FiscalPeriodType
  /** Period end date, ISO. */
  endDate: string
  fiscalYear: number
  fiscalQuarter?: number
}

/**
 * One period of reported financials, in reporting currency units (not millions).
 * Every field is optional because filings genuinely differ — an adapter must
 * never invent a zero to fill a gap.
 */
export interface FinancialPeriod {
  period: FiscalPeriod

  // Income statement
  revenue?: number
  costOfRevenue?: number
  grossProfit?: number
  operatingExpenses?: number
  researchDevelopment?: number
  sellingGeneralAdmin?: number
  operatingIncome?: number
  ebitda?: number
  depreciationAmortisation?: number
  interestExpense?: number
  pretaxIncome?: number
  taxExpense?: number
  netIncome?: number
  epsBasic?: number
  epsDiluted?: number
  sharesBasic?: number
  sharesDiluted?: number

  // Balance sheet
  cashAndEquivalents?: number
  shortTermInvestments?: number
  accountsReceivable?: number
  inventory?: number
  currentAssets?: number
  totalAssets?: number
  accountsPayable?: number
  currentLiabilities?: number
  shortTermDebt?: number
  longTermDebt?: number
  totalDebt?: number
  totalLiabilities?: number
  totalEquity?: number

  // Cash flow
  operatingCashFlow?: number
  capitalExpenditures?: number
  freeCashFlow?: number
  stockBasedCompensation?: number
  changeInWorkingCapital?: number
  dividendsPaid?: number
  shareRepurchases?: number

  provenance: Provenance
}

export interface CompanyProfile {
  instrument: Instrument
  description?: string
  employees?: number
  founded?: number
  headquarters?: string
  website?: string
  ceo?: string
  provenance: Provenance
}

export interface ValuationSnapshot {
  marketCap?: number
  enterpriseValue?: number
  peTrailing?: number
  peForward?: number
  evEbitda?: number
  evRevenue?: number
  priceToBook?: number
  fcfYield?: number
  dividendYield?: number
  payoutRatio?: number
  provenance: Provenance
}

export interface CompanyFundamentals {
  symbol: string
  profile: CompanyProfile
  periods: FinancialPeriod[]
  ttm?: FinancialPeriod
  valuation: ValuationSnapshot
  provenance: Provenance
}

/** A derived metric ready for display, with its own provenance. */
export interface DerivedMetric extends DataPoint<number | null> {
  key: string
  label: string
  format: 'money' | 'compact' | 'percent' | 'multiple' | 'ratio' | 'number' | 'shares'
  /** Rising is good / bad / neutral — drives colour, not size. */
  polarity: 'positive' | 'negative' | 'neutral'
  description?: string
}

// -----------------------------------------------------------------------------
// Filings
// -----------------------------------------------------------------------------

export type FilingForm = '10-K' | '10-Q' | '8-K' | 'DEF 14A' | '4' | 'S-1' | 'other'

export interface Filing {
  id: string
  symbol: string
  cik: string
  form: FilingForm
  formRaw: string
  filedAt: string
  periodOfReport?: string
  accessionNumber: string
  primaryDocumentUrl?: string
  description?: string
  provenance: Provenance
}

// -----------------------------------------------------------------------------
// Portfolio
// -----------------------------------------------------------------------------

export interface Lot {
  id: string
  symbol: string
  shares: number
  costBasis: number
  acquiredAt?: string
  note?: string
}

export interface Position {
  symbol: string
  name: string
  shares: number
  costBasis: number
  price: number
  marketValue: number
  gainLoss: number
  gainLossPct: number
  dayChange: number
  dayChangePct: number
  weight: number
  sector?: string
  industry?: string
  dividendYield?: number
  annualDividendIncome?: number
}

export interface PortfolioSummary {
  totalValue: number
  totalCost: number
  dayPnl: number
  dayPnlPct: number
  totalGainLoss: number
  totalGainLossPct: number
  dividendIncome: number
  positionCount: number
}

export interface AllocationSlice {
  key: string
  label: string
  value: number
  weight: number
  changePct?: number
}

// -----------------------------------------------------------------------------
// Watchlists and research
// -----------------------------------------------------------------------------

export type ThesisStatus = 'none' | 'researching' | 'watch' | 'buy' | 'hold' | 'trim' | 'exit'

export interface WatchlistEntry {
  symbol: string
  addedAt: string
  note?: string
  thesisStatus?: ThesisStatus
  targetPrice?: number
}

export interface Watchlist {
  id: string
  name: string
  entries: WatchlistEntry[]
  createdAt: string
  updatedAt: string
}

// -----------------------------------------------------------------------------
// AI
// -----------------------------------------------------------------------------

/**
 * Claim typing is the contract between the AI layer and the user. Nothing
 * reaches the screen without declaring what kind of statement it is, and a
 * `fact` must carry the provenance that grounds it.
 */
export type ClaimKind = 'fact' | 'calculation' | 'interpretation' | 'hypothesis'

export interface Claim {
  kind: ClaimKind
  text: string
  /** Required for `fact` and `calculation`; the grounding for the statement. */
  sources?: Provenance[]
  /** Only meaningful for interpretation / hypothesis. */
  confidence?: 'low' | 'moderate' | 'high'
}

export interface MarketNarrative {
  headline: string
  body: Claim[]
  whatMatters: Claim
  themes: MarketTheme[]
  generatedAt: string
  /** Which engine produced this — rule-based demo, or a model. */
  engine: string
  provenance: Provenance
}

export interface MarketTheme {
  rank: number
  title: string
  detail: string
  direction: 'up' | 'down' | 'flat'
  magnitude?: number
  tags?: string[]
}

export interface AskResult {
  question: string
  answer: Claim[]
  /** Navigation the answer suggests, e.g. open a company or a macro series. */
  actions?: Array<{ label: string; href: string }>
  generatedAt: string
  engine: string
}

// -----------------------------------------------------------------------------
// Teach Me
// -----------------------------------------------------------------------------

export type TeachLevel = 1 | 2 | 3

export interface TeachTopic {
  id: string
  title: string
  /** One-line answer to "what is this?" */
  oneLine: string
  levels: Record<TeachLevel, string[]>
  whyYouCare: string[]
  relatedTopics?: string[]
  relatedSeries?: string[]
}

// -----------------------------------------------------------------------------
// Transport
// -----------------------------------------------------------------------------

/** Envelope returned by every /api route so the client can surface degradation. */
export interface ApiEnvelope<T> {
  data: T
  meta: {
    provider: string
    mode: 'live' | 'demo' | 'degraded'
    /** Present when a live provider failed and demo data was substituted. */
    degradedReason?: string
    generatedAt: string
    cached?: boolean
  }
}

export interface ApiError {
  error: {
    code: string
    message: string
    /** What the user can still rely on, if anything. */
    impact?: string
  }
}
