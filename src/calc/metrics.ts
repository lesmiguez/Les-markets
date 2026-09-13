/**
 * Deterministic financial metrics.
 *
 * Nothing in this file may be delegated to a language model. These are the
 * figures an analyst would check by hand, so they are computed by hand, in
 * code, with explicit handling of the cases that make naive implementations
 * lie: zero denominators, negative bases, negative equity, loss-making years.
 *
 * Conventions
 *   - Every function returns `number | null`. `null` means "not meaningful
 *     from these inputs", and the UI renders it as an em dash. NaN and
 *     Infinity never escape this module.
 *   - Margins, growth rates and yields are returned in PERCENTAGE POINTS
 *     (18.4 means 18.4%), matching how they are displayed.
 *   - Cash-flow inputs follow filing sign conventions: capital expenditure is
 *     reported as a negative number in the cash-flow statement, so we take its
 *     magnitude. Passing a positive capex works too.
 */

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Guard a quotient: null unless both sides are finite and the divisor is non-zero. */
function ratio(
  numerator: number | undefined | null,
  denominator: number | undefined | null,
): number | null {
  if (!isNum(numerator) || !isNum(denominator) || denominator === 0) return null
  const result = numerator / denominator
  return Number.isFinite(result) ? result : null
}

/** A percentage of a base. Returns null when the base is zero or non-positive. */
function pctOf(
  numerator: number | undefined | null,
  base: number | undefined | null,
): number | null {
  if (!isNum(base) || base <= 0) return null
  const r = ratio(numerator, base)
  return r === null ? null : r * 100
}

// -----------------------------------------------------------------------------
// Cash flow
// -----------------------------------------------------------------------------

/**
 * Free cash flow = operating cash flow − capital expenditure.
 * Capex may arrive signed either way; magnitude is what matters.
 */
export function freeCashFlow(
  operatingCashFlow: number | undefined | null,
  capitalExpenditures: number | undefined | null,
): number | null {
  if (!isNum(operatingCashFlow)) return null
  if (!isNum(capitalExpenditures)) return null
  return operatingCashFlow - Math.abs(capitalExpenditures)
}

/** FCF as a percentage of revenue. */
export function fcfMargin(
  fcf: number | undefined | null,
  revenue: number | undefined | null,
): number | null {
  return pctOf(fcf, revenue)
}

/**
 * FCF conversion = free cash flow ÷ net income, in percent.
 * Not meaningful when net income is zero or negative — a company losing money
 * can show a spectacular "conversion" ratio that means nothing.
 */
export function fcfConversion(
  fcf: number | undefined | null,
  netIncome: number | undefined | null,
): number | null {
  if (!isNum(netIncome) || netIncome <= 0) return null
  return pctOf(fcf, netIncome)
}

/** Operating cash flow ÷ net income, in percent. The cleaner accrual check. */
export function cashConversion(
  operatingCashFlow: number | undefined | null,
  netIncome: number | undefined | null,
): number | null {
  if (!isNum(netIncome) || netIncome <= 0) return null
  return pctOf(operatingCashFlow, netIncome)
}

/** Capex intensity: capital expenditure as a percentage of revenue. */
export function capexIntensity(
  capitalExpenditures: number | undefined | null,
  revenue: number | undefined | null,
): number | null {
  if (!isNum(capitalExpenditures)) return null
  return pctOf(Math.abs(capitalExpenditures), revenue)
}

// -----------------------------------------------------------------------------
// Margins
// -----------------------------------------------------------------------------

export const grossMargin = (
  grossProfit: number | undefined | null,
  revenue: number | undefined | null,
): number | null => pctOf(grossProfit, revenue)

export const operatingMargin = (
  operatingIncome: number | undefined | null,
  revenue: number | undefined | null,
): number | null => pctOf(operatingIncome, revenue)

export const ebitdaMargin = (
  ebitda: number | undefined | null,
  revenue: number | undefined | null,
): number | null => pctOf(ebitda, revenue)

export const netMargin = (
  netIncome: number | undefined | null,
  revenue: number | undefined | null,
): number | null => pctOf(netIncome, revenue)

