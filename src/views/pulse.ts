/**
 * Market Pulse.
 *
 * Where the home page compresses the market into a strip and one heat map,
 * this screen expands it: full-height heat map, sector table with leaders and
 * laggards, breadth, and all three mover lists at once.
 */

import { h } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { direction, fmtPct } from '../core/format.ts'
import type { Router } from '../core/router.ts'
import type { SectorPerformance } from '../domain/types.ts'
import { api } from '../providers/client.ts'
import { marketStrip } from '../panels/strip.ts'
import { heatMapPanel } from '../panels/heatmap.ts'
import { moversPanel } from '../panels/movers.ts'
import { panel } from '../components/panel.ts'
import { errorState, skeletonRows } from '../components/states.ts'

export function pulseView(router: Router<unknown>): HTMLElement {
  const sectors = createResource((signal) => api.market.sectors(signal), {
    pollMs: 30_000,
    staleMs: 120_000,
    label: 'Sectors',
  })
  onCleanup(sectors.dispose)

  const sectorRow = (sector: SectorPerformance): HTMLElement =>
    h(
      'tr',
      { class: `data-row is-${direction(sector.changePct)}` },
      h(
        'td',
        { class: 'cell-line' },
        h('span', { class: 'sector-swatch', data: { sector: sector.key } }),
        h('span', { text: sector.name }),
      ),
      h('td', { class: 'cell-num num', text: `${(sector.weight * 100).toFixed(1)}%` }),
      h('td', {
        class: `cell-num num ${direction(sector.changePct)}`,
        text: fmtPct(sector.changePct),
      }),
      h(
        'td',
        { class: 'cell-constituents' },
        ...(sector.leaders ?? []).map((leader) =>
          h(
            'a',
            { class: 'constituent is-up', attr: { href: `/company/${leader.symbol}` } },
            h('span', { class: 'ticker', text: leader.symbol }),
            h('span', { class: 'num up', text: fmtPct(leader.changePct) }),
          ),
        ),
      ),
      h(
        'td',
        { class: 'cell-constituents col-laggards' },
        ...(sector.laggards ?? []).map((laggard) =>
          h(
            'a',
            { class: 'constituent is-down', attr: { href: `/company/${laggard.symbol}` } },
            h('span', { class: 'ticker', text: laggard.symbol }),
            h('span', { class: 'num down', text: fmtPct(laggard.changePct) }),
          ),
        ),
      ),
    )

  const breadth = (): HTMLElement | null => {
    const data = sectors.data()
    if (!data) return null
    const advancing = data.filter((s) => s.changePct > 0)
    const declining = data.filter((s) => s.changePct < 0)
    const total = data.length || 1
    const advancingWeight = advancing.reduce((acc, s) => acc + s.weight, 0) * 100

    return h(
      'div',
      { class: 'breadth' },
      h(
        'div',
        {
          class: 'breadth-bar',
          role: 'img',
          aria: { label: `${advancing.length} sectors advancing, ${declining.length} declining` },
        },
        h('span', {
          class: 'breadth-up',
          style: { width: `${(advancing.length / total) * 100}%` },
        }),
        h('span', {
          class: 'breadth-down',
          style: { width: `${(declining.length / total) * 100}%` },
        }),
      ),
      h(
        'div',
        { class: 'breadth-legend' },
        h('span', { class: 'num up', text: `${advancing.length} advancing` }),
        h('span', { class: 'meta', text: `${advancingWeight.toFixed(0)}% of index weight` }),
        h('span', { class: 'num down', text: `${declining.length} declining` }),
      ),
    )
  }

  return h(
    'div',
    { class: 'view view-pulse' },
    marketStrip(),
    h(
      'div',
      { class: 'pulse-grid' },
      heatMapPanel({ area: 'heat', navigate: (href) => router.navigate(href) }),

      panel(
        {
          title: 'Sector performance',
          area: 'sectors',
          className: 'panel-sectors',
          meta: () => breadth(),
        },
        () => {
          const state = sectors.state()
          if (state.data === null && state.status === 'loading')
            return skeletonRows(11, { height: 18 })
          if (state.data === null) {
            return errorState({
              error: state.error,
              impact: 'Sector performance is unavailable.',
              onRetry: () => void sectors.refresh(),
            })
          }
          // Nowrap cells give this table a min-content width wider than the
          // panel on a tablet. It scrolls rather than silently clipping the
          // right-hand columns.
          return h(
            'div',
            { class: 'table-scroll' },
            h(
              'table',
              { class: 'data-table' },
              h(
                'thead',
                {},
                h(
                  'tr',
                  {},
                  h('th', { class: 'label', text: 'Sector' }),
                  h('th', { class: 'label is-num', text: 'Weight' }),
                  h('th', { class: 'label is-num', text: 'Change' }),
                  h('th', { class: 'label', text: 'Leaders' }),
                  h('th', { class: 'label col-laggards', text: 'Laggards' }),
                ),
              ),
              h('tbody', {}, ...state.data.map(sectorRow)),
            ),
          )
        },
      ),

      moversPanel({ area: 'gainers', limit: 10 }),
    ),
  )
}
