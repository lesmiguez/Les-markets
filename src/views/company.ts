/**
 * Company Intelligence.
 *
 * The workspace an equity analyst actually needs: a header that states the
 * position, a chart, and tabbed depth beneath it. Financial statements are not
 * simplified — the reader is assumed to know what EBITDA is and to want the
 * line items, not a summary of them.
 *
 * Every derived figure on this screen is computed by `src/calc`, never by a
 * model, and every one carries provenance back to the statements it came from.
 */

import { h, type Child } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import {
  direction,
  fmtCompact,
  fmtDate,
  fmtMultiple,
  fmtPct,
  fmtPrice,
  fmtRatio,
  fmtVolume,
  priceDecimals,
  EMPTY,
} from '../core/format.ts'
import type {
  CompanyFundamentals,
  Filing,
  FinancialLine,
  FinancialPeriod,
  Quote,
} from '../domain/types.ts'
import { api } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import {
  cagr,
  ebitdaMargin,
  effectiveTaxRate,
  fcfMargin,
  freeCashFlow,
  grossMargin,
  growth,
  investedCapital,
  netDebt,
  netDebtToEbitda,
  nopat,
  operatingMargin,
  roe,
  roic,
} from '../calc/metrics.ts'
import { assessQualityOfEarnings, type QualitySignal } from '../calc/quality.ts'
import { chartPanel } from '../panels/chart.ts'
import { newsPanel } from '../panels/news.ts'
import { panel, segmented } from '../components/panel.ts'
import { emptyState, errorState, skeletonRows } from '../components/states.ts'
import { provenanceChip } from '../components/provenance.ts'
import { rangeBar, stat } from '../components/value.ts'
import { teachButton } from '../components/teach.ts'
import { icon } from '../shell/icons.ts'

type Tab = 'snapshot' | 'financials' | 'valuation' | 'quality' | 'filings' | 'news'
type PeriodView = 'annual' | 'quarterly'

const TABS: Array<{ id: Tab; label: string; phase?: number }> = [
  { id: 'snapshot', label: 'Snapshot' },
  { id: 'financials', label: 'Financials' },
  { id: 'valuation', label: 'Valuation' },
  { id: 'quality', label: 'Quality of Earnings' },
  { id: 'filings', label: 'Filings' },
  { id: 'news', label: 'News' },
]

/** Joins the defined parts of a classification with interpunct separators. */
function classification(parts: Array<string | undefined>): Child[] {
  const present = parts.filter((part): part is string => Boolean(part))
  return present.flatMap((part, index) =>
    index === 0
      ? [h('span', { text: part })]
      : [h('span', { class: 'sep', text: '·' }), h('span', { text: part })],
  )
}

