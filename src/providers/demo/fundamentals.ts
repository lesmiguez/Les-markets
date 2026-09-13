/**
 * Demo fundamentals provider.
 *
 * Statements are generated top-down from each company's character and then
 * made to articulate: gross profit ties to revenue and cost of revenue,
 * operating cash flow ties to net income through depreciation, stock
 * compensation and working capital, and free cash flow ties to operating cash
 * flow and capital expenditure.
 *
 * Internal consistency is the requirement. A quality-of-earnings screen run
 * over inconsistent statements produces nonsense flags, and nonsense flags
 * are worse than no flags.
 */

import type {
  CompanyFundamentals,
  CompanyProfile,
  FinancialPeriod,
  FiscalPeriod,
  ValuationSnapshot,
} from '../../domain/types.ts'
import { demoProvenance } from '../../domain/provenance.ts'
import type { FundamentalsProvider, HealthReport, ProviderIdentity } from '../types.ts'
import { characterOf, instrumentOf, type CompanyCharacter } from './universe.ts'
import { getWorld, sharesOutstanding } from './world.ts'
import { rng, round } from './random.ts'
import { enterpriseValue, evToEbitda, evToRevenue, fcfYield, netDebt } from '../../calc/metrics.ts'

const IDENTITY: ProviderIdentity = {
  id: 'demo',
  name: 'LES Demo Engine',
  isDemo: true,
  attribution: 'Synthetic financial statements. Not reported results.',
}

const ANNUAL_PERIODS = 10
const QUARTERLY_PERIODS = 12

export class DemoFundamentalsProvider implements FundamentalsProvider {
  readonly identity = IDENTITY

  async health(): Promise<HealthReport> {
    return { ok: true, checkedAt: new Date().toISOString() }
  }

  async fundamentals(symbol: string): Promise<CompanyFundamentals> {
    const key = symbol.toUpperCase()
    const character = characterOf(key)
    if (!character) {
      throw new Error(`No fundamentals available for ${key} in the demo universe.`)
    }

    const annual = buildAnnualPeriods(character)
    const quarterly = buildQuarterlyPeriods(character, annual)
    const ttm = buildTtm(quarterly)

    const world = getWorld()
    const price = world.moves.get(key)?.close ?? 0
    const shares = sharesOutstanding(character)
    const marketCap = price * shares

    return {
      symbol: key,
      profile: buildProfile(character),
      periods: [...annual, ...quarterly],
      ttm,
      valuation: buildValuation(character, ttm, marketCap, price),
      provenance: demoProvenance(`fundamentals:${key}`, new Date().toISOString()),
    }
  }

  async dividendPerShare(symbol: string): Promise<number | null> {
    const character = characterOf(symbol.toUpperCase())
    if (!character || character.payoutRatio <= 1) return null
    const annual = buildAnnualPeriods(character)
    const latest = annual[annual.length - 1]
    if (!latest?.dividendsPaid || !latest.sharesDiluted) return null
    return round(Math.abs(latest.dividendsPaid) / latest.sharesDiluted, 4)
  }
}

// -----------------------------------------------------------------------------

function buildProfile(character: CompanyCharacter): CompanyProfile {
  const r = rng(`profile:${character.symbol}`)
  const instrument = instrumentOf(character.symbol)
  return {
    instrument: instrument ?? {
      symbol: character.symbol,
      name: character.name,
      assetClass: 'equity',
      sector: character.sector.name,
      industry: character.industry,
    },
    description: `${character.name} operates in ${character.industry.toLowerCase()} within the ${character.sector.name.toLowerCase()} sector. This description, and every financial figure shown for this company in this application, is synthetic demonstration data.`,
    employees: Math.round(r.range(4_000, 240_000) * (character.size / 40)),
    founded: r.int(1886, 2004),
    headquarters: r.pick(['United States']),
    provenance: demoProvenance(`profile:${character.symbol}`, new Date().toISOString()),
  }
}

