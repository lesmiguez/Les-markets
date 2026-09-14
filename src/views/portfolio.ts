/**
 * Portfolio.
 *
 * Positions, summary and allocation, from two sources that are kept visibly
 * apart: **lots you entered**, and **holdings imported from an institution**.
 *
 * They are not the same kind of fact and the view never pretends otherwise. A
 * lot is a purchase with a date, which makes gain-since-purchase exact. An
 * imported holding carries a position-level cost basis with no dates, because
 * that is all a positions export contains — see `calc/accountPositions.ts` for
 * why no synthetic lot is manufactured to paper over the difference.
 *
 * Every row therefore carries two attributions, never merged:
 *
 *   Ownership — where the holding came from.   FIDELITY · IMPORTED
 *   Price     — where the mark came from.      LIVE · IEX
 *
 * The first is as of the day the file was produced. The second may be seconds
 * old. A single label would lose one of them, and the one it would lose is the
 * one that says "these share counts are a week out of date".
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { direction, fmtMoney, fmtMoneyCompact, fmtPct, fmtPrice } from '../core/format.ts'
import { allocate, buildPositions } from '../calc/portfolio.ts'
import {
  allocationBucket,
  buildAccountPositions,
  fundShare,
  pricingSymbols,
  type AccountPosition,
  type AllocationBasis,
  type ValueBasis,
} from '../calc/accountPositions.ts'
import { markConsistency, observationNote, subLabel } from '../components/instrument.ts'
import { importAge, ownershipChip } from '../components/ownership.ts'
import { provenanceChip } from '../components/provenance.ts'
import type { AllocationSlice, Instrument, Position, Quote } from '../domain/types.ts'
import type {
  AccountType,
  HoldingClass,
  HoldingProvenance,
  TaxTreatment,
} from '../accounts/types.ts'
import { classifyHolding, identify } from '../accounts/classify.ts'
import { api } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import { panel, segmented } from '../components/panel.ts'
import { emptyState, errorState, skeletonRows } from '../components/states.ts'
import { icon } from '../shell/icons.ts'
import type { AppCapabilities } from '../shell/capabilities.ts'

type AllocationView = AllocationBasis

/** `all`, `manual`, or an account id. */
type Scope = string
const ALL: Scope = 'all'
const MANUAL: Scope = 'manual'

/**
 * One line of the positions table, from either source.
 *
 * A view-level shape rather than a domain one. Lots and imported holdings stay
 * distinct all the way down to here; this is the last moment before pixels, and
 * flattening them any earlier would lose the distinction in the data.
 */
interface Row {
  key: string
  accountId: Scope
  accountLabel: string
  symbol?: string
  name: string
  kind: string
  quantity?: number
  /** Per unit, for a lot. Position total, for an import — see `costIsTotal`. */
  cost?: number
  costIsTotal: boolean
  price?: number
  value?: number
  valueBasis: ValueBasis
  dayChange?: number
  gainLoss?: number
  gainLossPct?: number
  weight: number
  /** What kind of thing this is. Drives the asset-class allocation. */
  holdingClass: HoldingClass
  /** Absent for a hand-entered lot, which has no institution behind it. */
  ownership?: HoldingProvenance
  quote?: Quote
  priceNote?: string
  sector?: string
  industry?: string
}

const KIND_LABEL: Partial<Record<HoldingClass, string>> = {
  equity: 'Equity',
  etf: 'ETF',
  mutual_fund: 'Fund',
  money_market: 'Money mkt',
  cash: 'Cash',
  unclassified: 'Unresolved',
}

