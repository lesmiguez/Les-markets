/**
 * Compare.
 *
 * Two companies, side by side, on the same reported basis.
 *
 * ## What this is built from, and what it deliberately is not
 *
 * Nothing here is a second fundamentals engine. Every figure comes from the
 * same two calls Company Intelligence makes — `api.company.fundamentals` for
 * the filed statements and `api.market.quotes` for the price — and every metric
 * is an existing pure function from `src/calc/metrics.ts`. If a number is wrong
 * here it is wrong on the company page too, which is the property that makes a
 * comparison screen trustworthy: there is one arithmetic, not two.
 *
 * ## The rule that decides what a row shows
 *
 * A comparison is only a comparison when both sides are present. A row where
 * one company reports a figure and the other does not is not a narrow win for
 * the first — it is an absence, and rendering it as a contest would invent a
 * result. So each row resolves independently for both companies and is marked
 * *not comparable* unless both resolved. The individual values still show,
 * because they are true; only the comparison is withheld.
 *
 * ## Why the valuation multiples are empty
 *
 * P/E, EV/EBITDA, EV/Revenue, FCF yield and price-to-book need a share price
 * joined to a filed figure, and this build has no such join — the SEC adapter
 * reads filings, which contain no share price, and nothing pairs a quote with a
 * share count as of a date. They are unavailable on the company page for the
 * same reason and are unavailable here, rather than being computed from a
 * number that would be neither reported nor synthetic.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { api } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import { fmtCompact, fmtMultiple, fmtPrice } from '../core/format.ts'
import { provenanceChip } from '../components/provenance.ts'
import { errorState, skeletonRows } from '../components/states.ts'
import {
  effectiveTaxRate,
  fcfMargin,
  freeCashFlow,
  interestCoverage,
  investedCapital,
  netDebt,
  netDebtToEbitda,
  nopat,
  roa,
  roe,
  roic,
} from '../calc/metrics.ts'
import type { CompanyFundamentals, FinancialPeriod, Quote } from '../domain/types.ts'

/** A sensible opening pair: two industrials that genuinely invite comparison. */
const DEFAULT_PAIR: readonly [string, string] = ['CAT', 'DE']

interface Side {
  symbol: string
  quote: Quote | null
  fundamentals: CompanyFundamentals | null
  error: string | null
}

/**
 * One comparison row.
 *
 * `higherIsBetter` drives nothing but the mark on the stronger side. It is
 * absent where the question has no answer — revenue is not better for being
 * larger, and leverage is not better for being lower in every business.
 */
interface Row {
  key: string
  label: string
  /** Resolves to null when the filing does not support the metric. */
  value: (f: FinancialPeriod | undefined, q: Quote | null) => number | null
  format: (v: number) => string
  higherIsBetter?: boolean
  hint?: string
}

const pct = (v: number): string => `${v.toFixed(1)}%`
const times = (v: number): string => `${v.toFixed(2)}x`