/** Annual statements, oldest first. */
function buildAnnualPeriods(character: CompanyCharacter): FinancialPeriod[] {
  const r = rng(`annual:${character.symbol}`)
  const currentYear = new Date().getUTCFullYear() - 1
  const periods: FinancialPeriod[] = []

  // Work backwards from the latest year's revenue, then reverse.
  const revenues: number[] = [character.baseRevenue]
  for (let i = 1; i < ANNUAL_PERIODS; i++) {
    const growthRate = (character.revenueGrowth + r.gauss(0, 4)) / 100
    const prior = (revenues[i - 1] as number) / (1 + Math.max(-0.3, growthRate))
    revenues.push(prior)
  }
  revenues.reverse()

  for (let i = 0; i < ANNUAL_PERIODS; i++) {
    const year = currentYear - (ANNUAL_PERIODS - 1 - i)
    const yearsFromLatest = ANNUAL_PERIODS - 1 - i
    const period: FiscalPeriod = {
      label: `FY${year}`,
      type: 'annual',
      endDate: `${year}-12-31`,
      fiscalYear: year,
    }
    periods.push(
      buildStatement({
        character,
        period,
        revenue: revenues[i] as number,
        // Margins drift over time along the company's trend.
        marginOffset: -character.marginTrend * yearsFromLatest + r.gauss(0, 0.6),
        r,
        priorRevenue: i > 0 ? (revenues[i - 1] as number) : undefined,
        scale: 1,
      }),
    )
  }

  // Link working-capital movements across periods now that all are built.
  linkCashFlows(periods)
  return periods
}

/** Quarterly statements, oldest first, consistent with the annual series. */
function buildQuarterlyPeriods(
  character: CompanyCharacter,
  annual: readonly FinancialPeriod[],
): FinancialPeriod[] {
  const r = rng(`quarterly:${character.symbol}`)
  const latestAnnual = annual[annual.length - 1]
  const annualRevenue = latestAnnual?.revenue ?? character.baseRevenue

  const periods: FinancialPeriod[] = []
  const now = new Date()
  let quarter = Math.floor(now.getUTCMonth() / 3)
  let year = now.getUTCFullYear()

  const stack: Array<{ year: number; quarter: number }> = []
  for (let i = 0; i < QUARTERLY_PERIODS; i++) {
    quarter -= 1
    if (quarter < 0) {
      quarter = 3
      year -= 1
    }
    stack.unshift({ year, quarter })
  }

  // Seasonality: a repeatable quarterly shape rather than uniform quarters.
  const seasonal = [0.92, 0.98, 1.0, 1.1].map((s) => s * r.range(0.97, 1.03))

  stack.forEach((slot, i) => {
    const quartersBack = QUARTERLY_PERIODS - 1 - i
    const yearsBack = quartersBack / 4
    const trendRevenue = annualRevenue / 4 / Math.pow(1 + character.revenueGrowth / 100, yearsBack)
    const revenue = trendRevenue * (seasonal[slot.quarter] ?? 1) * r.range(0.97, 1.03)
    const endMonth = (slot.quarter + 1) * 3
    const period: FiscalPeriod = {
      label: `Q${slot.quarter + 1} ${slot.year}`,
      type: 'quarterly',
      endDate: `${slot.year}-${String(endMonth).padStart(2, '0')}-${endMonth === 6 || endMonth === 9 ? '30' : '31'}`,
      fiscalYear: slot.year,
      fiscalQuarter: slot.quarter + 1,
    }
    periods.push(
      buildStatement({
        character,
        period,
        revenue,
        marginOffset: -character.marginTrend * yearsBack + r.gauss(0, 0.9),
        r,
        scale: 0.25,
      }),
    )
  })

  linkCashFlows(periods)
  return periods
}

interface StatementInputs {
  character: CompanyCharacter
  period: FiscalPeriod
  revenue: number
  marginOffset: number
  r: ReturnType<typeof rng>
  priorRevenue?: number
  /** 1 for annual, 0.25 for quarterly — scales balance-sheet flow ratios. */
  scale: number
}

