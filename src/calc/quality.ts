/**
 * Quality of earnings.
 *
 * This module answers one question: how much of reported profit is cash, and
 * what is the rest made of? It emits *observations*, each with the arithmetic
 * that produced it, never a verdict. A flag here is an instruction to go and
 * read the filing, not a conclusion about the business.
 *
 * Deliberately rule-based. Every threshold below is a stated convention that
 * a reader can disagree with, which is the point — an opaque model score
 * would be worse than useless in a review that has to stand up to challenge.
 */

import type { FinancialPeriod } from '../domain/types.ts'
import {
  accrualRatio,
  cashConversion,
  daysInventoryOutstanding,
  daysSalesOutstanding,
  fcfConversion,
  freeCashFlow,
  grossMargin,
  growth,
  growthDivergence,
  sbcIntensity,
} from './metrics.ts'

export type SignalSeverity = 'info' | 'watch' | 'concern'

export interface QualitySignal {
  id: string
  title: string
  /** What was measured, in one sentence, including the numbers. */
  detail: string
  severity: SignalSeverity
  /** The arithmetic, so the reader can check it. */
  evidence: string
  /** What to look at next. */
  followUp?: string
}

export interface QualityAssessment {
  symbol: string
  periodLabel: string
  priorPeriodLabel: string | null
  /** Headline reconciliation: net income → operating cash flow → free cash flow. */
  bridge: {
    netIncome: number | null
    operatingCashFlow: number | null
    freeCashFlow: number | null
    cashConversionPct: number | null
    fcfConversionPct: number | null
    accrualRatioPct: number | null
  }
  signals: QualitySignal[]
  /** How many of the checks could actually be run on the data available. */
  coverage: { ran: number; total: number }
}

const THRESHOLDS = {
  /** OCF below this share of net income is worth explaining. */
  cashConversionWatch: 90,
  cashConversionConcern: 70,
  /** Accrual ratio above this share of assets is elevated. */
  accrualWatch: 5,
  accrualConcern: 10,
  /** Receivables or inventory outgrowing revenue by more than this. */
  divergenceWatch: 8,
  divergenceConcern: 20,
  /** Gross margin decline, in percentage points. */
  marginWatch: 1.5,
  marginConcern: 3,
  /** SBC as a share of revenue. */
  sbcWatch: 8,
  sbcConcern: 15,
  /** Diluted share count growth, in percent. */
  dilutionWatch: 2,
  dilutionConcern: 5,
} as const

function severityFor(value: number, watch: number, concern: number): SignalSeverity | null {
  if (value >= concern) return 'concern'
  if (value >= watch) return 'watch'
  return null
}

const pct = (v: number | null, digits = 1): string =>
  v === null ? 'n/a' : `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(digits)}%`

const days = (v: number | null): string => (v === null ? 'n/a' : `${v.toFixed(0)} days`)

/**
 * Assess the most recent period against the one before it.
 * `periods` must be ordered oldest → newest.
 */
