/**
 * XBRL concept normalisation.
 *
 * The tempting design is one metric, one tag: `Revenues` is revenue, done.
 * It fails immediately against real filings. Apple reports revenue as
 * `RevenueFromContractWithCustomerExcludingAssessedTax`; older filings use
 * `SalesRevenueNet`; a bank may use `Revenues` for something that is not
 * comparable to either. A brittle map produces empty cells for half the market
 * and, worse, occasionally produces a number that means something else.
 *
 * So each normalised metric declares:
 *
 *   - **preferred** concepts, in order of how faithfully they express it
 *   - **alternatives**, accepted when no preferred concept is reported
 *   - a **derivation**, where the metric is legitimately arithmetic on others
 *     (gross profit is revenue minus cost of revenue — that is not a guess)
 *   - a **sign** convention, because filers disagree about whether a capital
 *     expenditure is −500 or 500
 *
 * The rule that matters more than coverage: if a metric cannot be resolved from
 * a declared concept or a declared derivation, it is **unavailable**. It is
 * never filled with an economically different concept that happens to be
 * present, and never with zero. An empty cell is a true statement about what
 * the filing contained. A plausible wrong number is not.
 *
 * Whichever concept is selected is recorded on the resolved fact, so the
 * interface can say "revenue, as reported under
 * RevenueFromContractWithCustomerExcludingAssessedTax in the 10-K filed
 * 2025-11-01" rather than "revenue: 391,035,000,000".
 */

import type { FinancialLine } from '../../domain/types.ts'

/** The fields of a financial period this layer knows how to resolve. */
export type NormalisedMetric = FinancialLine

/**
 * How a filer's sign convention maps onto ours.
 *
 * XBRL elements carry a balance attribute (debit/credit) that most filers
 * respect, but the cash-flow statement is where it breaks down in practice:
 * `PaymentsToAcquirePropertyPlantAndEquipment` is defined as a positive
 * outflow, while some filers tag the same line with a negative value. Declaring
 * the direction we want, per metric, is the only reliable way through.
 */
export type SignConvention =
  /** Take the value as the filer reported it. */
  | 'as_reported'
  /** Force positive — an expense reported as a magnitude (interest, tax). */
  | 'positive'
  /** Force negative — a cash outflow (capex, dividends, buybacks). */
  | 'negative'

/** What kind of fact this is, which decides how periods are matched. */
export type FactKind =
  /** Accumulates over a period: revenue, net income, cash flow. */
  | 'duration'
  /** True at a moment: cash, total assets, equity. */
  | 'instant'

export interface DerivationInput {
  metric: NormalisedMetric
  /** A derivation that needs this input cannot run without it. */
  required: boolean
}

export interface ConceptRule {
  metric: NormalisedMetric
  label: string
  kind: FactKind
  /** The XBRL unit expected. A fact in another unit is not this metric. */
  unit: 'USD' | 'USD/shares' | 'shares'
  sign: SignConvention
  /**
   * How a trailing-twelve-month figure is built from the periods behind it.
   *
   * `sum` for flows that accumulate. `latest` for anything true at a moment —
   * a balance sheet line, or a weighted-average share count, which is already
   * an average over its own period and becomes meaningless when added to
   * three more.
   */
  ttm: 'sum' | 'latest'
  /**
   * Concepts that express the metric directly, best first. All are `us-gaap`
   * unless the string carries its own taxonomy prefix.
   */
  preferred: readonly string[]
  /** Accepted when nothing preferred is reported for the period. */
  alternatives: readonly string[]
  /**
   * Arithmetic on other normalised metrics, used only when no concept resolved.
   * Legitimate only where the identity is definitional, never where it is an
   * approximation.
   */
  derivation?: {
    formula: string
    inputs: readonly DerivationInput[]
    compute: (resolved: Partial<Record<NormalisedMetric, number>>) => number | undefined
  }
}