function buildStatement(inputs: StatementInputs): FinancialPeriod {
  const { character, period, revenue, marginOffset, r, scale } = inputs

  const grossMarginPct = clampPct(character.grossMargin + marginOffset, 8, 92)
  const operatingMarginPct = clampPct(
    Math.min(character.operatingMargin + marginOffset * 1.3, grossMarginPct - 3),
    -12,
    grossMarginPct - 2,
  )

  const grossProfit = revenue * (grossMarginPct / 100)
  const costOfRevenue = revenue - grossProfit
  const operatingIncome = revenue * (operatingMarginPct / 100)
  const operatingExpenses = grossProfit - operatingIncome

  const rdShare =
    character.sector.key === 'tech' || character.sector.key === 'healthcare'
      ? r.range(0.35, 0.6)
      : r.range(0.05, 0.2)
  const researchDevelopment = operatingExpenses * rdShare
  const sellingGeneralAdmin = operatingExpenses - researchDevelopment

  const dAndA = revenue * (character.capexIntensity / 100) * r.range(0.72, 1.05)
  const ebitdaValue = operatingIncome + dAndA

  // Debt sized to hit the company's leverage target against EBITDA.
  const totalDebt =
    Math.max(0, character.leverage * ebitdaValue * r.range(0.9, 1.1)) / (scale === 1 ? 1 : 1)
  const interestExpense = totalDebt * r.range(0.036, 0.058) * scale

  const pretaxIncome = operatingIncome - interestExpense
  const taxRate = pretaxIncome > 0 ? r.range(0.16, 0.26) : 0
  const taxExpense = pretaxIncome * taxRate
  const netIncome = pretaxIncome - taxExpense

  const shares = sharesOutstanding(character)
  const yearsBack = yearsFromNow(period.endDate)
  const sharesForPeriod = shares * Math.pow(1 + character.shareChange / 100, yearsBack)
  const sharesDiluted = sharesForPeriod * 1.014

  // Balance sheet
  const dso = r.range(38, 78) * (character.sector.key === 'financials' ? 0.4 : 1)
  const accountsReceivable = (revenue / (365 * scale)) * dso
  const dio = character.sector.key === 'tech' ? r.range(18, 46) : r.range(55, 130)
  const inventory = costOfRevenue > 0 ? (costOfRevenue / (365 * scale)) * dio : 0
  const cashAndEquivalents = revenue * r.range(0.06, 0.28)
  const shortTermInvestments = cashAndEquivalents * r.range(0.1, 0.8)
  const currentAssets =
    cashAndEquivalents +
    shortTermInvestments +
    accountsReceivable +
    inventory +
    revenue * r.range(0.02, 0.06)
  const totalAssets =
    currentAssets +
    revenue * r.range(0.45, 1.35) +
    (character.sector.key === 'utilities' ? revenue * 1.8 : 0)
  const accountsPayable =
    costOfRevenue > 0 ? (costOfRevenue / (365 * scale)) * r.range(30, 68) : revenue * 0.05
  const shortTermDebt = totalDebt * r.range(0.06, 0.22)
  const currentLiabilities = accountsPayable + shortTermDebt + revenue * r.range(0.04, 0.1)
  const longTermDebt = totalDebt - shortTermDebt
  const totalLiabilities = currentLiabilities + longTermDebt + revenue * r.range(0.04, 0.14)
  const totalEquity = Math.max(revenue * 0.05, totalAssets - totalLiabilities)

  // Cash flow
  const stockBasedCompensation =
    revenue * (character.sector.key === 'tech' ? r.range(0.04, 0.13) : r.range(0.002, 0.02))
  const capitalExpenditures = -revenue * (character.capexIntensity / 100) * r.range(0.85, 1.15)
  const dividendsPaid =
    character.payoutRatio > 1 && netIncome > 0 ? -netIncome * (character.payoutRatio / 100) : 0
  const shareRepurchases =
    character.shareChange < 0
      ? -Math.abs(character.shareChange / 100) * (netIncome * r.range(3, 8))
      : 0

  return {
    period,
    revenue: round(revenue, 0),
    costOfRevenue: round(costOfRevenue, 0),
    grossProfit: round(grossProfit, 0),
    operatingExpenses: round(operatingExpenses, 0),
    researchDevelopment: round(researchDevelopment, 0),
    sellingGeneralAdmin: round(sellingGeneralAdmin, 0),
    operatingIncome: round(operatingIncome, 0),
    ebitda: round(ebitdaValue, 0),
    depreciationAmortisation: round(dAndA, 0),
    interestExpense: round(interestExpense, 0),
    pretaxIncome: round(pretaxIncome, 0),
    taxExpense: round(taxExpense, 0),
    netIncome: round(netIncome, 0),
    epsBasic: round(netIncome / sharesForPeriod, 2),
    epsDiluted: round(netIncome / sharesDiluted, 2),
    sharesBasic: round(sharesForPeriod, 0),
    sharesDiluted: round(sharesDiluted, 0),

    cashAndEquivalents: round(cashAndEquivalents, 0),
    shortTermInvestments: round(shortTermInvestments, 0),
    accountsReceivable: round(accountsReceivable, 0),
    inventory: round(inventory, 0),
    currentAssets: round(currentAssets, 0),
    totalAssets: round(totalAssets, 0),
    accountsPayable: round(accountsPayable, 0),
    currentLiabilities: round(currentLiabilities, 0),
    shortTermDebt: round(shortTermDebt, 0),
    longTermDebt: round(longTermDebt, 0),
    totalDebt: round(totalDebt, 0),
    totalLiabilities: round(totalLiabilities, 0),
    totalEquity: round(totalEquity, 0),

    // Operating cash flow is filled in by linkCashFlows once the prior
    // period's balance sheet is known — working capital is a delta, not a level.
    operatingCashFlow: undefined,
    capitalExpenditures: round(capitalExpenditures, 0),
    freeCashFlow: undefined,
    stockBasedCompensation: round(stockBasedCompensation, 0),
    changeInWorkingCapital: undefined,
    dividendsPaid: round(dividendsPaid, 0),
    shareRepurchases: round(shareRepurchases, 0),

    provenance: demoProvenance(
      `${character.symbol}:${period.label}`,
      `${period.endDate}T00:00:00.000Z`,
      'Synthetic financial statement. Not a reported result.',
    ),
  }
}

