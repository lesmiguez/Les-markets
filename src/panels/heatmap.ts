/**
 * Market heat map panel.
 *
 * Granularity switches between index, sector and constituent. Block area is
 * market weight and colour is the session move — so a large pale block and a
 * small vivid one carry genuinely different information, which is the whole
 * reason to use a treemap rather than a table.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { fmtPct } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { createHeatMap } from '../charts/heatmap.ts'
import { panel, segmented } from '../components/panel.ts'
import { errorState, skeletonBlock } from '../components/states.ts'
import type { HeatMapNode } from '../domain/types.ts'

type Level = 'sector' | 'industry' | 'constituent'

const LEVEL_LABEL: Record<Level, string> = {
  sector: 'Sector',
  industry: 'Industry',
  constituent: 'S&P 500',
}

export function heatMapPanel(
  options: { area?: string; navigate?: (href: string) => void } = {},
): HTMLElement {
  const level = signal<Level>('sector')

  const resource = createResource((abort) => api.market.heatmap(level(), abort), {
    pollMs: 30_000,
    staleMs: 120_000,
    label: 'Heat map',
  })
  onCleanup(resource.dispose)

  const chart = createHeatMap({
    saturateAt: 2.4,
    onSelect: (node) => {
      // Constituent blocks carry a ticker; sector blocks do not.
      if (/^[A-Z.]{1,6}$/.test(node.key)) options.navigate?.(`/company/${node.key}`)
    },
  })
  onCleanup(chart.destroy)

  // Re-request when the granularity changes.
  let current: Level = 'sector'
  const onLevel = (next: Level): void => {
    if (next === current) return
    current = next
    level.set(next)
    void resource.refresh()
  }

  const legend = (): HTMLElement =>
    h(
      'div',
      { class: 'heat-legend' },
      h('span', { class: 'meta', text: '−2%' }),
      h('span', { class: 'heat-legend-ramp' }),
      h('span', { class: 'meta', text: '+2%' }),
    )

  return panel(
    {
      title: 'Market heat map',
      area: options.area ?? 'heat',
      className: 'panel-heat',
      flush: true,
      actions: h(
        'div',
        { class: 'panel-actions-row' },
        segmented<Level>(['sector', 'industry', 'constituent'], () => level(), onLevel, {
          labels: LEVEL_LABEL,
          ariaLabel: 'Heat map granularity',
        }),
      ),
    },
    // The chart element stays mounted for the life of the panel so its
    // ResizeObserver and DOM are never torn down by a data refresh.
    h(
      'div',
      { class: 'heat-wrap' },
      () => {
        const node = resource.data()
        if (!node) return null
        return h(
          'div',
          { class: 'heat-summary' },
          h('span', { class: 'heat-summary-label', text: node.label }),
          h('span', {
            class: `heat-summary-value num ${node.changePct >= 0 ? 'up' : 'down'}`,
            text: fmtPct(node.changePct),
          }),
          legend(),
        )
      },
      h('div', { class: 'heat-stage' }, chart.element, () => {
        const state = resource.state()
        if (state.data === null && state.status === 'loading') {
          return h('div', { class: 'heat-overlay' }, skeletonBlock('100%'))
        }
        if (state.data === null) {
          return h(
            'div',
            { class: 'heat-overlay' },
            errorState({
              error: state.error,
              impact: 'The heat map is unavailable.',
              onRetry: () => void resource.refresh(),
            }),
          )
        }
        chart.update(state.data as HeatMapNode)
        return null
      }),
    ),
  )
}