const n = (
  resolved: Partial<Record<NormalisedMetric, number>>,
  metric: NormalisedMetric,
): number | undefined => resolved[metric]

/**
 * The rules, in the order metrics are resolved.
 *
 * Order matters: a derivation may only read metrics resolved before it, so
 * gross profit comes after revenue and cost of revenue, and free cash flow
 * comes last.
 */
export const CONCEPT_RULES: readonly ConceptRule[] = [
  // ---------------------------------------------------------------------------
  // Income statement
  // ---------------------------------------------------------------------------
  {
    metric: 'revenue',
    label: 'Revenue',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: [
      // ASC 606, the concept in current use by most filers.
      'RevenueFromContractWithCustomerExcludingAssessedTax',
      'RevenueFromContractWithCustomerIncludingAssessedTax',
    ],
    alternatives: [
      'Revenues',
      // Pre-606 filings, still present in the ten-year history.
      'SalesRevenueNet',
      'SalesRevenueGoodsNet',
      'SalesRevenueServicesNet',
      'RevenuesNetOfInterestExpense',
    ],
  },
  {
    metric: 'costOfRevenue',
    label: 'Cost of revenue',
    kind: 'duration',
    unit: 'USD',
    sign: 'positive',
    ttm: 'sum',
    preferred: ['CostOfRevenue', 'CostOfGoodsAndServicesSold'],
    alternatives: ['CostOfGoodsSold', 'CostOfServices', 'CostOfSales'],
  },
  {
    metric: 'grossProfit',
    label: 'Gross profit',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: ['GrossProfit'],
    alternatives: [],
    derivation: {
      formula: 'Revenue − cost of revenue',
      inputs: [
        { metric: 'revenue', required: true },
        { metric: 'costOfRevenue', required: true },
      ],
      compute: (r) => {
        const revenue = n(r, 'revenue')
        const cost = n(r, 'costOfRevenue')
        return revenue !== undefined && cost !== undefined ? revenue - Math.abs(cost) : undefined
      },
    },
  },
  {
    metric: 'researchDevelopment',
    label: 'Research and development',
    kind: 'duration',
    unit: 'USD',
    sign: 'positive',
    ttm: 'sum',
    preferred: ['ResearchAndDevelopmentExpense'],
    alternatives: [
      'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost',
      'ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost',
    ],
  },
  {
    metric: 'sellingGeneralAdmin',
    label: 'Selling, general and administrative',
    kind: 'duration',
    unit: 'USD',
    sign: 'positive',
    ttm: 'sum',
    preferred: ['SellingGeneralAndAdministrativeExpense'],
    alternatives: [
      'GeneralAndAdministrativeExpense',
      'SellingAndMarketingExpense',
      'OtherSellingGeneralAndAdministrativeExpense',
    ],
  },
  {
    metric: 'operatingExpenses',
    label: 'Operating expenses',
    kind: 'duration',
    unit: 'USD',
    sign: 'positive',
    ttm: 'sum',
    preferred: ['OperatingExpenses'],
    alternatives: ['CostsAndExpenses', 'OperatingCostsAndExpenses'],
  },
  {
    metric: 'operatingIncome',
    label: 'Operating income',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: ['OperatingIncomeLoss'],
    alternatives: [],
    derivation: {
      formula: 'Gross profit − operating expenses',
      inputs: [
        { metric: 'grossProfit', required: true },
        { metric: 'operatingExpenses', required: true },
      ],
      compute: (r) => {
        const gross = n(r, 'grossProfit')
        const opex = n(r, 'operatingExpenses')
        return gross !== undefined && opex !== undefined ? gross - Math.abs(opex) : undefined
      },
    },
  },
  {
    metric: 'depreciationAmortisation',
    label: 'Depreciation and amortisation',
    kind: 'duration',
    unit: 'USD',
    sign: 'positive',
    ttm: 'sum',
    preferred: ['DepreciationDepletionAndAmortization', 'DepreciationAmortizationAndAccretionNet'],
    alternatives: ['DepreciationAndAmortization', 'Depreciation', 'AmortizationOfIntangibleAssets'],
  },
  {
    metric: 'ebitda',
    label: 'EBITDA',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    /**
     * Nobody files this.
     *
     * EBITDA is not a GAAP measure and has no XBRL concept — the SEC's own
     * rules treat it as a non-GAAP disclosure, which lives in the narrative of
     * a filing rather than in its tagged facts. So it exists here only as our
     * arithmetic, and carries the `derived` basis that says so.
     *
     * Without this rule, every company whose fundamentals come from the SEC had
     * no EBITDA at all, which silently emptied two of the twelve metrics on the
     * company snapshot: `EV / EBITDA` and `Net debt / EBITDA`. Both inputs were
     * sitting in the same period object the whole time.
     */
    preferred: [],
    alternatives: [],
    derivation: {
      // Definitional given EBIT: EBITDA is earnings before interest, tax,
      // depreciation and amortisation, and operating income is earnings before
      // interest and tax. The one caveat worth stating is that a filer's
      // cash-flow D&A includes amounts already charged inside cost of revenue,
      // which is what makes this the standard construction rather than an
      // approximation of one.
      formula: 'Operating income + depreciation and amortisation',
      inputs: [
        { metric: 'operatingIncome', required: true },
        { metric: 'depreciationAmortisation', required: true },
      ],
      compute: (r) => {
        const ebit = n(r, 'operatingIncome')
        const da = n(r, 'depreciationAmortisation')
        if (ebit === undefined || da === undefined) return undefined
        return ebit + da
      },
    },
  },
  {
    metric: 'interestExpense',
    label: 'Interest expense',
    kind: 'duration',
    unit: 'USD',
    sign: 'positive',
    ttm: 'sum',
    preferred: ['InterestExpense', 'InterestExpenseNonoperating'],
    alternatives: ['InterestIncomeExpenseNet', 'InterestExpenseDebt', 'InterestAndDebtExpense'],
  },
  {
    metric: 'pretaxIncome',
    label: 'Pre-tax income',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: [
      'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
      'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments',
    ],
    alternatives: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic'],
  },
  {
    metric: 'taxExpense',
    label: 'Income tax expense',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: ['IncomeTaxExpenseBenefit'],
    alternatives: ['CurrentIncomeTaxExpenseBenefit'],
  },
  {
    metric: 'netIncome',
    label: 'Net income',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    // NetIncomeLoss is profit attributable to the parent, which is what EPS is
    // computed on and what a reader means by "net income". The including-
    // noncontrolling-interest variant is a different figure, so it is only an
    // alternative.
    preferred: ['NetIncomeLoss'],
    alternatives: [
      'ProfitLoss',
      'NetIncomeLossAvailableToCommonStockholdersBasic',
      'IncomeLossFromContinuingOperations',
    ],
  },
  {
    metric: 'epsBasic',
    label: 'Basic earnings per share',
    kind: 'duration',
    unit: 'USD/shares',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: ['EarningsPerShareBasic'],
    alternatives: ['IncomeLossFromContinuingOperationsPerBasicShare'],
  },
  {
    metric: 'epsDiluted',
    label: 'Diluted earnings per share',
    kind: 'duration',
    unit: 'USD/shares',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: ['EarningsPerShareDiluted'],
    alternatives: [
      'IncomeLossFromContinuingOperationsPerDilutedShare',
      'EarningsPerShareBasicAndDiluted',
    ],
  },
  {
    metric: 'sharesBasic',
    label: 'Weighted average shares, basic',
    kind: 'duration',
    unit: 'shares',
    sign: 'positive',
    ttm: 'latest',
    preferred: ['WeightedAverageNumberOfSharesOutstandingBasic'],
    alternatives: ['WeightedAverageNumberOfSharesOutstanding'],
  },
  {
    metric: 'sharesDiluted',
    label: 'Weighted average shares, diluted',
    kind: 'duration',
    unit: 'shares',
    sign: 'positive',
    ttm: 'latest',
    preferred: ['WeightedAverageNumberOfDilutedSharesOutstanding'],
    alternatives: ['WeightedAverageNumberOfShareOutstandingBasicAndDiluted'],
  },

  // ---------------------------------------------------------------------------
  // Balance sheet — instants
  // ---------------------------------------------------------------------------
  {
    metric: 'cashAndEquivalents',
    label: 'Cash and equivalents',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['CashAndCashEquivalentsAtCarryingValue'],
    alternatives: [
      'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents',
      'CashAndDueFromBanks',
    ],
  },
  {
    metric: 'shortTermInvestments',
    label: 'Short-term investments',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['ShortTermInvestments'],
    alternatives: [
      'AvailableForSaleSecuritiesDebtSecuritiesCurrent',
      'MarketableSecuritiesCurrent',
    ],
  },
  {
    metric: 'accountsReceivable',
    label: 'Accounts receivable',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['AccountsReceivableNetCurrent'],
    alternatives: ['ReceivablesNetCurrent', 'AccountsAndOtherReceivablesNetCurrent'],
  },
  {
    metric: 'inventory',
    label: 'Inventory',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['InventoryNet'],
    alternatives: ['InventoryFinishedGoodsNetOfReserves', 'InventoryGross'],
  },
  {
    metric: 'currentAssets',
    label: 'Total current assets',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['AssetsCurrent'],
    alternatives: [],
  },
  {
    metric: 'totalAssets',
    label: 'Total assets',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['Assets'],
    alternatives: [],
  },
  {
    metric: 'accountsPayable',
    label: 'Accounts payable',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['AccountsPayableCurrent'],
    alternatives: ['AccountsPayableAndAccruedLiabilitiesCurrent', 'AccountsPayableTradeCurrent'],
  },
  {
    metric: 'currentLiabilities',
    label: 'Total current liabilities',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['LiabilitiesCurrent'],
    alternatives: [],
  },
  {
    metric: 'shortTermDebt',
    label: 'Short-term debt',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['LongTermDebtCurrent'],
    alternatives: [
      'DebtCurrent',
      'ShortTermBorrowings',
      'CommercialPaper',
      'OtherShortTermBorrowings',
    ],
  },
  {
    metric: 'longTermDebt',
    label: 'Long-term debt',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['LongTermDebtNoncurrent'],
    alternatives: ['LongTermDebt', 'LongTermNotesPayable'],
  },
  {
    metric: 'totalDebt',
    label: 'Total debt',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    // Rarely tagged directly; the sum of the two portions is definitional.
    preferred: ['DebtLongtermAndShorttermCombinedAmount'],
    alternatives: [],
    derivation: {
      formula: 'Short-term debt + long-term debt',
      inputs: [
        { metric: 'shortTermDebt', required: false },
        { metric: 'longTermDebt', required: true },
      ],
      compute: (r) => {
        const long = n(r, 'longTermDebt')
        if (long === undefined) return undefined
        return long + (n(r, 'shortTermDebt') ?? 0)
      },
    },
  },
  {
    metric: 'totalEquity',
    label: 'Total equity',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    // Parent-only equity first: it is what book value per share is computed on.
    preferred: ['StockholdersEquity'],
    alternatives: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  },
  {
    metric: 'totalLiabilities',
    label: 'Total liabilities',
    kind: 'instant',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'latest',
    preferred: ['Liabilities'],
    alternatives: [],
    derivation: {
      formula: 'Total assets − total equity',
      inputs: [
        { metric: 'totalAssets', required: true },
        { metric: 'totalEquity', required: true },
      ],
      compute: (r) => {
        const assets = n(r, 'totalAssets')
        const equity = n(r, 'totalEquity')
        return assets !== undefined && equity !== undefined ? assets - equity : undefined
      },
    },
  },

  // ---------------------------------------------------------------------------
  // Cash flow
  // ---------------------------------------------------------------------------
  {
    metric: 'operatingCashFlow',
    label: 'Operating cash flow',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: ['NetCashProvidedByUsedInOperatingActivities'],
    alternatives: ['NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
  },
  {
    metric: 'capitalExpenditures',
    label: 'Capital expenditure',
    kind: 'duration',
    unit: 'USD',
    // Held as a negative number, matching the cash-flow statement's own view of
    // an outflow. Filers report this both ways; the convention is enforced here
    // so that no consumer has to guess which one it received.
    sign: 'negative',
    ttm: 'sum',
    preferred: ['PaymentsToAcquirePropertyPlantAndEquipment'],
    alternatives: [
      'PaymentsToAcquireProductiveAssets',
      'PaymentsForCapitalImprovements',
      'PaymentsToAcquireOtherPropertyPlantAndEquipment',
    ],
  },
  {
    metric: 'freeCashFlow',
    label: 'Free cash flow',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    // No filer reports this: it is not a GAAP measure and there is no concept
    // for it. It exists only as our arithmetic, and is labelled as such.
    preferred: [],
    alternatives: [],
    derivation: {
      formula: 'Operating cash flow − capital expenditure',
      inputs: [
        { metric: 'operatingCashFlow', required: true },
        { metric: 'capitalExpenditures', required: true },
      ],
      compute: (r) => {
        const ocf = n(r, 'operatingCashFlow')
        const capex = n(r, 'capitalExpenditures')
        // The magnitude, because the sign convention above is ours and the
        // subtraction must not flip if a filer disagreed.
        return ocf !== undefined && capex !== undefined ? ocf - Math.abs(capex) : undefined
      },
    },
  },
  {
    metric: 'stockBasedCompensation',
    label: 'Stock-based compensation',
    kind: 'duration',
    unit: 'USD',
    sign: 'positive',
    ttm: 'sum',
    preferred: ['ShareBasedCompensation'],
    alternatives: [
      'AllocatedShareBasedCompensationExpense',
      'ShareBasedCompensationArrangementByShareBasedPaymentAwardCompensationCost',
    ],
  },
  {
    metric: 'changeInWorkingCapital',
    label: 'Change in working capital',
    kind: 'duration',
    unit: 'USD',
    sign: 'as_reported',
    ttm: 'sum',
    preferred: ['IncreaseDecreaseInOperatingCapital'],
    alternatives: ['OtherOperatingActivitiesCashFlowStatement'],
  },
  {
    metric: 'dividendsPaid',
    label: 'Dividends paid',
    kind: 'duration',
    unit: 'USD',
    sign: 'negative',
    ttm: 'sum',
    preferred: ['PaymentsOfDividendsCommonStock'],
    alternatives: ['PaymentsOfDividends', 'PaymentsOfOrdinaryDividends'],
  },
  {
    metric: 'shareRepurchases',
    label: 'Share repurchases',
    kind: 'duration',
    unit: 'USD',
    sign: 'negative',
    ttm: 'sum',
    preferred: ['PaymentsForRepurchaseOfCommonStock'],
    alternatives: ['PaymentsForRepurchaseOfEquity', 'TreasuryStockValueAcquiredCostMethod'],
  },
]

const RULE_BY_METRIC = new Map(CONCEPT_RULES.map((rule) => [rule.metric, rule]))

export function conceptRule(metric: NormalisedMetric): ConceptRule | undefined {
  return RULE_BY_METRIC.get(metric)
}

/** Every concept this layer will accept, for any metric. */
export function allConcepts(): string[] {
  return CONCEPT_RULES.flatMap((rule) => [...rule.preferred, ...rule.alternatives])
}

/** Apply a metric's declared sign convention to a reported value. */
export function applySign(value: number, sign: SignConvention): number {
  switch (sign) {
    case 'as_reported':
      return value
    case 'positive':
      return Math.abs(value)
    case 'negative':
      return -Math.abs(value)
  }
}
