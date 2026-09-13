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
      // Two names, not four. The table now shares its row with the heat map,
      // and the sector-level leading/lagging question is answered by the
      // leadership band above rather than by this column.
      h(
        'td',
        { class: 'cell-constituents' },
        ...(sector.leaders ?? [])
          .slice(0, 2)
          .map((leader) =>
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
        ...(sector.laggards ?? [])
          .slice(0, 2)
          .map((laggard) =>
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

  /**
   * The leadership band.
   *
   * The page's opening answer, before any chart: which sectors are carrying the
   * tape and which are dragging on it, with the index weight that says whether
   * the move matters. Built entirely from the sector data the table below
   * already uses — no new request, no new calculation.
   */
  const leadership = (): HTMLElement => {
    const data = sectors.data()
    if (!data || data.length === 0) {
      return h('div', { class: 'leadership' }, skeletonRows(1, { height: 54, widths: [100] }))
    }

    const ranked = [...data].sort((a, b) => b.changePct - a.changePct)
    const leaders = ranked.slice(0, 3)
    const laggards = ranked.slice(-3).reverse()

    const entry = (sector: SectorPerformance): HTMLElement =>
      h(
        'div',
        { class: `leadership-item is-${direction(sector.changePct)}` },
        h('span', { class: 'sector-swatch', data: { sector: sector.key } }),
        h(
          'div',
          { class: 'leadership-body' },
          h('span', { class: 'leadership-name truncate', text: sector.name }),
          h('span', {
            class: 'leadership-weight meta',
            text: `${(sector.weight * 100).toFixed(1)}% of index`,
          }),
        ),
        h('span', {
          class: `leadership-change num ${direction(sector.changePct)}`,
          text: fmtPct(sector.changePct),
        }),
      )

    const group = (label: string, items: SectorPerformance[], kind: string): HTMLElement =>
      h(
        'div',
        { class: `leadership-group is-${kind}` },
        h('span', { class: 'label', text: label }),
        h('div', { class: 'leadership-items' }, ...items.map(entry)),
      )

    return h(
      'div',
      { class: 'leadership' },
      group('Leading', leaders, 'leaders'),
      group('Lagging', laggards, 'laggards'),
      h('div', { class: 'leadership-breadth' }, breadth()),
    )
  }

  return h(
    'div',
    { class: 'view view-pulse' },
    marketStrip(),

    panel(
      {
        eyebrow: 'Market Pulse',
        title: 'What is leading and what is lagging',
        className: 'panel-leadership',
      },
      () => leadership(),
    ),

    h(
      'div',
      { class: 'pulse-grid' },
      heatMapPanel({ area: 'heat', navigate: (href) => router.navigate(href) }),

      panel(
        {
          title: 'Sector performance',
          area: 'sectors',
          className: 'panel-sectors',
          flush: true,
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

      // Three lists, not one tabbed list. "What is leading, lagging and
      // changing" is a single question, and answering it should not require
      // three clicks.
      moversPanel({ area: 'gainers', limit: 8, fixed: 'gainers' }),
      moversPanel({ area: 'losers', limit: 8, fixed: 'losers' }),
      moversPanel({ area: 'active', limit: 8, fixed: 'active' }),
    ),
  )
}
