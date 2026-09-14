/**
 * Watchlists.
 *
 * Multiple persistent lists, each row carrying price, valuation and thesis
 * status. Lists live in the browser and survive reloads; the store handles
 * migration so an older document opens rather than being discarded.
 *
 * Valuation columns come from the fundamentals provider and are fetched lazily
 * per visible symbol, so a fifty-name list does not block on a fundamentals
 * call before showing prices.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource, mapLimit } from '../core/async.ts'
import { direction, EMPTY, fmtCompact, fmtMultiple, fmtPct, fmtPrice } from '../core/format.ts'
import type { CompanyFundamentals, ThesisStatus, Quote } from '../domain/types.ts'
import { api } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import { panel } from '../components/panel.ts'
import { emptyState, errorState, skeletonRows } from '../components/states.ts'
import { rangeBar } from '../components/value.ts'
import { icon } from '../shell/icons.ts'
import { observationNote, subLabel } from '../components/instrument.ts'

const STATUS_OPTIONS: Array<{ id: ThesisStatus; label: string }> = [
  { id: 'none', label: '—' },
  { id: 'researching', label: 'Researching' },
  { id: 'watch', label: 'Watch' },
  { id: 'buy', label: 'Buy' },
  { id: 'hold', label: 'Hold' },
  { id: 'trim', label: 'Trim' },
  { id: 'exit', label: 'Exit' },
]

export function watchlistsView(): HTMLElement {
  const adding = signal(false)
  const newSymbol = signal('')

  const activeList = () => {
    const state = store.snapshot()
    return state.watchlists.find((w) => w.id === state.activeWatchlistId) ?? state.watchlists[0]
  }

  const resource = createResource(
    async (
      signal,
    ): Promise<{ quotes: Quote[]; fundamentals: Map<string, CompanyFundamentals> }> => {
      const list = activeList()
      const symbols = list?.entries.map((e) => e.symbol) ?? []
      if (symbols.length === 0) return { quotes: [], fundamentals: new Map() }

      const quotes = await api.market.quotes(symbols, signal)
      // Fundamentals are optional context: a failure must not blank the row.
      const entries = await mapLimit(symbols, 4, async (symbol) => {
        try {
          return [symbol, await api.company.fundamentals(symbol, signal)] as const
        } catch {
          return [symbol, null] as const
        }
      })
      const fundamentals = new Map<string, CompanyFundamentals>()
      for (const [symbol, value] of entries) if (value) fundamentals.set(symbol, value)
      return { quotes, fundamentals }
    },
    { pollMs: 45_000, staleMs: 180_000, label: 'Watchlist' },
  )
  onCleanup(resource.dispose)

  const refresh = (): void => void resource.refresh()

  const listTabs = (): HTMLElement =>
    h(
      'div',
      { class: 'watchlist-tabs', role: 'tablist' },
      ...store.snapshot().watchlists.map((list) =>
        h(
          'button',
          {
            class: () =>
              `watchlist-tab${store.snapshot().activeWatchlistId === list.id ? ' is-selected' : ''}`,
            attr: { type: 'button', role: 'tab' },
            aria: { selected: () => String(store.snapshot().activeWatchlistId === list.id) },
            on: {
              click: () => {
                store.setActiveWatchlist(list.id)
                refresh()
              },
            },
          },
          h('span', { class: 'watchlist-tab-name', text: list.name }),
          h('span', { class: 'watchlist-tab-count num', text: String(list.entries.length) }),
        ),
      ),
      h(
        'button',
        {
          class: 'watchlist-tab is-add',
          attr: { type: 'button' },
          title: 'New watchlist',
          on: {
            click: () => {
              const name = window.prompt('Name for the new watchlist')
              if (name?.trim()) {
                store.createWatchlist(name.trim())
                refresh()
              }
            },
          },
        },
        icon('plus', { size: 13 }),
      ),
    )

  const addRow = (): HTMLElement =>
    h(
      'div',
      { class: () => `watchlist-add${adding() ? ' is-open' : ''}` },
      adding()
        ? h(
            'form',
            {
              class: 'watchlist-add-form',
              on: {
                submit: (ev: Event) => {
                  ev.preventDefault()
                  const symbol = newSymbol().trim().toUpperCase()
                  const list = activeList()
                  if (symbol && list) {
                    store.addToWatchlist(list.id, symbol)
                    newSymbol.set('')
                    refresh()
                  }
                  adding.set(false)
                },
              },
            },
            h('input', {
              class: 'watchlist-add-input',
              attr: {
                type: 'text',
                placeholder: 'Add ticker…',
                'aria-label': 'Ticker to add',
                autofocus: 'true',
              },
              on: {
                input: (ev: Event) => newSymbol.set((ev.target as HTMLInputElement).value),
                keydown: (ev: Event) => {
                  if ((ev as KeyboardEvent).key === 'Escape') adding.set(false)
                },
                blur: () => setTimeout(() => adding.set(false), 120),
              },
            }),
            h('button', { class: 'btn btn-primary btn-sm', attr: { type: 'submit' }, text: 'Add' }),
          )
        : h(
            'button',
            {
              class: 'btn btn-ghost btn-sm',
              attr: { type: 'button' },
              on: { click: () => adding.set(true) },
            },
            icon('plus', { size: 12 }),
            h('span', { text: 'Add symbol' }),
          ),
    )

  return h(
    'div',
    { class: 'view view-watchlists' },
    panel(
      {
        eyebrow: 'Watchlists',
        title: () => activeList()?.name ?? 'Watchlists',
        className: 'panel-watchlist',
        flush: true,
        actions: h('div', { class: 'panel-actions-row' }, addRow()),
        meta: listTabs(),
      },
      () => {
        const list = activeList()
        if (!list) {
          return emptyState({
            title: 'No watchlists',
            detail: 'Create one to begin tracking names.',
          })
        }
        if (list.entries.length === 0) {
          return emptyState({
            title: `${list.name} is empty`,
            detail:
              'Add tickers to track price, valuation and your own thesis status in one place.',
            action: addRow(),
          })
        }

        const state = resource.state()
        if (state.data === null && state.status === 'loading') {
          return h(
            'div',
            { class: 'panel-inset' },
            skeletonRows(list.entries.length, { height: 22 }),
          )
        }
        if (state.data === null) {
          return errorState({
            error: state.error,
            impact: 'Prices for this watchlist are unavailable. Your list itself is unaffected.',
            onRetry: refresh,
          })
        }

        const quotes = new Map(state.data.quotes.map((q) => [q.symbol, q]))
        const fundamentals = state.data.fundamentals

        return h(
          'div',
          { class: 'table-scroll' },
          h(
            'table',
            { class: 'data-table is-watchlist' },
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                h('th', { class: 'label', text: 'Symbol' }),
                h('th', { class: 'label is-num', text: 'Last' }),
                h('th', { class: 'label is-num', text: 'Day %' }),
                h('th', { class: 'label is-num', text: 'Mkt cap' }),
                h('th', { class: 'label is-num', text: 'P/E' }),
                h('th', { class: 'label is-num', text: 'EV/EBITDA' }),
                h('th', { class: 'label is-num', text: 'FCF yld' }),
                h('th', { class: 'label', text: '52W range' }),
                h('th', { class: 'label', text: 'Thesis' }),
                h('th', { class: 'label', text: '' }),
              ),
            ),
            h(
              'tbody',
              {},
              ...list.entries.map((entry) => {
                const quote = quotes.get(entry.symbol)
                const funda = fundamentals.get(entry.symbol)
                const valuation = funda?.valuation

                return h(
                  'tr',
                  { class: `data-row is-${direction(quote?.changePct)}` },
                  h(
                    'td',
                    { class: 'cell-symbol' },
                    h('a', {
                      class: 'ticker',
                      attr: { href: `/company/${entry.symbol}` },
                      text: entry.symbol,
                    }),
                    h('span', {
                      class: 'ticker-sub truncate',
                      text: subLabel(entry.symbol, funda?.profile.instrument.name),
                    }),
                    // What instant the row's figure describes, where it is not
                    // "now". A fund's NAV and a stock's last trade look
                    // identical in a table; only this says which is which.
                    (() => {
                      const note = observationNote(quotes.get(entry.symbol))
                      return note ? h('span', { class: 'ticker-asof', text: note }) : null
                    })(),
                  ),
                  h('td', { class: 'cell-num num', text: fmtPrice(quote?.last) }),
                  h('td', {
                    class: `cell-num num ${direction(quote?.changePct)}`,
                    text: fmtPct(quote?.changePct),
                  }),
                  h('td', { class: 'cell-num num', text: fmtCompact(quote?.marketCap) }),
                  h('td', { class: 'cell-num num', text: fmtMultiple(valuation?.peTrailing) }),
                  h('td', { class: 'cell-num num', text: fmtMultiple(valuation?.evEbitda) }),
                  h('td', {
                    class: 'cell-num num',
                    text:
                      valuation?.fcfYield !== undefined
                        ? `${valuation.fcfYield.toFixed(1)}%`
                        : EMPTY,
                  }),
                  h(
                    'td',
                    { class: 'cell-range' },
                    quote?.week52Range
                      ? rangeBar(quote.last, quote.week52Range[0], quote.week52Range[1])
                      : null,
                  ),
                  h(
                    'td',
                    { class: 'cell-thesis' },
                    h(
                      'select',
                      {
                        class: `thesis-select is-${entry.thesisStatus ?? 'none'}`,
                        aria: { label: `Thesis status for ${entry.symbol}` },
                        on: {
                          change: (ev: Event) =>
                            store.updateWatchlistEntry(list.id, entry.symbol, {
                              thesisStatus: (ev.target as HTMLSelectElement).value as ThesisStatus,
                            }),
                        },
                      },
                      ...STATUS_OPTIONS.map((option) =>
                        h('option', {
                          attr: {
                            value: option.id,
                            ...(entry.thesisStatus === option.id ||
                            (!entry.thesisStatus && option.id === 'none')
                              ? { selected: true }
                              : {}),
                          },
                          text: option.label,
                        }),
                      ),
                    ),
                  ),
                  h(
                    'td',
                    { class: 'cell-actions' },
                    h(
                      'button',
                      {
                        class: 'row-action',
                        attr: { type: 'button' },
                        title: `Remove ${entry.symbol} from ${list.name}`,
                        aria: { label: `Remove ${entry.symbol}` },
                        on: { click: () => store.removeFromWatchlist(list.id, entry.symbol) },
                      },
                      icon('close', { size: 11 }),
                    ),
                  ),
                )
              }),
            ),
          ),
        )
      },
    ),
  )
}