/** EBITDA from its components when a provider does not report it directly. */
export function ebitda(
  operatingIncome: number | undefined | null,
  depreciationAmortisation: number | undefined | null,
): number | null {
  if (!isNum(operatingIncome)) return null
  if (!isNum(depreciationAmortisation)) return operatingIncome
  return operatingIncome + Math.abs(depreciationAmortisation)
}

// -----------------------------------------------------------------------------
// Leverage
// -----------------------------------------------------------------------------

/**
 * Net debt = total debt − cash and equivalents − short-term investments.
 * A negative result is a net cash position and is returned as such.
 */
export function netDebt(
  totalDebt: number | undefined | null,
  cash: number | undefined | null,
  shortTermInvestments: number | undefined | null = 0,
): number | null {
  if (!isNum(totalDebt)) return null
  const liquid = (isNum(cash) ? cash : 0) + (isNum(shortTermInvestments) ? shortTermInvestments : 0)
  return totalDebt - liquid
}

/**
 * Net debt ÷ EBITDA. Returns 0 for a net cash company (conventional reading),
 * and null when EBITDA is non-positive because the ratio is undefined there.
 */
export function netDebtToEbitda(
  netDebtValue: number | undefined | null,
  ebitdaValue: number | undefined | null,
): number | null {
  if (!isNum(netDebtValue) || !isNum(ebitdaValue)) return null
  if (ebitdaValue <= 0) return null
  if (netDebtValue <= 0) return 0
  return netDebtValue / ebitdaValue
}

/** Interest cover: EBIT ÷ interest expense. */
export function interestCoverage(
  operatingIncome: number | undefined | null,
  interestExpense: number | undefined | null,
): number | null {
  if (!isNum(interestExpense) || Math.abs(interestExpense) === 0) return null
  return ratio(operatingIncome, Math.abs(interestExpense))
}

// -----------------------------------------------------------------------------
// Returns on capital
// -----------------------------------------------------------------------------

/** Effective tax rate in percent, clamped to a sane band. */
export function effectiveTaxRate(
  taxExpense: number | undefined | null,
  pretaxIncome: number | undefined | null,
): number | null {
  if (!isNum(pretaxIncome) || pretaxIncome <= 0) return null
  const r = ratio(taxExpense, pretaxIncome)
  if (r === null) return null
  // A negative or absurd rate usually signals a one-off item; refuse it
  // rather than let it distort NOPAT.
  if (r < 0 || r > 0.6) return null
  return r * 100
}

/** NOPAT = operating income × (1 − tax rate). Tax rate given in percent. */
export function nopat(
  operatingIncome: number | undefined | null,
  taxRatePct: number | undefined | null,
): number | null {
  if (!isNum(operatingIncome)) return null
  const rate = isNum(taxRatePct) ? taxRatePct / 100 : 0.21 // US statutory fallback
  return operatingIncome * (1 - rate)
}

/**
 * Invested capital = total debt + total equity − cash.
 * The cash deduction matters: it is what stops a cash-rich balance sheet
 * flattering the denominator and depressing ROIC.
 */
export function investedCapital(
  totalDebt: number | undefined | null,
  totalEquity: number | undefined | null,
  cash: number | undefined | null,
): number | null {
  if (!isNum(totalDebt) || !isNum(totalEquity)) return null
  const c = isNum(cash) ? cash : 0
  const ic = totalDebt + totalEquity - c
  return ic > 0 ? ic : null
}

/** ROIC = NOPAT ÷ invested capital, in percent. */
export function roic(
  nopatValue: number | undefined | null,
  investedCapitalValue: number | undefined | null,
): number | null {
  return pctOf(nopatValue, investedCapitalValue)
}

/**
 * ROE = net income ÷ shareholders' equity, in percent.
 * Null when equity is negative: the ratio is arithmetically computable but
 * financially misleading, and a large negative ROE reads as a good number to
 * a careless eye.
 */
export function roe(
  netIncome: number | undefined | null,
  totalEquity: number | undefined | null,
): number | null {
  return pctOf(netIncome, totalEquity)
}