export function portfolioView(capabilities: AppCapabilities = {}): HTMLElement {
  const canImport = capabilities.accountImport !== undefined
  const adding = signal(false)
  // Sector is the right default for a book of individual companies and the
  // wrong one for a book of funds, where it reads 100% unclassified and teaches
  // the reader that the panel is broken. So the default follows the data.
  const allocationView = signal<AllocationView>('assetClass')
  let basisChosen = false
  const scope = signal<Scope>(ALL)
  const draft = { symbol: '', shares: '', cost: '' }

  const lots = (): ReturnType<typeof store.snapshot>['lots'] => store.snapshot().lots
  const imported = (): ReturnType<typeof store.currentHoldings> => store.currentHoldings()

  const symbols = (): string[] => [
    ...new Set([...lots().map((l) => l.symbol.toUpperCase()), ...pricingSymbols(imported())]),
  ]

  const resource = createResource(
    async (abort): Promise<{ quotes: Quote[]; instruments: Instrument[] }> => {
      const list = symbols()
      if (list.length === 0) return { quotes: [], instruments: [] }
      const [quotes, instruments] = await Promise.all([
        api.market.quotes(list, abort),
        api.market.instruments(list, abort),
      ])
      return { quotes, instruments }
    },
    { pollMs: 30_000, staleMs: 120_000, label: 'Portfolio' },
  )
  onCleanup(resource.dispose)

  // --- Rows ------------------------------------------------------------------

  const accountNames = (): Map<string, { name: string; maskedNumber: string }> =>
    new Map(store.accounts().map((a) => [a.id, { name: a.name, maskedNumber: a.maskedNumber }]))

  const rowsFor = (quotes: Map<string, Quote>, instruments: Map<string, Instrument>): Row[] => {
    const names = accountNames()
    const out: Row[] = []

    // Imported holdings, one row per holding per account: the same fund in a
    // taxable account and a Roth is two positions with two tax treatments.
    const accountPositions = buildAccountPositions({
      holdings: imported(),
      accounts: names,
      quotes,
      instruments,
    })
    for (const p of accountPositions) out.push(fromAccountPosition(p))

    // Hand-entered lots, aggregated into positions as they always were.
    const positions = buildPositions({ lots: lots(), quotes, instruments })
    for (const p of positions) out.push(fromLotPosition(p, quotes.get(p.symbol)))

    const scoped = out.filter((r) => scope() === ALL || r.accountId === scope())
    const total = scoped.reduce((acc, r) => acc + (r.value ?? 0), 0)
    if (total > 0) for (const r of scoped) r.weight = ((r.value ?? 0) / total) * 100

    return scoped.sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
  }

  const fromAccountPosition = (p: AccountPosition): Row => ({
    key: `${p.accountId}:${p.symbol ?? p.name}`,
    accountId: p.accountId,
    accountLabel: `${p.accountName} ${p.accountMask}`,
    ...(p.symbol ? { symbol: p.symbol } : {}),
    name: p.name,
    kind: KIND_LABEL[p.holdingClass] ?? p.holdingClass,
    ...(p.quantity !== undefined ? { quantity: p.quantity } : {}),
    ...(p.costBasis !== undefined ? { cost: p.costBasis } : {}),
    costIsTotal: true,
    ...(p.price !== undefined ? { price: p.price } : {}),
    ...(p.value !== undefined ? { value: p.value } : {}),
    valueBasis: p.valueBasis,
    ...(p.dayChange !== undefined ? { dayChange: p.dayChange } : {}),
    ...(p.gainLoss !== undefined ? { gainLoss: p.gainLoss } : {}),
    ...(p.gainLossPct !== undefined ? { gainLossPct: p.gainLossPct } : {}),
    weight: 0,
    holdingClass: p.holdingClass,
    ownership: p.ownership,
    ...(p.priceNote ? { priceNote: p.priceNote } : {}),
    ...(p.sector ? { sector: p.sector } : {}),
    ...(p.industry ? { industry: p.industry } : {}),
  })

  const fromLotPosition = (p: Position, quote: Quote | undefined): Row => ({
    key: `manual:${p.symbol}`,
    accountId: MANUAL,
    accountLabel: 'Entered by hand',
    symbol: p.symbol,
    name: p.name,
    kind: 'Lot',
    quantity: p.shares,
    cost: p.costBasis,
    costIsTotal: false,
    price: p.price,
    value: p.marketValue,
    valueBasis: quote ? 'calculated' : 'none',
    dayChange: p.dayChange,
    gainLoss: p.gainLoss,
    gainLossPct: p.gainLossPct,
    weight: p.weight,
    // A hand-entered lot carries no class, so it is classified from its symbol
    // by the same rules an import uses. One ladder, not two.
    holdingClass: classifyHolding(identify({ symbol: p.symbol }), p.name).holdingClass,
    ...(quote ? { quote } : {}),
    ...(p.sector ? { sector: p.sector } : {}),
    ...(p.industry ? { industry: p.industry } : {}),
  })

  // --- Scope selector --------------------------------------------------------

  const scopeBar = (): HTMLElement | null => {
    const accounts = store.accounts()
    if (accounts.length === 0) return null

    const options: Array<{ id: Scope; label: string }> = [
      { id: ALL, label: 'All accounts' },
      ...accounts.map((a) => ({ id: a.id, label: `${a.name} ${a.maskedNumber}` })),
      ...(lots().length > 0 ? [{ id: MANUAL, label: 'Entered by hand' }] : []),
    ]

    return h(
      'div',
      { class: 'pf-scope', role: 'group', aria: { label: 'Account' } },
      ...options.map((option) =>
        h('button', {
          class: `pf-scope-tab${scope() === option.id ? ' is-active' : ''}`,
          attr: { type: 'button', 'aria-pressed': String(scope() === option.id) },
          text: option.label,
          on: { click: () => scope.set(option.id) },
        }),
      ),
    )
  }

  // --- Summary ---------------------------------------------------------------

  const summaryStrip = (rows: Row[], quotes: readonly Quote[]): HTMLElement => {
    const marked = rows.filter((r) => r.valueBasis === 'calculated')
    const reported = rows.filter((r) => r.valueBasis === 'reported')
    const unvalued = rows.filter((r) => r.valueBasis === 'none')

    const totalValue = rows.reduce((a, r) => a + (r.value ?? 0), 0)
    const reportedValue = reported.reduce((a, r) => a + (r.value ?? 0), 0)
    const dayPnl = rows.reduce((a, r) => a + (r.dayChange ?? 0), 0)
    const totalCost = rows.reduce(
      (a, r) =>
        a + (r.cost === undefined ? 0 : r.costIsTotal ? r.cost : r.cost * (r.quantity ?? 0)),
      0,
    )
    const gain = totalValue - totalCost
    const priorValue = totalValue - dayPnl

    // A portfolio holding both stocks and mutual funds has no single instant it
    // is marked at, and a total printed without saying so implies one.
    const consistency = markConsistency(
      quotes.filter((q) => rows.some((r) => r.symbol === q.symbol)),
    )
    const age = rows.find((r) => r.ownership)?.ownership
    const staleness = age ? importAge(age) : null

    const cell = (label: string, value: string, cls = '', hero = false): HTMLElement =>
      h(
        'div',
        { class: `pf-summary-cell${hero ? ' is-hero' : ''}` },
        h('span', { class: 'label', text: label }),
        h('span', { class: `pf-summary-value num ${cls}`, text: value }),
      )

    return h(
      'div',
      { class: 'pf-summary-block' },
      h(
        'div',
        { class: 'pf-summary-strip' },
        cell('Total value', fmtMoney(totalValue, { decimals: 0 }), '', true),
        cell(
          'Day P&L',
          `${fmtMoney(dayPnl, { signed: true, decimals: 0 })}  ${fmtPct(priorValue > 0 ? (dayPnl / priorValue) * 100 : 0)}`,
          dayPnl >= 0 ? 'up' : 'down',
        ),
        cell(
          'Total gain / loss',
          `${fmtMoney(gain, { signed: true, decimals: 0 })}  ${fmtPct(totalCost > 0 ? (gain / totalCost) * 100 : 0)}`,
          gain >= 0 ? 'up' : 'down',
        ),
        cell('Cost basis', fmtMoney(totalCost, { decimals: 0 })),
        cell('Positions', String(rows.length)),
      ),
      // The honest qualifier on the total. Without it, "Total value" reads as
      // "LES Markets checked all of this", which is only true of the marked part.
      reportedValue > 0 || unvalued.length > 0
        ? h('p', {
            class: 'pf-mark-note',
            text:
              `${fmtMoney(reportedValue, { decimals: 0 })} of this total is the institution's own figure rather than an independent mark` +
              `${marked.length > 0 ? `, across ${reported.length} of ${rows.length} positions` : ''}.` +
              `${unvalued.length > 0 ? ` ${unvalued.length} further ${unvalued.length === 1 ? 'position has' : 'positions have'} no value from either side.` : ''}`,
          })
        : null,
      consistency ? h('p', { class: 'pf-mark-note', text: consistency.note }) : null,
      staleness
        ? h('p', { class: 'pf-mark-note', text: `${staleness}. Prices are current.` })
        : null,
    )
  }

  // --- Tables ----------------------------------------------------------------

  const positionsTable = (rows: Row[]): HTMLElement =>
    h(
      'div',
      { class: 'table-scroll' },
      h(
        'table',
        { class: 'data-table is-positions' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { class: 'label', text: 'Symbol' }),
            scope() === ALL ? h('th', { class: 'label', text: 'Account' }) : null,
            h('th', { class: 'label is-num', text: 'Units' }),
            h('th', { class: 'label is-num', text: 'Cost' }),
            h('th', { class: 'label is-num', text: 'Price' }),
            h('th', { class: 'label is-num', text: 'Value' }),
            h('th', { class: 'label is-num', text: 'Day' }),
            h('th', { class: 'label is-num', text: 'Gain / loss' }),
            h('th', { class: 'label is-num', text: 'Weight' }),
          ),
        ),
        h('tbody', {}, ...rows.map(positionRow)),
      ),
    )

  const positionRow = (r: Row): HTMLElement =>
    h(
      'tr',
      {
        class: `data-row is-${direction(r.gainLossPct ?? 0)}${r.valueBasis === 'none' ? ' is-unvalued' : ''}`,
      },
      h(
        'td',
        { class: 'cell-symbol' },
        r.symbol
          ? h('a', { class: 'ticker', attr: { href: `/company/${r.symbol}` }, text: r.symbol })
          : h('span', { class: 'ticker is-none', text: '—' }),
        h('span', {
          class: 'ticker-sub truncate',
          // An imported row uses the institution's own description. The registry
          // knows `CL` as WTI crude spot, and this row is Colgate-Palmolive.
          text: r.ownership ? r.name : r.symbol ? subLabel(r.symbol, r.name) : r.name,
        }),
        (() => {
          const note = r.quote ? observationNote(r.quote) : null
          return note ? h('span', { class: 'ticker-asof', text: note }) : null
        })(),
        // Both attributions live here rather than in a trailing column: that
        // column sat past the table's scroll edge at every viewport, so the
        // price provenance — the thing the pair exists to show — was never on
        // screen beside the number it describes.
        h(
          'span',
          { class: 'cell-attribution' },
          r.ownership
            ? ownershipChip(r.ownership, { compact: true })
            : h('span', { class: 'own-chip own-manual is-compact', text: 'BY HAND' }),
          r.quote
            ? provenanceChip(r.quote.provenance, { compact: true })
            : h('span', {
                class: 'prov-chip is-compact is-unavailable',
                attr: { title: r.priceNote ?? '' },
                text: 'NO MARK',
              }),
        ),
      ),
      scope() === ALL ? h('td', { class: 'cell-account truncate', text: r.accountLabel }) : null,
      h('td', {
        class: 'cell-num num',
        text:
          r.quantity === undefined
            ? '—'
            : fmtPrice(r.quantity, { decimals: r.quantity % 1 === 0 ? 0 : 3 }),
      }),
      h('td', {
        class: 'cell-num num',
        // A lot's cost is per unit; an import's is the position total. Showing
        // one as the other is a factor-of-hundreds error, so the two are
        // labelled rather than silently formatted the same way.
        text:
          r.cost === undefined
            ? '—'
            : r.costIsTotal
              ? fmtMoney(r.cost, { decimals: 0 })
              : fmtPrice(r.cost),
      }),
      h('td', { class: 'cell-num num', text: r.price === undefined ? '—' : fmtPrice(r.price) }),
      h(
        'td',
        { class: `cell-num num${r.valueBasis === 'reported' ? ' is-reported' : ''}` },
        h('span', { text: r.value === undefined ? '—' : fmtMoney(r.value, { decimals: 0 }) }),
        r.valueBasis === 'reported'
          ? h('span', {
              class: 'value-basis',
              attr: { title: r.priceNote ?? '' },
              text: 'as reported',
            })
          : null,
      ),
      h('td', {
        class: `cell-num num ${direction(r.dayChange ?? 0)}`,
        text:
          r.dayChange === undefined ? '—' : fmtMoney(r.dayChange, { signed: true, decimals: 0 }),
      }),
      h('td', {
        class: `cell-num num ${direction(r.gainLoss ?? 0)}`,
        text:
          r.gainLoss === undefined
            ? '—'
            : `${fmtMoney(r.gainLoss, { signed: true, decimals: 0 })}  ${fmtPct(r.gainLossPct ?? 0)}`,
      }),
      h('td', { class: 'cell-num num', text: `${r.weight.toFixed(1)}%` }),
    )

  const allocationPanel = (rows: Row[]): HTMLElement => {
    // Once the reader picks a basis it is theirs; until then, offer sector only
    // when there is sector data to show.
    if (!basisChosen && rows.some((r) => r.sector) && allocationView() === 'assetClass') {
      allocationView.set('sector')
    }
    const view = allocationView()
    const asPositions: Position[] = rows.map((r) => ({
      symbol: allocationBucket(view, r),
      name: r.name,
      shares: r.quantity ?? 0,
      costBasis: 0,
      price: r.price ?? 0,
      marketValue: r.value ?? 0,
      gainLoss: r.gainLoss ?? 0,
      gainLossPct: r.gainLossPct ?? 0,
      dayChange: r.dayChange ?? 0,
      dayChangePct: 0,
      weight: r.weight,
    }))

    const slices = allocate(
      asPositions,
      (p) => p.symbol,
      (p) => p.symbol,
    )
    const funds = fundShare(rows)

    const row = (slice: AllocationSlice): HTMLElement =>
      h(
        'div',
        { class: 'alloc-row' },
        h('span', { class: 'alloc-row-label truncate', text: slice.label }),
        h(
          'span',
          { class: 'alloc-row-bar' },
          h('span', {
            class: 'alloc-row-fill',
            style: { width: `${slice.weight}%` },
            data: { sector: slice.key },
          }),
        ),
        h('span', { class: 'alloc-row-weight num', text: `${slice.weight.toFixed(1)}%` }),
        h('span', { class: 'alloc-row-value num meta', text: fmtMoneyCompact(slice.value) }),
      )

    return panel(
      {
        title: 'Allocation',
        className: 'panel-allocation',
        actions: segmented<AllocationView>(
          ['assetClass', 'sector', 'industry', 'holding'],
          () => allocationView(),
          (v) => {
            basisChosen = true
            allocationView.set(v)
          },
          {
            labels: {
              assetClass: 'Asset class',
              sector: 'Sector',
              industry: 'Industry',
              holding: 'Holding',
            },
            ariaLabel: 'Allocation basis',
          },
        ),
      },
      h('div', { class: 'alloc-rows' }, ...slices.map(row)),
      // Said once, where the number it qualifies is on screen.
      (view === 'sector' || view === 'industry') && funds > 0
        ? h('p', {
            class: 'alloc-note',
            text:
              `${(funds * 100).toFixed(0)}% of this book is held through funds and ETFs. ` +
              'LES Markets has no look-through data for what they hold, so they are one slice rather ' +
              'than spread across sectors — a split we cannot see would be a split we invented.',
          })
        : null,
    )
  }

  // --- Add-a-lot form --------------------------------------------------------

  const addForm = (): HTMLElement =>
    h(
      'form',
      {
        class: 'lot-form',
        on: {
          submit: (ev: Event) => {
            ev.preventDefault()
            const shares = Number(draft.shares)
            const cost = Number(draft.cost)
            if (!draft.symbol.trim() || !Number.isFinite(shares) || shares === 0) return
            store.addLot({
              symbol: draft.symbol.trim().toUpperCase(),
              shares,
              costBasis: Number.isFinite(cost) ? cost : 0,
              acquiredAt: new Date().toISOString(),
            })
            draft.symbol = ''
            draft.shares = ''
            draft.cost = ''
            adding.set(false)
            void resource.refresh()
          },
        },
      },
      h('input', {
        class: 'lot-input is-symbol',
        attr: { type: 'text', placeholder: 'Ticker', 'aria-label': 'Ticker', autofocus: 'true' },
        on: { input: (ev: Event) => (draft.symbol = (ev.target as HTMLInputElement).value) },
      }),
      h('input', {
        class: 'lot-input num',
        attr: { type: 'number', step: 'any', placeholder: 'Shares', 'aria-label': 'Shares' },
        on: { input: (ev: Event) => (draft.shares = (ev.target as HTMLInputElement).value) },
      }),
      h('input', {
        class: 'lot-input num',
        attr: {
          type: 'number',
          step: 'any',
          placeholder: 'Cost basis',
          'aria-label': 'Cost basis per share',
        },
        on: { input: (ev: Event) => (draft.cost = (ev.target as HTMLInputElement).value) },
      }),
      h('button', { class: 'btn btn-primary btn-sm', attr: { type: 'submit' }, text: 'Add lot' }),
      h('button', {
        class: 'btn btn-ghost btn-sm',
        attr: { type: 'button' },
        text: 'Cancel',
        on: { click: () => adding.set(false) },
      }),
    )

  const headerActions = (): HTMLElement =>
    adding()
      ? addForm()
      : h(
          'div',
          { class: 'pf-head-actions' },
          // Absent in the published preview, which has no importer at all —
          // not a hidden one. See `AppCapabilities`.
          canImport
            ? h(
                'a',
                { class: 'btn btn-subtle btn-sm', attr: { href: '/portfolio/import' } },
                icon('plus', { size: 12 }),
                h('span', { text: 'Import / connect account' }),
              )
            : null,
          h(
            'button',
            {
              class: 'btn btn-subtle btn-sm',
              attr: { type: 'button' },
              on: { click: () => adding.set(true) },
            },
            icon('plus', { size: 12 }),
            h('span', { text: 'Add lot' }),
          ),
        )

  // --- Composition -----------------------------------------------------------

  return h(
    'div',
    { class: 'view view-portfolio' },
    panel(
      {
        eyebrow: 'Portfolio',
        title: 'Positions',
        className: 'panel-positions',
        actions: headerActions,
        meta: h('span', {
          class: 'meta',
          text: 'Holdings are stored in this browser only. Nothing is transmitted to any server, including this one.',
        }),
      },
      scopeBar,
      () => {
        const hasAny = lots().length > 0 || imported().length > 0
        if (!hasAny) {
          return emptyState({
            title: 'No positions',
            detail: canImport
              ? 'Import a positions export from your institution, or add a lot by hand. Imported holdings keep the institution’s own values for reconciliation; LES Markets prices them independently where it can.'
              : 'Add a lot to see value, day P&L, gain and allocation. Multiple lots of the same symbol combine into one position with a share-weighted average cost.',
            action: canImport
              ? h(
                  'a',
                  { class: 'btn btn-primary btn-sm', attr: { href: '/portfolio/import' } },
                  h('span', { text: 'Import positions' }),
                )
              : h(
                  'button',
                  {
                    class: 'btn btn-primary btn-sm',
                    attr: { type: 'button' },
                    on: { click: () => adding.set(true) },
                  },
                  h('span', { text: 'Add your first lot' }),
                ),
          })
        }

        const state = resource.state()
        if (state.data === null && state.status === 'loading') {
          return skeletonRows(lots().length + imported().length + 2, { height: 22 })
        }
        if (state.data === null) {
          return errorState({
            error: state.error,
            impact: 'Positions cannot be priced. Your holdings are stored and unaffected.',
            onRetry: () => void resource.refresh(),
          })
        }

        const quotes = new Map(state.data.quotes.map((q) => [q.symbol, q]))
        const instruments = new Map(state.data.instruments.map((i) => [i.symbol, i]))
        const rows = rowsFor(quotes, instruments).map((r) => ({
          ...r,
          ...(r.symbol && quotes.get(r.symbol) ? { quote: quotes.get(r.symbol) as Quote } : {}),
        }))

        if (rows.length === 0) {
          return emptyState({
            title: 'Nothing in this account',
            detail: 'Choose another account, or import a more recent export.',
          })
        }

        return h(
          'div',
          { class: 'pf-body' },
          summaryStrip(rows, state.data.quotes),
          positionsTable(rows),
        )
      },
    ),

    () => {
      const state = resource.state()
      if (state.data === null) return null
      const quotes = new Map(state.data.quotes.map((q) => [q.symbol, q]))
      const instruments = new Map(state.data.instruments.map((i) => [i.symbol, i]))
      const rows = rowsFor(quotes, instruments)
      if (rows.length === 0) return null

      const visibleLots = scope() === ALL || scope() === MANUAL ? lots() : []

      return h(
        'div',
        { class: 'pf-lower' },
        allocationPanel(rows),
        visibleLots.length > 0
          ? panel(
              {
                title: 'Lots',
                className: 'panel-lots',
                meta: h('span', {
                  class: 'meta',
                  text: 'Individual purchases you entered. Imported positions carry a position-level cost basis with no lot detail — a positions export contains none.',
                }),
              },
              h(
                'div',
                { class: 'lot-list' },
                ...visibleLots.map((lot) =>
                  h(
                    'div',
                    { class: 'lot-row' },
                    h('span', { class: 'ticker', text: lot.symbol }),
                    h('span', { class: 'num', text: `${lot.shares} sh` }),
                    h('span', { class: 'num meta', text: `@ ${fmtPrice(lot.costBasis)}` }),
                    h('span', {
                      class: 'num meta',
                      text: fmtMoney(lot.shares * lot.costBasis, { decimals: 0 }),
                    }),
                    h(
                      'button',
                      {
                        class: 'row-action',
                        attr: { type: 'button' },
                        aria: { label: `Remove lot of ${lot.symbol}` },
                        on: {
                          click: () => {
                            store.removeLot(lot.id)
                            void resource.refresh()
                          },
                        },
                      },
                      icon('close', { size: 11 }),
                    ),
                  ),
                ),
              ),
            )
          : null,
        accountsPanel(),
      )
    },
  )
}

