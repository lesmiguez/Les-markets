/**
 * Top movers.
 *
 * Tabs for gainers, losers and most active. Rows are links into Company
 * Intelligence — tickers are clickable everywhere in this application, because
 * a ticker that is not a link is a dead end in a research workflow.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { direction, fmtPct, fmtPrice, fmtVolume } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { panel } from '../components/panel.ts'
import { emptyState, errorState, skeletonRows } from '../components/states.ts'
import type { Mover, MoverCategory } from '../domain/types.ts'

const TABS: Array<{ id: MoverCategory; label: string }> = [
  { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Losers' },
  { id: 'active', label: 'Most Active' },
]

export function moversPanel(options: { area?: string; limit?: number } = {}): HTMLElement {
  const category = signal<MoverCategory>('gainers')
  const limit = options.limit ?? 8

  const resource = createResource((abort) => api.market.movers(category(), limit, abort), {
    pollMs: 30_000,
    staleMs: 120_000,
    label: 'Movers',
  })
  onCleanup(resource.dispose)

  let currentCategory: MoverCategory = 'gainers'
  const select = (next: MoverCategory): void => {
    if (next === currentCategory) return
    currentCategory = next
    category.set(next)
    void resource.refresh()
  }

  const row = (mover: Mover): HTMLElement =>
    h(
      'a',
      {
        class: `mover-row is-${direction(mover.changePct)}`,
        attr: { href: `/company/${mover.symbol}` },
        title: mover.name,
      },
      h(
        'span',
        { class: 'mover-identity' },
        h('span', { class: 'ticker', text: mover.symbol }),
        h('span', { class: 'mover-name truncate', text: mover.name }),
      ),
      h(
        'span',
        { class: 'mover-figures' },
        h('span', { class: 'mover-last num', text: fmtPrice(mover.last) }),
        category() === 'active' && mover.volume
          ? h('span', { class: 'mover-volume num meta', text: fmtVolume(mover.volume) })
          : null,
        h('span', {
          class: `mover-pct num ${direction(mover.changePct)}`,
          text: fmtPct(mover.changePct),
        }),
      ),
    )

  return panel(
    {
      title: 'Top movers',
      area: options.area ?? 'movers',
      className: 'panel-movers',
      flush: true,
      actions: h(
        'div',
        { class: 'tabs is-compact', role: 'tablist' },
        ...TABS.map((tab) =>
          h('button', {
            class: () => `tab${category() === tab.id ? ' is-selected' : ''}`,
            attr: { type: 'button', role: 'tab' },
            aria: { selected: () => String(category() === tab.id) },
            text: tab.label,
            on: { click: () => select(tab.id) },
          }),
        ),
      ),
    },
    () => {
      const state = resource.state()
      if (state.data === null && state.status === 'loading') {
        return h('div', { class: 'panel-inset' }, skeletonRows(limit, { height: 16 }))
      }
      if (state.data === null) {
        return errorState({
          error: state.error,
          impact: 'Movers are unavailable.',
          onRetry: () => void resource.refresh(),
          compact: true,
        })
      }
      if (state.data.length === 0) {
        return emptyState({
          title: 'No movers',
          detail: 'Nothing met the threshold for this session.',
          compact: true,
        })
      }
      return h('div', { class: 'mover-list' }, ...state.data.map(row))
    },
  )
}