/** ROA = net income ÷ total assets, in percent. */
export function roa(
  netIncome: number | undefined | null,
  totalAssets: number | undefined | null,
): number | null {
  return pctOf(netIncome, totalAssets)
}

// -----------------------------------------------------------------------------
// Working capital
// -----------------------------------------------------------------------------

export function workingCapital(
  currentAssets: number | undefined | null,
  currentLiabilities: number | undefined | null,
): number | null {
  if (!isNum(currentAssets) || !isNum(currentLiabilities)) return null
  return currentAssets - currentLiabilities
}

export function currentRatio(
  currentAssets: number | undefined | null,
  currentLiabilities: number | undefined | null,
): number | null {
  return ratio(currentAssets, currentLiabilities)
}

/** Inventory turns = cost of revenue ÷ average inventory. */
export function inventoryTurns(
  costOfRevenue: number | undefined | null,
  averageInventory: number | undefined | null,
): number | null {
  if (!isNum(averageInventory) || averageInventory <= 0) return null
  return ratio(costOfRevenue, averageInventory)
}

/** Days sales outstanding = receivables ÷ revenue × days in period. */
export function daysSalesOutstanding(
  accountsReceivable: number | undefined | null,
  revenue: number | undefined | null,
  days = 365,
): number | null {
  const r = ratio(accountsReceivable, revenue)
  return r === null ? null : r * days
}

/** Days inventory outstanding = inventory ÷ cost of revenue × days in period. */
export function daysInventoryOutstanding(
  inventory: number | undefined | null,
  costOfRevenue: number | undefined | null,
  days = 365,
): number | null {
  const r = ratio(inventory, costOfRevenue)
  return r === null ? null : r * days
}

// -----------------------------------------------------------------------------
// Valuation
// -----------------------------------------------------------------------------

/** Enterprise value = market cap + total debt − cash. */
export function enterpriseValue(
  marketCap: number | undefined | null,
  totalDebt: number | undefined | null,
  cash: number | undefined | null,
): number | null {
  if (!isNum(marketCap)) return null
  const debt = isNum(totalDebt) ? totalDebt : 0
  const c = isNum(cash) ? cash : 0
  return marketCap + debt - c
}

/** P/E. Null for non-positive earnings — a negative P/E is not a valuation. */
export function priceEarnings(
  price: number | undefined | null,
  eps: number | undefined | null,
): number | null {
  if (!isNum(eps) || eps <= 0) return null
  return ratio(price, eps)
}

/** Market cap ÷ net income, for when per-share figures are unavailable. */
export function priceEarningsFromTotals(
  marketCap: number | undefined | null,
  netIncome: number | undefined | null,
): number | null {
  if (!isNum(netIncome) || netIncome <= 0) return null
  return ratio(marketCap, netIncome)
}

export function evToEbitda(
  ev: number | undefined | null,
  ebitdaValue: number | undefined | null,
): number | null {
  if (!isNum(ebitdaValue) || ebitdaValue <= 0) return null
  return ratio(ev, ebitdaValue)
}

export function evToRevenue(
  ev: number | undefined | null,
  revenue: number | undefined | null,
): number | null {
  if (!isNum(revenue) || revenue <= 0) return null
  return ratio(ev, revenue)
}

/** FCF yield = free cash flow ÷ market cap, in percent. */
export function fcfYield(
  fcf: number | undefined | null,
  marketCap: number | undefined | null,
): number | null {
  return pctOf(fcf, marketCap)
}

/** FCF yield on enterprise value — the leverage-neutral version. */
export function fcfYieldOnEv(
  fcf: number | undefined | null,
  ev: number | undefined | null,
): number | null {
  return pctOf(fcf, ev)
}

export function dividendYield(
  annualDividendPerShare: number | undefined | null,
  price: number | undefined | null,
): number | null {
  return pctOf(annualDividendPerShare, price)
}

export function payoutRatio(
  dividendsPaid: number | undefined | null,
  netIncome: number | undefined | null,
): number | null {
  if (!isNum(netIncome) || netIncome <= 0) return null
  return pctOf(Math.abs(dividendsPaid ?? 0), netIncome)
}