export function companyView(symbol: string): HTMLElement {
  const upper = symbol.toUpperCase()
  store.noteVisit(upper)

  const tab = signal<Tab>('snapshot')
  const periodView = signal<PeriodView>('annual')

  const resource = createResource(
    async (signal): Promise<{ quote: Quote | null; fundamentals: CompanyFundamentals }> => {
      const [quotes, fundamentals] = await Promise.all([
        api.market.quotes([upper], signal),
        api.company.fundamentals(upper, signal),
      ])
      return { quote: quotes[0] ?? null, fundamentals }
    },
    { pollMs: 60_000, staleMs: 300_000, label: upper },
  )
  onCleanup(resource.dispose)

  const filings = createResource((signal) => api.company.filings(upper, 20, signal), {
    initialDelayMs: 250,
    staleMs: 3_600_000,
    label: 'Filings',
  })
  onCleanup(filings.dispose)

  // --- Header ----------------------------------------------------------------

  const watchlists = (): string[] => store.watchlistsContaining(upper).map((w) => w.id)

  const followButton = (): HTMLElement => {
    const lists = watchlists()
    const active = store.snapshot().activeWatchlistId
    const following = lists.length > 0

    return h(
      'button',
      {
        class: `btn btn-${following ? 'subtle' : 'primary'} btn-sm follow-btn`,
        attr: { type: 'button' },
        title: following
          ? `On ${lists.length} watchlist${lists.length === 1 ? '' : 's'}. Click to remove from all.`
          : 'Add to the active watchlist',
        on: {
          click: () => {
            if (following) {
              for (const id of lists) store.removeFromWatchlist(id, upper)
            } else if (active) {
              store.addToWatchlist(active, upper)
            }
          },
        },
      },
      icon(following ? 'check' : 'plus', { size: 13 }),
      h('span', { text: following ? 'Following' : 'Follow' }),
    )
  }

  const header = (): Child => {
    const data = resource.data()
    if (!data) {
      return h(
        'div',
        { class: 'company-head is-loading' },
        skeletonRows(2, { height: 26, widths: [40, 60] }),
      )
    }
    const { quote, fundamentals } = data
    const instrument = fundamentals.profile.instrument

    return h(
      'header',
      { class: 'company-head' },
      h(
        'div',
        { class: 'company-identity' },
        h(
          'div',
          { class: 'company-title-row' },
          h('h1', { class: 'company-ticker', text: upper }),
          h('span', { class: 'company-name truncate', text: instrument.name }),
        ),
        // Exchange · Sector · Industry as one quiet line. Three chips here read
        // as three controls; this reads as what it is — a caption.
        h(
          'div',
          { class: 'company-classification' },
          ...classification([instrument.exchange, instrument.sector, instrument.industry]),
        ),
      ),

      h(
        'div',
        { class: 'company-keystats' },
        stat('Market cap', h('span', { class: 'num', text: fmtCompact(quote?.marketCap) })),
        stat(
          'Enterprise value',
          h('span', { class: 'num', text: fmtCompact(fundamentals.valuation.enterpriseValue) }),
        ),
        stat('Volume', h('span', { class: 'num', text: fmtVolume(quote?.volume) })),
      ),

      quote
        ? h(
            'div',
            { class: 'company-quote' },
            h('span', { class: 'company-price num', text: fmtPrice(quote.last) }),
            h(
              'span',
              { class: `company-change num ${direction(quote.changePct)}` },
              h('span', {
                text: fmtPrice(quote.change, {
                  signed: true,
                  decimals: priceDecimals(quote.last),
                }),
              }),
              h('span', { class: 'company-change-pct', text: fmtPct(quote.changePct) }),
            ),
            h(
              'div',
              { class: 'company-quote-foot' },
              provenanceChip(quote.provenance, { compact: true }),
            ),
          )
        : null,

      h('div', { class: 'company-actions' }, followButton()),
    )
  }

  // --- Snapshot --------------------------------------------------------------

  const snapshot = (data: {
    quote: Quote | null
    fundamentals: CompanyFundamentals
  }): HTMLElement => {
    const { quote, fundamentals } = data
    const v = fundamentals.valuation
    const ttm = fundamentals.ttm

    const metric = (label: string, value: string, teachKey?: string, hint?: string): HTMLElement =>
      h(
        'div',
        { class: 'snap-metric', ...(hint ? { title: hint } : {}) },
        h(
          'span',
          { class: 'snap-metric-label label' },
          h('span', { text: label }),
          teachKey ? teachButton(teachKey, { value, label }) : null,
        ),
        h('span', { class: 'snap-metric-value num', text: value }),
      )

    const fcf = ttm ? freeCashFlow(ttm.operatingCashFlow, ttm.capitalExpenditures) : null
    const nd = ttm ? netDebt(ttm.totalDebt, ttm.cashAndEquivalents, ttm.shortTermInvestments) : null
    const ndEbitda = netDebtToEbitda(nd, ttm?.ebitda)
    const taxRate = ttm ? effectiveTaxRate(ttm.taxExpense, ttm.pretaxIncome) : null
    const ic = ttm ? investedCapital(ttm.totalDebt, ttm.totalEquity, ttm.cashAndEquivalents) : null
    const roicValue = roic(nopat(ttm?.operatingIncome, taxRate), ic)

    return h(
      'div',
      { class: 'snapshot' },
      h(
        'div',
        { class: 'snap-grid' },
        metric('Market cap', fmtCompact(v.marketCap)),
        metric('Enterprise value', fmtCompact(v.enterpriseValue)),
        metric('P/E (TTM)', fmtMultiple(v.peTrailing)),
        metric(
          'Forward P/E',
          fmtMultiple(v.peForward),
          undefined,
          'Based on the provider’s forward earnings estimate.',
        ),
        metric('EV / EBITDA', fmtMultiple(v.evEbitda), 'evEbitda'),
        metric('EV / Revenue', fmtMultiple(v.evRevenue)),
        metric(
          'FCF yield',
          v.fcfYield !== undefined ? `${v.fcfYield.toFixed(2)}%` : EMPTY,
          'fcfYield',
        ),
        metric(
          'Dividend yield',
          v.dividendYield !== undefined ? `${v.dividendYield.toFixed(2)}%` : EMPTY,
        ),
        metric('ROIC', roicValue !== null ? `${roicValue.toFixed(1)}%` : EMPTY, 'roic'),
        metric(
          'Net debt / EBITDA',
          ndEbitda !== null ? `${ndEbitda.toFixed(2)}x` : EMPTY,
          'netDebtEbitda',
        ),
        metric('Price / book', fmtMultiple(v.priceToBook)),
        metric('Free cash flow (TTM)', fmtCompact(fcf), 'freeCashFlow'),
      ),

      quote?.week52Range
        ? h(
            'div',
            { class: 'snap-range' },
            h('span', { class: 'label', text: '52-week range' }),
            rangeBar(quote.last, quote.week52Range[0], quote.week52Range[1], { showLabels: true }),
          )
        : null,

      h('p', { class: 'snap-description prose', text: fundamentals.profile.description ?? '' }),
      h('div', { class: 'snap-prov' }, provenanceChip(fundamentals.provenance)),
    )
  }

  // --- Financials ------------------------------------------------------------

  const financials = (fundamentals: CompanyFundamentals): HTMLElement => {
    const wanted = periodView()
    const periods = fundamentals.periods.filter((p) => p.period.type === wanted)
    const columns = wanted === 'annual' ? periods.slice(-8) : periods.slice(-8)
    if (fundamentals.ttm) columns.push(fundamentals.ttm)

    if (columns.length === 0) {
      return emptyState({
        title: 'No statements',
        detail: 'The configured provider returned no financial periods.',
      })
    }

    type RowSpec = {
      label: string
      value: (p: FinancialPeriod) => number | null | undefined
      format: 'compact' | 'percent' | 'eps' | 'shares' | 'multiple'
      emphasis?: boolean
      indent?: boolean
      teach?: string
      /** Colour the row by direction. Off for levels like revenue. */
      signed?: boolean
      /**
       * The statement line this row shows, where it is one. A row without it is
       * a ratio or a growth rate — always our arithmetic, never a filed figure.
       */
      line?: FinancialLine
      /** What the arithmetic is, for a row that is always a calculation. */
      formula?: string
    }

    const groups: Array<{ title: string; rows: RowSpec[] }> = [
      {
        title: 'Income statement',
        rows: [
          {
            label: 'Revenue',
            line: 'revenue',
            value: (p) => p.revenue,
            format: 'compact',
            emphasis: true,
          },
          {
            label: 'Revenue growth',
            formula: 'Revenue against the prior period',
            value: () => null,
            format: 'percent',
          }, // filled below
          {
            label: 'Cost of revenue',
            line: 'costOfRevenue',
            value: (p) => p.costOfRevenue,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Gross profit',
            line: 'grossProfit',
            value: (p) => p.grossProfit,
            format: 'compact',
          },
          {
            label: 'Gross margin',
            formula: 'Gross profit ÷ revenue',
            value: (p) => grossMargin(p.grossProfit, p.revenue),
            format: 'percent',
          },
          {
            label: 'Operating expenses',
            line: 'operatingExpenses',
            value: (p) => p.operatingExpenses,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Operating income',
            line: 'operatingIncome',
            value: (p) => p.operatingIncome,
            format: 'compact',
            emphasis: true,
          },
          {
            label: 'Operating margin',
            formula: 'Operating income ÷ revenue',
            value: (p) => operatingMargin(p.operatingIncome, p.revenue),
            format: 'percent',
          },
          { label: 'EBITDA', line: 'ebitda', value: (p) => p.ebitda, format: 'compact' },
          {
            label: 'EBITDA margin',
            formula: 'EBITDA ÷ revenue',
            value: (p) => ebitdaMargin(p.ebitda, p.revenue),
            format: 'percent',
          },
          {
            label: 'Interest expense',
            line: 'interestExpense',
            value: (p) => p.interestExpense,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Pre-tax income',
            line: 'pretaxIncome',
            value: (p) => p.pretaxIncome,
            format: 'compact',
          },
          {
            label: 'Net income',
            line: 'netIncome',
            value: (p) => p.netIncome,
            format: 'compact',
            emphasis: true,
          },
          { label: 'Diluted EPS', line: 'epsDiluted', value: (p) => p.epsDiluted, format: 'eps' },
          {
            label: 'Diluted shares',
            line: 'sharesDiluted',
            value: (p) => p.sharesDiluted,
            format: 'shares',
          },
        ],
      },
      {
        title: 'Cash flow',
        rows: [
          {
            label: 'Operating cash flow',
            line: 'operatingCashFlow',
            value: (p) => p.operatingCashFlow,
            format: 'compact',
            emphasis: true,
          },
          {
            label: 'Capital expenditure',
            line: 'capitalExpenditures',
            value: (p) => p.capitalExpenditures,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Free cash flow',
            line: 'freeCashFlow',
            value: (p) =>
              p.freeCashFlow ?? freeCashFlow(p.operatingCashFlow, p.capitalExpenditures),
            format: 'compact',
            emphasis: true,
            teach: 'freeCashFlow',
          },
          {
            label: 'FCF margin',
            formula: 'Free cash flow ÷ revenue',
            value: (p) =>
              fcfMargin(
                p.freeCashFlow ?? freeCashFlow(p.operatingCashFlow, p.capitalExpenditures),
                p.revenue,
              ),
            format: 'percent',
          },
          {
            label: 'Stock compensation',
            line: 'stockBasedCompensation',
            value: (p) => p.stockBasedCompensation,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Change in working capital',
            line: 'changeInWorkingCapital',
            value: (p) => p.changeInWorkingCapital,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Dividends paid',
            line: 'dividendsPaid',
            value: (p) => p.dividendsPaid,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Share repurchases',
            line: 'shareRepurchases',
            value: (p) => p.shareRepurchases,
            format: 'compact',
            indent: true,
          },
        ],
      },
      {
        title: 'Balance sheet',
        rows: [
          {
            label: 'Cash & equivalents',
            line: 'cashAndEquivalents',
            value: (p) => p.cashAndEquivalents,
            format: 'compact',
          },
          {
            label: 'Accounts receivable',
            line: 'accountsReceivable',
            value: (p) => p.accountsReceivable,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Inventory',
            line: 'inventory',
            value: (p) => p.inventory,
            format: 'compact',
            indent: true,
          },
          {
            label: 'Total assets',
            line: 'totalAssets',
            value: (p) => p.totalAssets,
            format: 'compact',
          },
          { label: 'Total debt', line: 'totalDebt', value: (p) => p.totalDebt, format: 'compact' },
          {
            label: 'Net debt',
            formula: 'Total debt − cash − short-term investments',
            value: (p) => netDebt(p.totalDebt, p.cashAndEquivalents, p.shortTermInvestments),
            format: 'compact',
          },
          {
            label: 'Net debt / EBITDA',
            formula: 'Net debt ÷ EBITDA',
            value: (p) =>
              netDebtToEbitda(
                netDebt(p.totalDebt, p.cashAndEquivalents, p.shortTermInvestments),
                p.ebitda,
              ),
            format: 'multiple',
            teach: 'netDebtEbitda',
          },
          {
            label: 'Total equity',
            line: 'totalEquity',
            value: (p) => p.totalEquity,
            format: 'compact',
          },
          {
            label: 'Return on equity',
            formula: 'Net income ÷ total equity',
            value: (p) => roe(p.netIncome, p.totalEquity),
            format: 'percent',
          },
        ],
      },
    ]

    const renderValue = (row: RowSpec, period: FinancialPeriod, index: number): HTMLElement => {
      // Revenue growth needs the prior column, so it is handled specially.
      let value: number | null | undefined
      if (row.label === 'Revenue growth') {
        const prior = columns[index - 1]
        value =
          prior && period.period.type === prior.period.type
            ? growth(period.revenue, prior.revenue)
            : null
      } else {
        value = row.value(period)
      }

      let text: string
      switch (row.format) {
        case 'percent':
          text = value === null || value === undefined ? EMPTY : `${value.toFixed(1)}%`
          break
        case 'eps':
          text = value === null || value === undefined ? EMPTY : fmtPrice(value, { decimals: 2 })
          break
        case 'shares':
          text = fmtCompact(value, { decimals: 2 })
          break
        case 'multiple':
          text = fmtMultiple(value)
          break
        default:
          text = fmtCompact(value)
      }

      const isNegative = typeof value === 'number' && value < 0
      return h('td', { class: `cell-num num${isNegative ? ' down' : ''}`, text })
    }

    /**
     * Why a row is marked as a calculation, or null if it is a filed figure.
     *
     * Two ways a row earns the mark. A ratio or a growth rate is always our
     * arithmetic — nobody files a gross margin. A statement line earns it when
     * the provider had to derive it: a filer may report gross profit or leave
     * it to be inferred, and nobody reports free cash flow at all, because it
     * is not a GAAP measure.
     */
    const derivationOf = (row: RowSpec): string | null => {
      if (row.formula) return `${row.formula}. Calculated by LES | Markets.`
      if (!row.line) return null
      // The trailing column is excluded: every line in it is arithmetic by
      // construction, which its own header says. Including it would mark every
      // row in the table and the mark would stop meaning anything.
      const derived = columns.some(
        (period) =>
          period.period.type !== 'ttm' && period.basis?.[row.line as FinancialLine] === 'derived',
      )
      return derived
        ? 'Calculated by LES | Markets from the reported lines, not a figure the filer reported.'
        : null
    }

    return h(
      'div',
      { class: 'financials' },
      h(
        'div',
        { class: 'financials-toolbar' },
        segmented<PeriodView>(
          ['annual', 'quarterly'],
          () => periodView(),
          (v) => periodView.set(v),
          {
            labels: { annual: 'Annual', quarterly: 'Quarterly' },
            ariaLabel: 'Period type',
          },
        ),
        h(
          'span',
          { class: 'meta' },
          h('span', {
            text: 'Reporting currency. Balance-sheet lines are point-in-time. ',
          }),
          h('span', { class: 'calc-mark', text: 'ƒ' }),
          h('span', {
            text: ' marks a figure calculated by LES | Markets, not one the filer reported.',
          }),
        ),
      ),
      h(
        'div',
        { class: 'table-scroll' },
        h(
          'table',
          { class: 'data-table is-financial' },
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', { class: 'label col-line', text: 'Line item' }),
              ...columns.map((c) =>
                h('th', {
                  class: `label is-num${c.period.type === 'ttm' ? ' is-ttm' : ''}`,
                  text: c.period.label,
                  // The trailing column is a calculation; its header carries the
                  // arithmetic that produced it.
                  ...(c.period.type === 'ttm' && c.provenance.formula
                    ? { attr: { title: `Calculated: ${c.provenance.formula}` } }
                    : {}),
                }),
              ),
            ),
          ),
          ...groups.map((group) =>
            h(
              'tbody',
              { class: 'financial-group' },
              h(
                'tr',
                { class: 'group-row' },
                h(
                  'td',
                  { attr: { colspan: columns.length + 1 } },
                  h('span', { class: 'label', text: group.title }),
                ),
              ),
              ...group.rows.map((row) => {
                const derivation = derivationOf(row)
                return h(
                  'tr',
                  {
                    class: `data-row${row.emphasis ? ' is-emphasis' : ''}${row.indent ? ' is-indent' : ''}`,
                  },
                  h(
                    'td',
                    { class: 'cell-line' },
                    h('span', { text: row.label }),
                    derivation
                      ? h('abbr', {
                          class: 'calc-mark',
                          text: 'ƒ',
                          title: derivation,
                          aria: { label: `Calculated: ${derivation}` },
                        })
                      : null,
                    row.teach ? teachButton(row.teach) : null,
                  ),
                  ...columns.map((period, index) => renderValue(row, period, index)),
                )
              }),
            ),
          ),
        ),
      ),
    )
  }

  // --- Valuation -------------------------------------------------------------

  const valuation = (fundamentals: CompanyFundamentals): HTMLElement => {
    const annual = fundamentals.periods.filter((p) => p.period.type === 'annual')
    const ttm = fundamentals.ttm
    const first = annual[0]
    const last = annual[annual.length - 1]
    const years = annual.length - 1

    const growthRow = (
      label: string,
      pick: (p: FinancialPeriod) => number | undefined,
    ): HTMLElement => {
      const rate = first && last ? cagr(pick(first), pick(last), years) : null
      const threeFrom = annual[annual.length - 4]
      const three = threeFrom && last ? cagr(pick(threeFrom), pick(last), 3) : null
      return h(
        'tr',
        { class: 'data-row' },
        h('td', { class: 'cell-line', text: label }),
        h('td', {
          class: `cell-num num ${direction(three)}`,
          text: three === null ? EMPTY : `${three.toFixed(1)}%`,
        }),
        h('td', {
          class: `cell-num num ${direction(rate)}`,
          text: rate === null ? EMPTY : `${rate.toFixed(1)}%`,
        }),
      )
    }

    const v = fundamentals.valuation
    const multiples: Array<[string, number | undefined, string]> = [
      ['P/E (TTM)', v.peTrailing, fmtMultiple(v.peTrailing)],
      ['Forward P/E', v.peForward, fmtMultiple(v.peForward)],
      ['EV / EBITDA', v.evEbitda, fmtMultiple(v.evEbitda)],
      ['EV / Revenue', v.evRevenue, fmtMultiple(v.evRevenue)],
      ['Price / book', v.priceToBook, fmtMultiple(v.priceToBook)],
      ['FCF yield', v.fcfYield, v.fcfYield !== undefined ? `${v.fcfYield.toFixed(2)}%` : EMPTY],
    ]
    // Every multiple on this panel is a ratio of a price to a reported figure.
    // When no price source is configured they are all absent, and a grid of six
    // em-dashes tells the reader nothing about why.
    const noMultiples = multiples.every(([, value]) => value === undefined)

    return h(
      'div',
      { class: 'valuation' },
      panel(
        { title: 'Current multiples', className: 'panel-sub' },
        noMultiples
          ? emptyState({
              title: 'No multiples available',
              detail:
                v.provenance.note ??
                'Valuation multiples need a share price, and no price source is configured.',
              compact: true,
            })
          : h(
              'div',
              { class: 'snap-grid' },
              ...multiples.map(([label, , text]) =>
                h(
                  'div',
                  { class: 'snap-metric' },
                  h('span', { class: 'snap-metric-label label', text: label }),
                  h('span', { class: 'snap-metric-value num', text }),
                ),
              ),
            ),
      ),

      panel(
        {
          title: 'Compound growth',
          className: 'panel-sub',
          meta: h('span', {
            class: 'meta',
            text: 'Calculated from reported annual periods. A CAGR from a negative or zero base is not meaningful and is omitted.',
          }),
        },
        h(
          'table',
          { class: 'data-table' },
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', { class: 'label', text: 'Metric' }),
              h('th', { class: 'label is-num', text: '3-year' }),
              h('th', { class: 'label is-num', text: `${years}-year` }),
            ),
          ),
          h(
            'tbody',
            {},
            growthRow('Revenue', (p) => p.revenue),
            growthRow('Gross profit', (p) => p.grossProfit),
            growthRow('Operating income', (p) => p.operatingIncome),
            growthRow('Net income', (p) => p.netIncome),
            growthRow('Free cash flow', (p) => p.freeCashFlow),
            growthRow('Diluted shares', (p) => p.sharesDiluted),
          ),
        ),
      ),

      ttm
        ? panel(
            { title: 'Capital returns', className: 'panel-sub' },
            h(
              'div',
              { class: 'snap-grid' },
              stat(
                'Dividends paid (TTM)',
                h('span', { class: 'num', text: fmtCompact(Math.abs(ttm.dividendsPaid ?? 0)) }),
              ),
              stat(
                'Repurchases (TTM)',
                h('span', { class: 'num', text: fmtCompact(Math.abs(ttm.shareRepurchases ?? 0)) }),
              ),
              stat(
                'Share count change',
                h('span', {
                  class: 'num',
                  text: (() => {
                    const prior = annual[annual.length - 2]
                    const g = prior ? growth(ttm.sharesDiluted, prior.sharesDiluted) : null
                    return g === null ? EMPTY : `${g.toFixed(2)}%`
                  })(),
                }),
              ),
            ),
          )
        : null,

      h('p', {
        class: 'valuation-note prose',
        text: 'Valuation against the company’s own history, and against peers, is Phase 2. The comparison engine and the metric definitions it will use are implemented and tested; what is missing is the historical multiple series to compare against.',
      }),
    )
  }

  // --- Quality of earnings ---------------------------------------------------

  const quality = (fundamentals: CompanyFundamentals): HTMLElement => {
    const annual = fundamentals.periods.filter((p) => p.period.type === 'annual')
    const assessment = assessQualityOfEarnings(upper, annual)
    if (!assessment) {
      return emptyState({
        title: 'Not enough history',
        detail: 'At least one reported period is required.',
      })
    }

    const bridgeRow = (label: string, value: number | null, cls = ''): HTMLElement =>
      h(
        'div',
        { class: 'qoe-bridge-item' },
        h('span', { class: 'label', text: label }),
        h('span', {
          class: `qoe-bridge-value num ${cls}`,
          text: value === null ? EMPTY : fmtCompact(value),
        }),
      )

    const signalRow = (signal: QualitySignal): HTMLElement =>
      h(
        'article',
        { class: `qoe-signal is-${signal.severity}` },
        h(
          'div',
          { class: 'qoe-signal-head' },
          h('span', { class: `qoe-severity is-${signal.severity}`, text: signal.severity }),
          h('h4', { class: 'qoe-signal-title', text: signal.title }),
        ),
        h('p', { class: 'qoe-signal-detail prose', text: signal.detail }),
        h('code', { class: 'qoe-evidence mono', text: signal.evidence }),
        signal.followUp
          ? h('p', { class: 'qoe-followup meta', text: `Next: ${signal.followUp}` })
          : null,
      )

    return h(
      'div',
      { class: 'qoe' },
      h(
        'div',
        { class: 'qoe-summary' },
        h(
          'div',
          { class: 'qoe-bridge' },
          h(
            'div',
            { class: 'section-label' },
            h('span', { class: 'label', text: `Earnings to cash — ${assessment.periodLabel}` }),
            // Net income and operating cash flow are reported lines; free cash
            // flow and all three ratios are ours. Saying so here covers the
            // whole panel without putting a mark on every figure in it.
            h('span', {
              class: 'meta',
              text: 'Net income and operating cash flow as reported; free cash flow and the ratios calculated from them',
            }),
          ),
          h(
            'div',
            { class: 'qoe-bridge-items' },
            bridgeRow('Net income', assessment.bridge.netIncome),
            h('span', { class: 'qoe-bridge-arrow' }, icon('chevron', { size: 12 })),
            bridgeRow('Operating cash flow', assessment.bridge.operatingCashFlow),
            h('span', { class: 'qoe-bridge-arrow' }, icon('chevron', { size: 12 })),
            bridgeRow('Free cash flow', assessment.bridge.freeCashFlow),
          ),
          h(
            'div',
            { class: 'qoe-ratios' },
            h(
              'div',
              { class: 'qoe-ratio' },
              h('span', { class: 'label', text: 'Cash conversion' }),
              h('span', {
                class: `num ${(assessment.bridge.cashConversionPct ?? 100) >= 90 ? 'up' : 'down'}`,
                text:
                  assessment.bridge.cashConversionPct === null
                    ? EMPTY
                    : `${assessment.bridge.cashConversionPct.toFixed(0)}%`,
              }),
            ),
            h(
              'div',
              { class: 'qoe-ratio' },
              h('span', { class: 'label', text: 'FCF conversion' }),
              h('span', {
                class: 'num',
                text:
                  assessment.bridge.fcfConversionPct === null
                    ? EMPTY
                    : `${assessment.bridge.fcfConversionPct.toFixed(0)}%`,
              }),
            ),
            h(
              'div',
              { class: 'qoe-ratio' },
              h(
                'span',
                { class: 'label' },
                h('span', { text: 'Accrual ratio' }),
                teachButton('accrualRatio'),
              ),
              h('span', {
                class: `num ${(assessment.bridge.accrualRatioPct ?? 0) > 5 ? 'down' : 'up'}`,
                // fmtRatio so the minus is the typographic one used everywhere
                // else on this screen, rather than a hyphen.
                text:
                  assessment.bridge.accrualRatioPct === null
                    ? EMPTY
                    : `${fmtRatio(assessment.bridge.accrualRatioPct, { decimals: 1 })}%`,
              }),
            ),
          ),
        ),
      ),

      h(
        'div',
        { class: 'qoe-signals' },
        h(
          'div',
          { class: 'section-label' },
          h('span', { class: 'label', text: 'Observations' }),
          h('span', {
            class: 'meta',
            text: `${assessment.coverage.ran} of ${assessment.coverage.total} checks ran on the available data`,
          }),
        ),
        assessment.signals.length === 0
          ? emptyState({
              title: 'Nothing flagged',
              detail:
                'Every check that could run on this data came back within its conventional threshold. That is not a clean bill of health — it means nothing in these specific tests warranted attention.',
              compact: true,
            })
          : h('div', { class: 'qoe-signal-list' }, ...assessment.signals.map(signalRow)),
      ),

      h('p', {
        class: 'qoe-disclaimer meta',
        text: 'These are observations with their arithmetic attached, not conclusions. Each threshold is a stated convention. A flag means read the filing; it does not mean anything is wrong.',
      }),
    )
  }

  // --- Filings ---------------------------------------------------------------

  const filingsTab = (): Child => {
    const state = filings.state()
    if (state.data === null && state.status === 'loading') return skeletonRows(8, { height: 20 })
    if (state.data === null) {
      return errorState({
        error: state.error,
        impact: 'Filings are unavailable.',
        onRetry: () => void filings.refresh(),
      })
    }
    if (state.data.length === 0) {
      return emptyState({
        title: 'No filings',
        detail: 'The configured filings provider returned nothing for this company.',
      })
    }

    const row = (filing: Filing): HTMLElement => {
      const cells = [
        h('span', {
          class: `filing-form is-${filing.form.replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
          text: filing.form,
        }),
        h('span', { class: 'filing-description truncate', text: filing.description ?? '' }),
        h('span', {
          class: 'filing-period num meta',
          text: filing.periodOfReport ? fmtDate(filing.periodOfReport, true) : '',
        }),
        h('span', { class: 'filing-date num', text: fmtDate(filing.filedAt, true) }),
        provenanceChip(filing.provenance, { compact: true }),
      ]
      return filing.primaryDocumentUrl
        ? h(
            'a',
            {
              class: 'filing-row is-link',
              attr: {
                href: filing.primaryDocumentUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
              },
              data: { external: '' },
            },
            ...cells,
            icon('external', { size: 12 }),
          )
        : h('div', { class: 'filing-row' }, ...cells)
    }

    return h(
      'div',
      { class: 'filings' },
      h('div', { class: 'filing-list' }, ...state.data.map(row)),
      h('p', {
        class: 'meta filings-note',
        text: 'Filing search, section navigation, grounded summaries and diffing against the prior filing are Phase 3. Document text will only ever be summarised from retrieved content — the AI layer is not permitted to assert filing language it has not been given.',
      }),
    )
  }

  // --- Composition -----------------------------------------------------------

  return h(
    'div',
    { class: 'view view-company' },

    // Identity, price, key statistics, the chart and the section tabs are one
    // designed header on one sheet of material — not five controls that happen
    // to be stacked. The tabs close the sheet; everything below them is the
    // section the reader chose.
    h(
      'div',
      { class: 'company-header' },
      () => header(),

      h(
        'div',
        { class: 'company-chart' },
        chartPanel({ symbol: upper, title: upper, bare: true, defaultTimeframe: '1Y' }),
      ),

      h(
        'div',
        { class: 'tabs is-underlined', role: 'tablist', aria: { label: 'Company sections' } },
        ...TABS.map((item) =>
          h('button', {
            class: () => `tab${tab() === item.id ? ' is-selected' : ''}`,
            attr: { type: 'button', role: 'tab' },
            aria: { selected: () => String(tab() === item.id) },
            text: item.label,
            on: { click: () => tab.set(item.id) },
          }),
        ),
      ),
    ),

    h('div', { class: 'company-tabpanel' }, () => {
      const state = resource.state()

      if (tab() === 'news') return newsPanel({ limit: 12, symbols: [upper] })

      if (state.data === null && state.status === 'loading') return skeletonRows(10, { height: 20 })
      if (state.data === null) {
        return errorState({
          error: state.error,
          impact: `Company data for ${upper} could not be loaded.`,
          onRetry: () => void resource.refresh(),
        })
      }

      switch (tab()) {
        case 'snapshot':
          return snapshot(state.data)
        case 'financials':
          return financials(state.data.fundamentals)
        case 'valuation':
          return valuation(state.data.fundamentals)
        case 'quality':
          return quality(state.data.fundamentals)
        case 'filings':
          return filingsTab()
        default:
          return null
      }
    }),
  )
}