/**
 * Derive operating and free cash flow from the accrual statements.
 *
 *   OCF = net income + D&A + SBC − Δ working capital
 *
 * Doing it this way (rather than generating OCF independently) is what makes
 * the quality-of-earnings module meaningful: when receivables build faster
 * than revenue, cash conversion genuinely falls, because the same numbers
 * produced both facts.
 */
function linkCashFlows(periods: FinancialPeriod[]): void {
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i] as FinancialPeriod
    const prior = i > 0 ? (periods[i - 1] as FinancialPeriod) : null

    const wcNow = workingCapitalOf(p)
    const wcPrior = prior ? workingCapitalOf(prior) : wcNow
    const deltaWc = wcNow - wcPrior

    const ocf =
      (p.netIncome ?? 0) +
      (p.depreciationAmortisation ?? 0) +
      (p.stockBasedCompensation ?? 0) -
      deltaWc

    p.changeInWorkingCapital = round(deltaWc, 0)
    p.operatingCashFlow = round(ocf, 0)
    p.freeCashFlow = round(ocf - Math.abs(p.capitalExpenditures ?? 0), 0)
    // Even in synthetic data these three are arithmetic on the other lines
    // rather than figures generated independently, and the interface says so —
    // the reported/derived distinction does not disappear because the numbers
    // are demo.
    p.basis = {
      ...p.basis,
      changeInWorkingCapital: 'derived',
      operatingCashFlow: 'derived',
      freeCashFlow: 'derived',
    }
  }
}

function workingCapitalOf(p: FinancialPeriod): number {
  return (p.accountsReceivable ?? 0) + (p.inventory ?? 0) - (p.accountsPayable ?? 0)
}