export function assessQualityOfEarnings(
  symbol: string,
  periods: readonly FinancialPeriod[],
): QualityAssessment | null {
  if (periods.length === 0) return null

  const current = periods[periods.length - 1] as FinancialPeriod
  const prior = periods.length > 1 ? (periods[periods.length - 2] as FinancialPeriod) : null

  const fcf =
    current.freeCashFlow ?? freeCashFlow(current.operatingCashFlow, current.capitalExpenditures)
  const conversionPct = cashConversion(current.operatingCashFlow, current.netIncome)
  const fcfConvPct = fcfConversion(fcf, current.netIncome)
  const accrualPct = accrualRatio(
    current.netIncome,
    current.operatingCashFlow,
    current.totalAssets,
    prior?.totalAssets,
  )

  const signals: QualitySignal[] = []
  let ran = 0
  const total = 7

  // --- 1. Cash conversion -----------------------------------------------------
  if (conversionPct !== null) {
    ran++
    const sev =
      conversionPct < THRESHOLDS.cashConversionConcern
        ? 'concern'
        : conversionPct < THRESHOLDS.cashConversionWatch
          ? 'watch'
          : null
    if (sev) {
      signals.push({
        id: 'cash-conversion',
        title: 'Operating cash flow trails reported earnings',
        detail: `Operating cash flow covered ${pct(conversionPct)} of net income this period. Profit that does not arrive as cash is composed of accruals, and accruals reverse.`,
        severity: sev,
        evidence: `Operating cash flow ÷ net income = ${pct(conversionPct)}`,
        followUp: 'Read the cash-flow statement reconciliation and the working-capital lines.',
      })
    } else if (conversionPct >= 110) {
      signals.push({
        id: 'cash-conversion-strong',
        title: 'Cash generation exceeds reported earnings',
        detail: `Operating cash flow was ${pct(conversionPct)} of net income. Non-cash charges or working-capital release are flattering cash relative to profit — worth understanding which.`,
        severity: 'info',
        evidence: `Operating cash flow ÷ net income = ${pct(conversionPct)}`,
      })
    }
  }

  // --- 2. Accrual ratio -------------------------------------------------------
  if (accrualPct !== null) {
    ran++
    const sev = severityFor(accrualPct, THRESHOLDS.accrualWatch, THRESHOLDS.accrualConcern)
    if (sev) {
      signals.push({
        id: 'accruals',
        title: 'Elevated balance-sheet accruals',
        detail: `Accruals ran at ${pct(accrualPct)} of average total assets. Sustained high accruals have historically been associated with weaker subsequent earnings, though that is a statistical relationship, not a prediction about this company.`,
        severity: sev,
        evidence: `(Net income − operating cash flow) ÷ average total assets = ${pct(accrualPct)}`,
        followUp: 'Check which asset or liability lines absorbed the difference.',
      })
    }
  }

  // --- 3. Receivables vs revenue ---------------------------------------------
  if (prior) {
    const revGrowth = growth(current.revenue, prior.revenue)
    const arGrowth = growth(current.accountsReceivable, prior.accountsReceivable)
    const divergence = growthDivergence(arGrowth, revGrowth)
    if (divergence !== null) {
      ran++
      const sev = severityFor(divergence, THRESHOLDS.divergenceWatch, THRESHOLDS.divergenceConcern)
      if (sev) {
        const dso = daysSalesOutstanding(current.accountsReceivable, current.revenue)
        const priorDso = daysSalesOutstanding(prior.accountsReceivable, prior.revenue)
        signals.push({
          id: 'receivables',
          title: 'Receivables growing faster than revenue',
          detail: `Receivables rose ${pct(arGrowth)} against revenue growth of ${pct(revGrowth)}. Days sales outstanding moved from ${days(priorDso)} to ${days(dso)}. That is either a mix or timing effect, or collections are slowing.`,
          severity: sev,
          evidence: `Receivable growth − revenue growth = ${divergence.toFixed(1)} percentage points`,
          followUp: 'Compare DSO against the same quarter last year, not just the prior quarter.',
        })
      }
    }
  }

  // --- 4. Inventory vs revenue ------------------------------------------------
  if (prior) {
    const revGrowth = growth(current.revenue, prior.revenue)
    const invGrowth = growth(current.inventory, prior.inventory)
    const divergence = growthDivergence(invGrowth, revGrowth)
    if (divergence !== null) {
      ran++
      const sev = severityFor(divergence, THRESHOLDS.divergenceWatch, THRESHOLDS.divergenceConcern)
      if (sev) {
        const dio = daysInventoryOutstanding(current.inventory, current.costOfRevenue)
        const priorDio = daysInventoryOutstanding(prior.inventory, prior.costOfRevenue)
        signals.push({
          id: 'inventory',
          title: 'Inventory building ahead of sales',
          detail: `Inventory rose ${pct(invGrowth)} against revenue growth of ${pct(revGrowth)}. Days inventory moved from ${days(priorDio)} to ${days(dio)}. Inventory that outruns demand tends to be cleared through price.`,
          severity: sev,
          evidence: `Inventory growth − revenue growth = ${divergence.toFixed(1)} percentage points`,
          followUp: 'Check whether management attributes the build to a planned ramp or to demand.',
        })
      }
    }
  }

  // --- 5. Gross margin trend --------------------------------------------------
  if (prior) {
    const gm = grossMargin(current.grossProfit, current.revenue)
    const priorGm = grossMargin(prior.grossProfit, prior.revenue)
    if (gm !== null && priorGm !== null) {
      ran++
      const decline = priorGm - gm
      const sev = severityFor(decline, THRESHOLDS.marginWatch, THRESHOLDS.marginConcern)
      if (sev) {
        signals.push({
          id: 'gross-margin',
          title: 'Gross margin deterioration',
          detail: `Gross margin fell from ${pct(priorGm)} to ${pct(gm)}, a decline of ${(decline * 100).toFixed(0)} basis points. Margin direction usually tells you more about pricing power than the revenue line does.`,
          severity: sev,
          evidence: `Gross margin ${pct(priorGm)} → ${pct(gm)}`,
          followUp: 'Separate mix, input cost and price. They have different durations.',
        })
      }
    }
  }

  // --- 6. Stock-based compensation -------------------------------------------
  {
    const sbc = sbcIntensity(current.stockBasedCompensation, current.revenue)
    if (sbc !== null) {
      ran++
      const sev = severityFor(sbc, THRESHOLDS.sbcWatch, THRESHOLDS.sbcConcern)
      if (sev) {
        signals.push({
          id: 'sbc',
          title: 'Stock compensation is a material cost',
          detail: `Stock-based compensation ran at ${pct(sbc)} of revenue. It is a real cost to existing owners regardless of how it is presented in adjusted earnings.`,
          severity: sev,
          evidence: `Stock-based compensation ÷ revenue = ${pct(sbc)}`,
          followUp:
            'Compare against buybacks: are repurchases returning capital or absorbing dilution?',
        })
      }
    }
  }

  // --- 7. Share count ---------------------------------------------------------
  if (prior) {
    const dilution = growth(current.sharesDiluted, prior.sharesDiluted)
    if (dilution !== null) {
      ran++
      const sev = severityFor(dilution, THRESHOLDS.dilutionWatch, THRESHOLDS.dilutionConcern)
      if (sev) {
        signals.push({
          id: 'dilution',
          title: 'Diluted share count rising',
          detail: `Diluted shares outstanding grew ${pct(dilution)}. Per-share results are being divided across a larger base.`,
          severity: sev,
          evidence: `Diluted share count growth = ${pct(dilution)}`,
        })
      } else if (dilution <= -2) {
        signals.push({
          id: 'buyback',
          title: 'Share count meaningfully reduced',
          detail: `Diluted shares outstanding fell ${pct(Math.abs(dilution))}. Buybacks are adding to per-share results.`,
          severity: 'info',
          evidence: `Diluted share count growth = ${pct(dilution)}`,
        })
      }
    }
  }

  const order: Record<SignalSeverity, number> = { concern: 0, watch: 1, info: 2 }
  signals.sort((a, b) => order[a.severity] - order[b.severity])

  return {
    symbol,
    periodLabel: current.period.label,
    priorPeriodLabel: prior?.period.label ?? null,
    bridge: {
      netIncome: current.netIncome ?? null,
      operatingCashFlow: current.operatingCashFlow ?? null,
      freeCashFlow: fcf,
      cashConversionPct: conversionPct,
      fcfConversionPct: fcfConvPct,
      accrualRatioPct: accrualPct,
    },
    signals,
    coverage: { ran, total },
  }
}