/**
 * Imported accounts, and how to forget one.
 *
 * Removal lives here rather than in a settings screen because this is where the
 * consequence is visible. It is two deliberate steps — a plan that states
 * exactly what will be destroyed, then the removal — and it never touches
 * watchlists, research or hand-entered lots.
 */
const ACCOUNT_TYPES: ReadonlyArray<{ value: AccountType; label: string }> = [
  { value: 'unknown', label: 'Unknown' },
  { value: 'brokerage', label: 'Brokerage' },
  { value: 'ira', label: 'Traditional IRA' },
  { value: 'roth_ira', label: 'Roth IRA' },
  { value: 'rollover_ira', label: 'Rollover IRA' },
  { value: 'sep_ira', label: 'SEP IRA' },
  { value: 'simple_ira', label: 'SIMPLE IRA' },
  { value: '401k', label: '401(k)' },
  { value: '403b', label: '403(b)' },
  { value: 'hsa', label: 'HSA' },
  { value: 'cash_management', label: 'Cash management' },
  { value: 'trust', label: 'Trust' },
  { value: 'custodial', label: 'Custodial' },
  { value: 'other', label: 'Other' },
]

const TAX_TREATMENTS: ReadonlyArray<{ value: TaxTreatment; label: string }> = [
  { value: 'unknown', label: 'Unknown' },
  { value: 'taxable', label: 'Taxable' },
  { value: 'tax_deferred', label: 'Tax-deferred' },
  { value: 'tax_free', label: 'Tax-free' },
  { value: 'tax_advantaged', label: 'Tax-advantaged' },
]

