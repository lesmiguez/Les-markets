/**
 * Portfolio.
 *
 * Positions, summary and allocation. Holdings are entered as lots and stored
 * in this browser; nothing is transmitted. Positions are derived from lots on
 * every render rather than stored, so a price refresh recomputes the whole
 * book consistently and there is one source of truth.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { direction, fmtMoney, fmtMoneyCompact, fmtPct, fmtPrice } from '../core/format.ts'
import { allocate, buildPositions, summarise } from '../calc/portfolio.ts'
import { markConsistency, observationNote, subLabel } from '../components/instrument.ts'
import type { AllocationSlice, Instrument, Position, Quote } from '../domain/types.ts'
import { api } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import { panel, segmented } from '../components/panel.ts'
import { emptyState, errorState, skeletonRows } from '../components/states.ts'
import { icon } from '../shell/icons.ts'

type AllocationView = 'sector' | 'industry' | 'company'

export function portfolioView(): HTMLElement {
  const adding = signal(false)
  const allocationView = signal<AllocationView>('sector')
  const draft = { symbol: '', shares: '', cost: '' }

  const symbols = (): string[] => [
    ...new Set(store.snapshot().lots.map((l) => l.symbol.toUpperCase())),
  ]

  const resource = createResource(
    async (signal): Promise<{ quotes: Quote[]; instruments: Instrument[] }> => {
      const list = symbols()
      if (list.length === 0) return { quotes: [], instruments: [] }
      const [quotes, instruments] = await Promise.all([
        api.market.quotes(list, signal),
        api.market.instruments(list, signal),
      ])
      return { quotes, instruments }
    },
    { pollMs: 30_000, staleMs: 120_000, label: 'Portfolio' },
  )
  onCleanup(resource.dispose)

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

  const summaryStrip = (positions: Position[], quotes: readonly Quote[]): HTMLElement => {
    const summary = summarise(positions)
    // A portfolio holding both stocks and mutual funds has no single instant it
    // is marked at, and a total printed without saying so implies one. Day P&L
    // is where this bites hardest: a fund contributes yesterday's NAV move to a
    // figure a reader will take as today's.
    const consistency = markConsistency(quotes)
    // Total value is the figure someone opens this page to see. Everything else
    // is context for it, and is sized accordingly.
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
        cell('Total value', fmtMoney(summary.totalValue, { decimals: 0 }), '', true),
        cell(
          'Day P&L',
          `${fmtMoney(summary.dayPnl, { signed: true, decimals: 0 })}  ${fmtPct(summary.dayPnlPct)}`,
          summary.dayPnl >= 0 ? 'up' : 'down',
        ),
        cell(
          'Total gain / loss',
          `${fmtMoney(summary.totalGainLoss, { signed: true, decimals: 0 })}  ${fmtPct(summary.totalGainLossPct)}`,
          summary.totalGainLoss >= 0 ? 'up' : 'down',
        ),
        cell('Cost basis', fmtMoney(summary.totalCost, { decimals: 0 })),
        cell('Positions', String(summary.positionCount)),
      ),
      consistency ? h('p', { class: 'pf-mark-note', text: consistency.note }) : null,
    )
  }

  const allocationPanel = (positions: Position[]): HTMLElement => {
    const keyOf: Record<AllocationView, (p: Position) => string> = {
      sector: (p) => p.sector ?? 'Unclassified',
      industry: (p) => p.industry ?? 'Unclassified',
      company: (p) => p.symbol,
    }
    const slices = allocate(positions, keyOf[allocationView()], keyOf[allocationView()])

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
          ['sector', 'industry', 'company'],
          () => allocationView(),
          (v) => allocationView.set(v),
          {
            labels: { sector: 'Sector', industry: 'Industry', company: 'Company' },
            ariaLabel: 'Allocation basis',
          },
        ),
      },
      h('div', { class: 'alloc-rows' }, ...slices.map(row)),
    )
  }

  // Quotes are threaded through rather than folded into `Position`, which is a
  // calculation result and deliberately carries no provenance: the moment it
  // did, a caller could read a price off it without the claim attached to it.
  const positionsTable = (positions: Position[], quotes: Map<string, Quote>): HTMLElement =>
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
            h('th', { class: 'label is-num', text: 'Shares' }),
            h('th', { class: 'label is-num', text: 'Cost' }),
            h('th', { class: 'label is-num', text: 'Price' }),
            h('th', { class: 'label is-num', text: 'Value' }),
            h('th', { class: 'label is-num', text: 'Day' }),
            h('th', { class: 'label is-num', text: 'Gain / loss' }),
            h('th', { class: 'label is-num', text: 'Weight' }),
          ),
        ),
        h(
          'tbody',
          {},
          ...positions.map((p) =>
            h(
              'tr',
              { class: `data-row is-${direction(p.dayChangePct)}` },
              h(
                'td',
                { class: 'cell-symbol' },
                h('a', { class: 'ticker', attr: { href: `/company/${p.symbol}` }, text: p.symbol }),
                h('span', { class: 'ticker-sub truncate', text: subLabel(p.symbol, p.name) }),
                // A fund marked at yesterday's NAV sitting beside a stock
                // marked seconds ago is the case this line exists for.
                (() => {
                  const note = observationNote(quotes.get(p.symbol))
                  return note ? h('span', { class: 'ticker-asof', text: note }) : null
                })(),
              ),
              h('td', {
                class: 'cell-num num',
                text: fmtPrice(p.shares, { decimals: p.shares % 1 === 0 ? 0 : 2 }),
              }),
              h('td', { class: 'cell-num num', text: fmtPrice(p.costBasis) }),
              h('td', { class: 'cell-num num', text: fmtPrice(p.price) }),
              h('td', { class: 'cell-num num', text: fmtMoney(p.marketValue, { decimals: 0 }) }),
              h('td', {
                class: `cell-num num ${direction(p.dayChange)}`,
                text: `${fmtMoney(p.dayChange, { signed: true, decimals: 0 })}`,
              }),
              h('td', {
                class: `cell-num num ${direction(p.gainLoss)}`,
                text: `${fmtMoney(p.gainLoss, { signed: true, decimals: 0 })}  ${fmtPct(p.gainLossPct)}`,
              }),
              h('td', { class: 'cell-num num', text: `${p.weight.toFixed(1)}%` }),
            ),
          ),
        ),
      ),
    )

  return h(
    'div',
    { class: 'view view-portfolio' },
    panel(
      {
        eyebrow: 'Portfolio',
        title: 'Positions',
        className: 'panel-positions',
        actions: () =>
          adding()
            ? addForm()
            : h(
                'button',
                {
                  class: 'btn btn-subtle btn-sm',
                  attr: { type: 'button' },
                  on: { click: () => adding.set(true) },
                },
                icon('plus', { size: 12 }),
                h('span', { text: 'Add lot' }),
              ),
        meta: h('span', {
          class: 'meta',
          text: 'Holdings are stored in this browser only. Nothing is transmitted to any server, including this one.',
        }),
      },
      () => {
        const lots = store.snapshot().lots
        if (lots.length === 0) {
          return emptyState({
            title: 'No positions',
            detail:
              'Add a lot to see value, day P&L, gain and allocation. Multiple lots of the same symbol combine into one position with a share-weighted average cost.',
            action: h(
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
        if (state.data === null && state.status === 'loading')
          return skeletonRows(lots.length + 2, { height: 22 })
        if (state.data === null) {
          return errorState({
            error: state.error,
            impact: 'Positions cannot be priced. Your holdings are stored and unaffected.',
            onRetry: () => void resource.refresh(),
          })
        }

        const positions = buildPositions({
          lots,
          quotes: new Map(state.data.quotes.map((q) => [q.symbol, q])),
          instruments: new Map(state.data.instruments.map((i) => [i.symbol, i])),
        })

        return h(
          'div',
          { class: 'pf-body' },
          summaryStrip(positions, state.data.quotes),
          positionsTable(positions, new Map(state.data.quotes.map((q) => [q.symbol, q]))),
        )
      },
    ),

    () => {
      const state = resource.state()
      const lots = store.snapshot().lots
      if (lots.length === 0 || state.data === null) return null
      const positions = buildPositions({
        lots,
        quotes: new Map(state.data.quotes.map((q) => [q.symbol, q])),
        instruments: new Map(state.data.instruments.map((i) => [i.symbol, i])),
      })
      return h(
        'div',
        { class: 'pf-lower' },
        allocationPanel(positions),
        panel(
          {
            title: 'Lots',
            className: 'panel-lots',
            meta: h('span', { class: 'meta', text: 'Individual purchases behind each position.' }),
          },
          h(
            'div',
            { class: 'lot-list' },
            ...lots.map((lot) =>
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
        ),
      )
    },
  )
}
