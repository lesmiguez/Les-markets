/**
 * Equity indices table.
 *
 * Five rows, four columns, and nothing else. The value here is entirely in the
 * numeric alignment: decimal points line up down each column so the eye can
 * compare magnitudes without reading digits.
 */

import { h } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { direction, fmtChange, fmtPct, fmtPrice } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { panel } from '../components/panel.ts'
import { errorState, skeletonRows } from '../components/states.ts'
import type { Quote } from '../domain/types.ts'

const ROWS: Array<{ symbol: string; label: string }> = [
  { symbol: 'SPX', label: 'S&P 500' },
  { symbol: 'NDX', label: 'Nasdaq 100' },
  { symbol: 'DJI', label: 'Dow Jones' },
  { symbol: 'RUT', label: 'Russell 2000' },
  { symbol: 'VIX', label: 'VIX' },
]

export function indicesPanel(options: { area?: string } = {}): HTMLElement {
  const symbols = ROWS.map((r) => r.symbol)
  const resource = createResource((signal) => api.market.quotes(symbols, signal), {
    pollMs: 20_000,
    staleMs: 90_000,
    label: 'Indices',
  })
  onCleanup(resource.dispose)

  const row = (quote: Quote, label: string): HTMLElement =>
    h(
      'tr',
      { class: `data-row is-${direction(quote.changePct)}` },
      h(
        'td',
        { class: 'cell-symbol' },
        h('span', { class: 'ticker', text: quote.symbol }),
        h('span', { class: 'ticker-sub truncate', text: label }),
      ),
      h('td', { class: 'cell-num num', text: fmtPrice(quote.last) }),
      h('td', { class: `cell-num num ${direction(quote.change)}`, text: fmtChange(quote.change) }),
      h('td', {
        class: `cell-num num ${direction(quote.changePct)}`,
        text: fmtPct(quote.changePct),
      }),
    )

  return panel(
    {
      title: 'Equity indices',
      area: options.area ?? 'indices',
      className: 'panel-indices',
      flush: true,
    },
    () => {
      const state = resource.state()
      if (state.data === null && state.status === 'loading') {
        return h('div', { class: 'panel-inset' }, skeletonRows(5, { height: 18 }))
      }
      if (state.data === null) {
        return errorState({
          error: state.error,
          impact: 'Index levels are unavailable.',
          onRetry: () => void resource.refresh(),
          compact: true,
        })
      }

      const quotes = new Map(state.data.map((q) => [q.symbol, q]))
      return h(
        'table',
        { class: 'data-table is-dense' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { class: 'label', text: 'Symbol' }),
            h('th', { class: 'label is-num', text: 'Last' }),
            h('th', { class: 'label is-num', text: 'Chg' }),
            h('th', { class: 'label is-num', text: '%' }),
          ),
        ),
        h(
          'tbody',
          {},
          ...ROWS.map(({ symbol, label }) => {
            const quote = quotes.get(symbol)
            return quote ? row(quote, label) : null
          }),
        ),
      )
    },
  )
}