/** Trailing twelve months from the four most recent quarters. */
function buildTtm(quarterly: readonly FinancialPeriod[]): FinancialPeriod | undefined {
  const last4 = quarterly.slice(-4)
  if (last4.length < 4) return undefined

  const sum = (key: keyof FinancialPeriod): number =>
    last4.reduce((acc, p) => acc + ((p[key] as number | undefined) ?? 0), 0)

  const latest = last4[3] as FinancialPeriod

  return {
    period: {
      label: 'TTM',
      type: 'ttm',
      endDate: latest.period.endDate,
      fiscalYear: latest.period.fiscalYear,
    },
    revenue: round(sum('revenue'), 0),
    costOfRevenue: round(sum('costOfRevenue'), 0),
    grossProfit: round(sum('grossProfit'), 0),
    operatingExpenses: round(sum('operatingExpenses'), 0),
    operatingIncome: round(sum('operatingIncome'), 0),
    ebitda: round(sum('ebitda'), 0),
    depreciationAmortisation: round(sum('depreciationAmortisation'), 0),
    interestExpense: round(sum('interestExpense'), 0),
    pretaxIncome: round(sum('pretaxIncome'), 0),
    taxExpense: round(sum('taxExpense'), 0),
    netIncome: round(sum('netIncome'), 0),
    epsDiluted: round(sum('epsDiluted'), 2),
    // Balance-sheet items are point-in-time: take the latest, never the sum.
    sharesDiluted: latest.sharesDiluted,
    sharesBasic: latest.sharesBasic,
    cashAndEquivalents: latest.cashAndEquivalents,
    shortTermInvestments: latest.shortTermInvestments,
    accountsReceivable: latest.accountsReceivable,
    inventory: latest.inventory,
    currentAssets: latest.currentAssets,
    totalAssets: latest.totalAssets,
    accountsPayable: latest.accountsPayable,
    currentLiabilities: latest.currentLiabilities,
    shortTermDebt: latest.shortTermDebt,
    longTermDebt: latest.longTermDebt,
    totalDebt: latest.totalDebt,
    totalLiabilities: latest.totalLiabilities,
    totalEquity: latest.totalEquity,
    operatingCashFlow: round(sum('operatingCashFlow'), 0),
    capitalExpenditures: round(sum('capitalExpenditures'), 0),
    freeCashFlow: round(sum('freeCashFlow'), 0),
    stockBasedCompensation: round(sum('stockBasedCompensation'), 0),
    changeInWorkingCapital: round(sum('changeInWorkingCapital'), 0),
    dividendsPaid: round(sum('dividendsPaid'), 0),
    shareRepurchases: round(sum('shareRepurchases'), 0),
    // Every line of a trailing period is arithmetic over the quarters behind it.
    basis: Object.fromEntries(
      (Object.keys(latest) as Array<keyof FinancialPeriod>)
        .filter((key) => key !== 'period' && key !== 'provenance' && key !== 'basis')
        .map((key) => [key, 'derived' as const]),
    ),
    provenance: demoProvenance(
      `ttm:${latest.period.endDate}`,
      `${latest.period.endDate}T00:00:00.000Z`,
    ),
  }
}

function buildValuation(
  character: CompanyCharacter,
  ttm: FinancialPeriod | undefined,
  marketCap: number,
  price: number,
): ValuationSnapshot {
  const r = rng(`valuation:${character.symbol}`)
  if (!ttm) {
    return {
      marketCap: round(marketCap, 0),
      provenance: demoProvenance(`valuation:${character.symbol}`, new Date().toISOString()),
    }
  }

  const ev = enterpriseValue(
    marketCap,
    ttm.totalDebt,
    (ttm.cashAndEquivalents ?? 0) + (ttm.shortTermInvestments ?? 0),
  )
  const eps = ttm.epsDiluted ?? null
  const dividendPerShare =
    ttm.dividendsPaid && ttm.sharesDiluted ? Math.abs(ttm.dividendsPaid) / ttm.sharesDiluted : 0

  return {
    marketCap: round(marketCap, 0),
    enterpriseValue: ev === null ? undefined : round(ev, 0),
    peTrailing: eps && eps > 0 ? round(price / eps, 2) : undefined,
    // Forward multiple implies next year's earnings growing with the company's trend.
    peForward:
      eps && eps > 0
        ? round(
            price / (eps * (1 + Math.max(-0.2, character.revenueGrowth / 100) * r.range(0.7, 1.2))),
            2,
          )
        : undefined,
    evEbitda: evToEbitda(ev, ttm.ebitda) ?? undefined,
    evRevenue: evToRevenue(ev, ttm.revenue) ?? undefined,
    priceToBook:
      ttm.totalEquity && ttm.totalEquity > 0 ? round(marketCap / ttm.totalEquity, 2) : undefined,
    fcfYield: fcfYield(ttm.freeCashFlow, marketCap) ?? undefined,
    dividendYield:
      dividendPerShare > 0 && price > 0 ? round((dividendPerShare / price) * 100, 2) : undefined,
    payoutRatio: character.payoutRatio > 1 ? round(character.payoutRatio, 1) : undefined,
    provenance: demoProvenance(`valuation:${character.symbol}`, new Date().toISOString()),
  }
}

// -----------------------------------------------------------------------------

function clampPct(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value))
}

function yearsFromNow(endDate: string): number {
  const then = Date.parse(endDate)
  if (!Number.isFinite(then)) return 0
  return Math.max(0, (Date.now() - then) / (365.25 * 86_400_000))
}

/** Net debt for the latest period — exported for the portfolio intelligence view. */
export function latestNetDebt(fundamentals: CompanyFundamentals): number | null {
  const ttm = fundamentals.ttm
  if (!ttm) return null
  return netDebt(ttm.totalDebt, ttm.cashAndEquivalents, ttm.shortTermInvestments)
}

export const demoFundamentalsProvider = new DemoFundamentalsProvider()