const ROWS: readonly Row[] = [
  // --- Scale ---------------------------------------------------------------
  {
    key: 'revenue',
    label: 'Revenue (TTM)',
    value: (f) => f?.revenue ?? null,
    format: (v) => fmtCompact(v),
    hint: 'Trailing twelve months, as filed.',
  },
  {
    key: 'grossMargin',
    label: 'Gross margin',
    value: (f) =>
      f?.grossProfit !== undefined && f?.revenue ? (f.grossProfit / f.revenue) * 100 : null,
    format: pct,
    higherIsBetter: true,
  },
  {
    key: 'operatingMargin',
    label: 'Operating margin',
    value: (f) =>
      f?.operatingIncome !== undefined && f?.revenue ? (f.operatingIncome / f.revenue) * 100 : null,
    format: pct,
    higherIsBetter: true,
  },
  {
    key: 'netMargin',
    label: 'Net margin',
    value: (f) => (f?.netIncome !== undefined && f?.revenue ? (f.netIncome / f.revenue) * 100 : null),
    format: pct,
    higherIsBetter: true,
  },
  {
    key: 'fcfMargin',
    label: 'FCF margin',
    value: (f) =>
      f ? fcfMargin(freeCashFlow(f.operatingCashFlow, f.capitalExpenditures), f.revenue) : null,
    format: pct,
    higherIsBetter: true,
    hint: 'Free cash flow ÷ revenue. Operating cash flow − capital expenditure.',
  },

  // --- Returns -------------------------------------------------------------
  {
    key: 'roic',
    label: 'ROIC',
    value: (f) =>
      f
        ? roic(
            nopat(f.operatingIncome, effectiveTaxRate(f.taxExpense, f.pretaxIncome)),
            investedCapital(f.totalDebt, f.totalEquity, f.cashAndEquivalents),
          )
        : null,
    format: pct,
    higherIsBetter: true,
    hint: 'NOPAT ÷ invested capital (total debt + equity − cash).',
  },
  { key: 'roe', label: 'ROE', value: (f) => (f ? roe(f.netIncome, f.totalEquity) : null), format: pct, higherIsBetter: true },
  { key: 'roa', label: 'ROA', value: (f) => (f ? roa(f.netIncome, f.totalAssets) : null), format: pct, higherIsBetter: true },

  // --- Balance sheet -------------------------------------------------------
  {
    key: 'ebitda',
    label: 'EBITDA (TTM)',
    value: (f) => f?.ebitda ?? null,
    format: (v) => fmtCompact(v),
    hint: 'Operating income + depreciation and amortisation. Calculated — no filer reports it.',
  },
  {
    key: 'netDebtEbitda',
    label: 'Net debt / EBITDA',
    value: (f) =>
      f ? netDebtToEbitda(netDebt(f.totalDebt, f.cashAndEquivalents, f.shortTermInvestments), f.ebitda) : null,
    format: times,
    higherIsBetter: false,
  },
  {
    key: 'interestCover',
    label: 'Interest coverage',
    value: (f) => (f ? interestCoverage(f.operatingIncome, f.interestExpense) : null),
    format: times,
    higherIsBetter: true,
  },
  {
    key: 'fcf',
    label: 'Free cash flow (TTM)',
    value: (f) => (f ? freeCashFlow(f.operatingCashFlow, f.capitalExpenditures) : null),
    format: (v) => fmtCompact(v),
    higherIsBetter: true,
  },

  // --- Price ---------------------------------------------------------------
  {
    key: 'last',
    label: 'Last price',
    value: (_f, q) => q?.last ?? null,
    format: (v) => fmtPrice(v),
    hint: 'The current quote. Its own source is on the chip above this column.',
  },
]

/**
 * Valuation rows are declared separately because they share one reason for
 * being empty, and stating it once beneath them is more honest than a dash
 * repeated five times with no explanation.
 */
interface ValuationRow {
  key: string
  label: string
  read: (f: CompanyFundamentals | null) => number | undefined
  format: (v: number) => string
}

const VALUATION_ROWS: readonly ValuationRow[] = [
  { key: 'marketCap', label: 'Market cap', read: (f) => f?.valuation.marketCap, format: (v) => fmtCompact(v) },
  { key: 'pe', label: 'P/E (TTM)', read: (f) => f?.valuation.peTrailing, format: (v) => fmtMultiple(v) },
  { key: 'evEbitda', label: 'EV / EBITDA', read: (f) => f?.valuation.evEbitda, format: (v) => fmtMultiple(v) },
  { key: 'evRevenue', label: 'EV / Revenue', read: (f) => f?.valuation.evRevenue, format: (v) => fmtMultiple(v) },
  { key: 'fcfYield', label: 'FCF yield', read: (f) => f?.valuation.fcfYield, format: pct },
]

