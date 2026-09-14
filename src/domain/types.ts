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

/**
 * What kind of thing an instrument is.
 *
 * This is not a cosmetic label. It decides which provider is asked, what a
 * "price" even means for the instrument, and what the interface is allowed to
 * display beside it — a mutual fund has no intraday volume, an index has no
 * bid, and a fund that tracks an index is not that index. Everything in
 * `src/domain/instruments.ts` keys off this.
 */
export type AssetClass =
  /** A listed company's common stock. */
  | 'equity'
  /** An exchange-traded fund. Trades continuously; is not the thing it tracks. */
  | 'etf'
  /** An open-end mutual fund. Priced once a business day at NAV. */
  | 'mutual_fund'
  /** A published index level. Not tradable, and not an ETF on the same theme. */
  | 'index'
  /** A volatility index — an index, but read so differently it routes apart. */
  | 'volatility'
  /** A yield or policy rate, quoted in percent. */
  | 'rate'
  | 'commodity'
  /** An exchange rate or a currency index. */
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

/**
 * The constant-maturity tenors the U.S. Treasury publishes on the daily par
 * yield curve, in maturity order.
 *
 * This is the official column set, not a chosen subset: a curve that silently
 * omits the 3-year or the 20-year is a different curve. Treasury has added
 * columns over time (the 4-month in 2022, the 1.5-month in 2024) and does not
 * publish every column on every date, so a point is emitted only where the
 * source actually carries a value for that date. Nothing here is interpolated.
 */
export const TREASURY_TENORS = [
  '1M',
  '1.5M',
  '2M',
  '3M',
  '4M',
  '6M',
  '1Y',
  '2Y',
  '3Y',
  '5Y',
  '7Y',
  '10Y',
  '20Y',
  '30Y',
] as const
export type TreasuryTenor = (typeof TREASURY_TENORS)[number]

/** Years to maturity, used for the square-root spacing on the curve axis. */
export const TENOR_YEARS: Record<TreasuryTenor, number> = {
  '1M': 1 / 12,
  '1.5M': 1.5 / 12,
  '2M': 2 / 12,
  '3M': 0.25,
  '4M': 4 / 12,
  '6M': 0.5,
  '1Y': 1,
  '2Y': 2,
  '3Y': 3,
  '5Y': 5,
  '7Y': 7,
  '10Y': 10,
  '20Y': 20,
  '30Y': 30,
}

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
  /**
   * Spreads between published tenors.
   *
   * Computed by whichever provider served the curve, from the legs it served,
   * so the spread and its legs can never disagree. Always `calculated`
   * provenance — a spread is arithmetic on two reported yields, never itself a
   * reported figure.
   */
  spreads?: RateSpread[]
}

export interface RateSpread {
  key: string
  label: string
  /** In the same units as the legs: percentage points, not basis points. */
  value: number
  /** Change against the prior observation, where one is available. */
  change: number
  description: string
  provenance: Provenance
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

  /**
   * Per-line: did the filer report this, or did we compute it?
   *
   * A statement is not uniformly one or the other. A filer may report gross
   * profit or leave it to be inferred from revenue and cost of revenue; nobody
   * reports free cash flow, because it is not a GAAP measure. Both end up in
   * the same column, and a reader deciding whether to trust a figure needs to
   * know which they are looking at.
   *
   * Absent where a provider does not distinguish — which is itself information.
   */
  basis?: Partial<Record<FinancialLine, LineBasis>>

  provenance: Provenance
}

/** A numeric line of a financial statement. */
export type FinancialLine = Exclude<keyof FinancialPeriod, 'period' | 'provenance' | 'basis'>

export type LineBasis = 'reported' | 'derived'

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
  /**
   * Which account holds this lot, where that is known.
   *
   * Optional, and absent on every lot entered by hand before accounts existed —
   * a portfolio without this field is a single undifferentiated pile, which is
   * wrong for anyone holding the same security in a taxable account and an IRA.
   * The id is `InvestmentAccount.id`: institution plus *masked* number, never an
   * account number.
   */
  accountId?: string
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
/**
 * What a provider slot is doing right now.
 *
 * Distinct from `DataQuality`, which describes a *value* ("this figure is an
 * end-of-day settled price"). This describes the *slot* ("the macro provider is
 * configured and answering"). Both are needed: a live provider can serve an
 * end-of-day number, and a stale slot can be serving a figure that was live
 * when it was retrieved.
 *
 *   live          a configured provider answered this request
 *   stale         a configured provider failed; the last known good observation
 *                 is being served, and is labelled as such
 *   degraded      a configured provider failed and there is nothing cached, so
 *                 the demo engine answered — always said out loud
 *   demo          pinned to the demo engine by configuration
 *   unconfigured  a real provider could serve this, but no credential or
 *                 vendor is configured
 *
 * `demo` and `unconfigured` both mean synthetic data, and the interface says so
 * either way. They are separate because the remedy differs: one is a setting to
 * change, the other is a key to add.
 */
export type SlotMode = 'live' | 'stale' | 'degraded' | 'demo' | 'unconfigured'

export interface ApiEnvelope<T> {
  data: T
  meta: {
    provider: string
    mode: SlotMode
    /** Present when a live provider failed — what failed, and what it costs. */
    degradedReason?: string
    /**
     * For `stale`: when the served observation was originally retrieved, so the
     * interface can say how old it is rather than implying it is current.
     */
    servedFrom?: string
    generatedAt: string
    cached?: boolean
    /**
     * When a cached value was retrieved and how long it may be served.
     *
     * `cached: true` alone says a value did not come from the network just now;
     * it does not say whether that was two seconds ago or fifty minutes ago.
     * The difference decides whether "live" is an honest label, so it travels
     * with the response rather than being inferred from it.
     */
    cache?: {
      storedAt: string
      expiresAt: string
      /** Seconds since retrieval, at the moment this response was built. */
      ageSeconds: number
      /** Which freshness policy set the window. */
      policy: string
    }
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
