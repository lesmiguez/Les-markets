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
import { TRACKED_COMPANY_COUNT } from '../providers/demo/universe.ts'

const TABS: Array<{ id: MoverCategory; label: string }> = [
  { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Losers' },
  { id: 'active', label: 'Most Active' },
]

const TITLE: Record<MoverCategory, string> = {
  gainers: 'Leading',
  losers: 'Lagging',
  active: 'Most active',
}

/**
 * What this list is actually a list of.
 *
 * A genuine "top movers" ranking is drawn from thousands of listings. This one
 * ranks the companies LES | Markets follows, which is a real fact about a small
 * set and a false one about the US market. No configured source covers the
 * whole market — Alpaca's free tier has no screener and FRED publishes index
 * levels rather than constituents — so the honest fix is to name the universe
 * rather than to widen the claim.
 */
const UNIVERSE_NOTE = `Ranked within the ${TRACKED_COMPANY_COUNT} companies LES Markets follows — not the whole US market.`

/**
 * The same claim, short enough for a column.
 *
 * Market Pulse shows three of these panels side by side, and the full sentence
 * repeated three times wraps to two lines each and reads as clutter — which is
 * how a qualifier stops being read. The clause that must survive is "not the
 * whole market"; the rest goes to the tooltip.
 */
const UNIVERSE_NOTE_SHORT = `${TRACKED_COMPANY_COUNT} tracked companies — not the whole market`

export interface MoversOptions {
  area?: string
  limit?: number
  /**
   * Lock the panel to one category and drop the tabs.
   *
   * On the home page one tabbed panel is right: the reader is glancing, and
   * three lists would crowd the cockpit. On Market Pulse the question is
   * explicitly "what is leading and what is lagging", and an answer that
   * requires a click is not an answer.
   */
  fixed?: MoverCategory
}

export function moversPanel(options: MoversOptions = {}): HTMLElement {
  const category = signal<MoverCategory>(options.fixed ?? 'gainers')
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
      title: options.fixed ? TITLE[options.fixed] : 'Movers, tracked universe',
      area: options.area ?? 'movers',
      className: `panel-movers${options.fixed ? ` is-${options.fixed}` : ''}`,
      flush: true,
      meta: h('span', {
        class: 'panel-note',
        text: options.fixed ? UNIVERSE_NOTE_SHORT : UNIVERSE_NOTE,
        attr: { title: UNIVERSE_NOTE },
      }),
      ...(options.fixed
        ? {}
        : {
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
          }),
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