/** Buyback yield = repurchases ÷ market cap, in percent. */
export function buybackYield(
  shareRepurchases: number | undefined | null,
  marketCap: number | undefined | null,
): number | null {
  if (!isNum(shareRepurchases)) return null
  return pctOf(Math.abs(shareRepurchases), marketCap)
}

// -----------------------------------------------------------------------------
// Growth
// -----------------------------------------------------------------------------

/**
 * Period-over-period growth in percent.
 * Growth from a negative or zero base is not meaningful and returns null —
 * "revenue grew 340%" from a negative base is the classic screening artefact.
 */
export function growth(
  current: number | undefined | null,
  prior: number | undefined | null,
): number | null {
  if (!isNum(current) || !isNum(prior) || prior <= 0) return null
  return ((current - prior) / prior) * 100
}

/**
 * Compound annual growth rate in percent over `years`.
 * Requires a positive start and end value; a sign change makes the root
 * undefined in the reals.
 */
export function cagr(
  begin: number | undefined | null,
  end: number | undefined | null,
  years: number,
): number | null {
  if (!isNum(begin) || !isNum(end) || begin <= 0 || end <= 0) return null
  if (!Number.isFinite(years) || years <= 0) return null
  return (Math.pow(end / begin, 1 / years) - 1) * 100
}

/** Change in a percentage-point metric, expressed in basis points. */
export function marginChangeBps(
  current: number | undefined | null,
  prior: number | undefined | null,
): number | null {
  if (!isNum(current) || !isNum(prior)) return null
  return (current - prior) * 100
}

/** Share count growth in percent — negative means net buybacks. */
export function shareCountGrowth(
  currentShares: number | undefined | null,
  priorShares: number | undefined | null,
): number | null {
  return growth(currentShares, priorShares)
}

// -----------------------------------------------------------------------------
// Accrual quality
// -----------------------------------------------------------------------------

/**
 * Balance-sheet accrual ratio, in percent:
 *   (net income − operating cash flow) ÷ average total assets
 *
 * High and rising accruals mean earnings are increasingly composed of
 * estimates rather than cash. This is the single most useful number in a
 * quality-of-earnings review.
 */
export function accrualRatio(
  netIncome: number | undefined | null,
  operatingCashFlow: number | undefined | null,
  totalAssets: number | undefined | null,
  priorTotalAssets?: number | undefined | null,
): number | null {
  if (!isNum(netIncome) || !isNum(operatingCashFlow) || !isNum(totalAssets)) return null
  const avgAssets = isNum(priorTotalAssets) ? (totalAssets + priorTotalAssets) / 2 : totalAssets
  if (avgAssets <= 0) return null
  return ((netIncome - operatingCashFlow) / avgAssets) * 100
}

/**
 * Divergence between a flow item's growth and revenue growth, in percentage
 * points. Receivables growing materially faster than revenue is the canonical
 * early warning of channel stuffing or deteriorating collections.
 */
export function growthDivergence(
  itemGrowthPct: number | null,
  revenueGrowthPct: number | null,
): number | null {
  if (!isNum(itemGrowthPct) || !isNum(revenueGrowthPct)) return null
  return itemGrowthPct - revenueGrowthPct
}

/** Stock-based compensation as a percentage of revenue. */
export function sbcIntensity(
  stockBasedCompensation: number | undefined | null,
  revenue: number | undefined | null,
): number | null {
  if (!isNum(stockBasedCompensation)) return null
  return pctOf(Math.abs(stockBasedCompensation), revenue)
}

/** Stock-based compensation as a percentage of operating cash flow. */
export function sbcToOcf(
  stockBasedCompensation: number | undefined | null,
  operatingCashFlow: number | undefined | null,
): number | null {
  if (!isNum(stockBasedCompensation) || !isNum(operatingCashFlow) || operatingCashFlow <= 0)
    return null
  return (Math.abs(stockBasedCompensation) / operatingCashFlow) * 100
}