export function compareView(initial?: { a?: string; b?: string }): HTMLElement {
  const left = signal((initial?.a ?? DEFAULT_PAIR[0]).toUpperCase())
  const right = signal((initial?.b ?? DEFAULT_PAIR[1]).toUpperCase())

  const load = async (symbol: string, abort: AbortSignal): Promise<Side> => {
    try {
      const [quotes, fundamentals] = await Promise.all([
        api.market.quotes([symbol], abort).catch(() => [] as Quote[]),
        api.company.fundamentals(symbol, abort),
      ])
      return { symbol, quote: quotes[0] ?? null, fundamentals, error: null }
    } catch (err) {
      return {
        symbol,
        quote: null,
        fundamentals: null,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  const resource = createResource(
    async (abort): Promise<[Side, Side]> =>
      Promise.all([load(left(), abort), load(right(), abort)]) as Promise<[Side, Side]>,
    { staleMs: 300_000, label: 'Comparison' },
  )
  onCleanup(resource.dispose)

  const setSide = (which: 'a' | 'b', raw: string): void => {
    const next = raw.trim().toUpperCase()
    if (!next) return
    ;(which === 'a' ? left : right).set(next)
    void resource.refresh()
  }

  // --- Controls --------------------------------------------------------------

  const symbolInput = (which: 'a' | 'b', current: () => string): HTMLElement =>
    h('input', {
      class: 'compare-input',
      attr: {
        type: 'text',
        value: current(),
        spellcheck: 'false',
        autocapitalize: 'characters',
        'aria-label': which === 'a' ? 'First company' : 'Second company',
        placeholder: 'Ticker',
      },
      on: {
        change: (ev: Event) => setSide(which, (ev.target as HTMLInputElement).value),
        keydown: (ev: Event) => {
          if ((ev as KeyboardEvent).key === 'Enter') {
            setSide(which, (ev.target as HTMLInputElement).value)
          }
        },
      },
    })

  /** Suggestions drawn from what the reader already follows, never invented. */
  const suggestions = (): HTMLElement | null => {
    const followed = [...new Set(store.snapshot().watchlists.flatMap((w) => w.entries.map((e) => e.symbol)))]
    if (followed.length < 2) return null
    return h(
      'div',
      { class: 'compare-suggestions' },
      h('span', { class: 'label', text: 'From your watchlists' }),
      ...followed.slice(0, 8).map((symbol) =>
        h('button', {
          class: 'compare-suggestion',
          attr: { type: 'button' },
          text: symbol,
          on: { click: () => setSide(left() === symbol ? 'b' : 'a', symbol) },
        }),
      ),
    )
  }

  // --- The table -------------------------------------------------------------

  const headerCell = (side: Side): HTMLElement =>
    h(
      'th',
      { class: 'compare-head-cell' },
      h('span', { class: 'compare-head-symbol', text: side.symbol }),
      h('span', {
        class: 'compare-head-name truncate',
        text: side.fundamentals?.profile.instrument.name ?? (side.error ? 'Unavailable' : '—'),
      }),
      h(
        'span',
        { class: 'compare-head-chips' },
        side.fundamentals ? provenanceChip(side.fundamentals.provenance, { compact: true }) : null,
        side.quote ? provenanceChip(side.quote.provenance, { compact: true }) : null,
      ),
    )

  const dataRow = (row: Row, a: Side, b: Side): HTMLElement => {
    const va = row.value(a.fundamentals?.ttm, a.quote)
    const vb = row.value(b.fundamentals?.ttm, b.quote)
    // Both sides, or no contest. A one-sided row is an absence, not a winner.
    const comparable = va !== null && vb !== null && row.higherIsBetter !== undefined
    const aWins = comparable && (row.higherIsBetter ? (va as number) > (vb as number) : (va as number) < (vb as number))
    const bWins = comparable && (row.higherIsBetter ? (vb as number) > (va as number) : (vb as number) < (va as number))

    const cell = (v: number | null, wins: boolean): HTMLElement =>
      h('td', { class: `compare-cell num${wins ? ' is-stronger' : ''}${v === null ? ' is-absent' : ''}` },
        h('span', { text: v === null ? '—' : row.format(v) }))

    return h(
      'tr',
      { class: 'compare-row', ...(row.hint ? { title: row.hint } : {}) },
      h('th', { class: 'compare-metric', attr: { scope: 'row' } }, h('span', { text: row.label })),
      cell(va, aWins),
      cell(vb, bWins),
    )
  }

  const valuationRow = (row: ValuationRow, a: Side, b: Side): HTMLElement => {
    const cell = (v: number | undefined): HTMLElement =>
      h('td', { class: `compare-cell num${v === undefined ? ' is-absent' : ''}` },
        h('span', { text: v === undefined ? '—' : row.format(v) }))
    return h(
      'tr',
      { class: 'compare-row' },
      h('th', { class: 'compare-metric', attr: { scope: 'row' } }, h('span', { text: row.label })),
      cell(row.read(a.fundamentals)),
      cell(row.read(b.fundamentals)),
    )
  }

  const table = (a: Side, b: Side): HTMLElement =>
    h(
      'div',
      { class: 'table-scroll' },
      h(
        'table',
        { class: 'data-table is-compare' },
        h('thead', {}, h('tr', {}, h('th', { class: 'compare-metric-head label', text: 'Metric' }), headerCell(a), headerCell(b))),
        h('tbody', {}, ...ROWS.map((row) => dataRow(row, a, b))),
        h(
          'tbody',
          { class: 'compare-valuation' },
          h(
            'tr',
            { class: 'compare-section' },
            h('th', { attr: { colspan: '3', scope: 'colgroup' }, class: 'label' }, h('span', { text: 'Valuation' })),
          ),
          ...VALUATION_ROWS.map((row) => valuationRow(row, a, b)),
        ),
      ),
    )

  const body = (): HTMLElement => {
    const state = resource.state()
    if (state.data === null && state.status === 'loading') return h('div', {}, skeletonRows(8, { height: 32 }))
    if (state.data === null) {
      return errorState({
        error: state.error,
        impact: 'The comparison could not be loaded.',
        onRetry: () => void resource.refresh(),
      })
    }

    const [a, b] = state.data
    const failed = [a, b].filter((s) => s.fundamentals === null)

    return h(
      'div',
      { class: 'compare-body' },
      failed.length > 0
        ? h(
            'p',
            { class: 'compare-note' },
            h('span', {
              text: `No filed fundamentals for ${failed.map((s) => s.symbol).join(' and ')}. ${
                failed.length === 2 ? 'Neither column' : 'That column'
              } is empty rather than estimated.`,
            }),
          )
        : null,
      table(a, b),
      h(
        'p',
        { class: 'compare-note' },
        h('span', {
          text:
            'Valuation multiples need a share price joined to a filed figure, which this build does not do. ' +
            'They are unavailable here for the same reason they are unavailable on a company page, rather than ' +
            'computed from a price that would be neither reported nor synthetic.',
        }),
      ),
      h(
        'p',
        { class: 'compare-note' },
        h('span', {
          text:
            'A row shows a stronger side only when both companies report the figure. Where one does not, both ' +
            'values still show and no comparison is drawn.',
        }),
      ),
    )
  }

  return h(
    'div',
    { class: 'view view-compare' },
    h(
      'div',
      { class: 'view-head' },
      h(
        'div',
        { class: 'view-head-titles' },
        h('span', { class: 'label', text: 'Compare' }),
        h('h1', { class: 'view-title', text: () => `${left()} vs ${right()}` }),
        h('p', {
          class: 'view-blurb',
          text: 'Filed fundamentals side by side, on the same trailing-twelve-month basis.',
        }),
      ),
      h(
        'div',
        { class: 'compare-controls' },
        () => symbolInput('a', left),
        h('span', { class: 'compare-versus', text: 'vs' }),
        () => symbolInput('b', right),
      ),
    ),
    h('div', { class: 'compare-layout' }, () => suggestions(), () => body()),
  )
}