const labelFor = <T extends string>(
  options: ReadonlyArray<{ value: T; label: string }>,
  value: T,
): string => options.find((o) => o.value === value)?.label ?? value

function accountsPanel(): HTMLElement | null {
  const snapshots = store.snapshots()
  if (snapshots.length === 0) return null

  const confirming = signal<string | null>(null)
  const editing = signal<string | null>(null)
  const draft = signal<{ type: AccountType; taxTreatment: TaxTreatment } | null>(null)

  const startEdit = (id: string): void => {
    const account = store.accounts().find((a) => a.id === id)
    if (!account) return
    draft.set({ type: account.type, taxTreatment: account.taxTreatment })
    confirming.set(null)
    editing.set(id)
  }

  const select = <T extends string>(
    label: string,
    options: ReadonlyArray<{ value: T; label: string }>,
    current: T,
    onChange: (value: T) => void,
  ): HTMLElement =>
    h(
      'label',
      { class: 'account-field' },
      h('span', { class: 'label', text: label }),
      h(
        'select',
        {
          class: 'account-select',
          on: { change: (ev: Event) => onChange((ev.target as HTMLSelectElement).value as T) },
        },
        ...options.map((option) =>
          h('option', {
            attr: { value: option.value, ...(option.value === current ? { selected: '' } : {}) },
            text: option.label,
          }),
        ),
      ),
    )

  /**
   * Correcting what the import could only guess at.
   *
   * A positions export states the account's *name* and nothing else about it,
   * so the type and tax treatment are inferred here — and where the name implies
   * nothing, they stay `Unknown` rather than being guessed. This is where the
   * owner, who knows, says so. It changes the wrapper and never the holdings.
   */
  const editor = (id: string): HTMLElement | null => {
    const account = store.accounts().find((a) => a.id === id)
    const current = draft()
    if (!account || !current) return null

    return h(
      'div',
      { class: 'account-edit' },
      h('p', {
        class: 'account-edit-intro',
        text: `${account.name} ${account.maskedNumber}. The export does not state how this account is registered or taxed — set it here. Holdings are not affected.`,
      }),
      h(
        'div',
        { class: 'account-edit-fields' },
        select('Account type', ACCOUNT_TYPES, current.type, (type) =>
          draft.set({ ...current, type }),
        ),
        select('Tax treatment', TAX_TREATMENTS, current.taxTreatment, (taxTreatment) =>
          draft.set({ ...current, taxTreatment }),
        ),
      ),
      h(
        'div',
        { class: 'account-edit-actions' },
        h('button', {
          class: 'btn btn-primary btn-sm',
          attr: { type: 'button' },
          text: 'Save',
          on: {
            click: () => {
              store.updateAccountMetadata(id, current)
              editing.set(null)
            },
          },
        }),
        h('button', {
          class: 'btn btn-ghost btn-sm',
          attr: { type: 'button' },
          text: 'Cancel',
          on: { click: () => editing.set(null) },
        }),
        account.metadataSource === 'manual'
          ? h('button', {
              class: 'btn btn-ghost btn-sm',
              attr: { type: 'button' },
              text: 'Use what the import inferred',
              on: {
                click: () => {
                  store.resetAccountMetadata(id)
                  editing.set(null)
                },
              },
            })
          : null,
      ),
      h('p', {
        class: 'account-edit-note',
        text: 'A correction you make here survives the next import — re-importing refreshes the holdings and leaves this alone.',
      }),
    )
  }

  return panel(
    {
      title: 'Imported accounts',
      className: 'panel-accounts',
      meta: h('span', {
        class: 'meta',
        text: 'Imported from a file you exported. Not a live connection — re-import to refresh.',
      }),
    },
    h(
      'div',
      { class: 'account-list' },
      ...store.accounts().map((account) =>
        h(
          'div',
          { class: 'account-row' },
          h(
            'div',
            { class: 'account-identity' },
            h('span', { class: 'account-name truncate', text: account.name }),
            h('span', { class: 'account-mask num', text: account.maskedNumber }),
          ),
          h(
            'span',
            { class: 'account-type meta' },
            h('span', { text: labelFor(ACCOUNT_TYPES, account.type) }),
            account.metadataSource === 'manual'
              ? h('span', {
                  class: 'account-edited',
                  attr: { title: 'Set by you, not inferred from the export.' },
                  text: 'edited',
                })
              : null,
          ),
          h('span', {
            class: 'account-tax meta',
            text: labelFor(TAX_TREATMENTS, account.taxTreatment),
          }),
          h(
            'span',
            { class: 'account-actions' },
            h('button', {
              class: 'btn btn-ghost btn-sm',
              attr: { type: 'button' },
              text: 'Edit',
              on: {
                click: () => (editing() === account.id ? editing.set(null) : startEdit(account.id)),
              },
            }),
            h('button', {
              class: 'btn btn-ghost btn-sm',
              attr: { type: 'button' },
              text: 'Remove',
              on: {
                click: () => {
                  editing.set(null)
                  confirming.set(confirming() === account.id ? null : account.id)
                },
              },
            }),
          ),
        ),
      ),
    ),
    () => {
      const id = editing()
      return id ? editor(id) : null
    },
    () => {
      const id = confirming()
      if (!id) return null
      const plan = store.planAccountRemoval({ kind: 'account', id })
      if (!plan) return null

      return h(
        'div',
        { class: 'account-confirm' },
        h('p', { class: 'account-confirm-text', text: plan.summary }),
        h(
          'div',
          { class: 'account-confirm-actions' },
          h('button', {
            class: 'btn btn-ghost btn-sm',
            attr: { type: 'button' },
            text: 'Keep it',
            on: { click: () => confirming.set(null) },
          }),
          h('button', {
            class: 'btn btn-danger btn-sm',
            attr: { type: 'button' },
            text: 'Remove permanently',
            on: {
              click: () => {
                store.removeAccountData({ kind: 'account', id })
                confirming.set(null)
              },
            },
          }),
        ),
      )
    },
  )
}
