/**
 * Portfolio intelligence summary.
 *
 * On the home page this is a compact read on the book: value, day P&L, and
 * the exposure observations that are computable today. It deliberately reports
 * *observed* concentration rather than modelled risk — the sensitivity and
 * stress-testing work is Phase 4, and presenting an estimate as a measurement
 * would be exactly the failure this application is built to avoid.
 */

import { h, type Child } from '../core/dom.ts'
import { onCleanup } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { fmtMoney, fmtMoneyCompact, fmtPct } from '../core/format.ts'
import {
  allocate,
  buildPositions,
  concentrationIndex,
  summarise,
  topNWeight,
} from '../calc/portfolio.ts'
import { api } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import { panel } from '../components/panel.ts'
import { emptyState, errorState, skeletonRows } from '../components/states.ts'
import { claimBadge } from '../components/claim.ts'
import type { Instrument, Quote } from '../domain/types.ts'

export function portfolioIntelPanel(options: { area?: string } = {}): HTMLElement {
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
    { pollMs: 45_000, staleMs: 180_000, label: 'Portfolio' },
  )
  onCleanup(resource.dispose)

  const statRow = (label: string, value: Child, cls = ''): HTMLElement =>
    h(
      'div',
      { class: 'pf-stat' },
      h('span', { class: 'pf-stat-label label', text: label }),
      h('span', { class: `pf-stat-value num ${cls}` }, value),
    )

  return panel(
    {
      eyebrow: 'Portfolio',
      title: 'Exposure',
      area: options.area ?? 'portfolio',
      className: 'panel-portfolio',
      actions: h('a', {
        class: 'btn btn-ghost btn-sm',
        attr: { href: '/portfolio' },
        text: 'Open',
      }),
    },
    () => {
      const lots = store.snapshot().lots
      if (lots.length === 0) {
        return emptyState({
          title: 'No positions yet',
          detail:
            'Add holdings to see allocation, concentration and exposure. Positions are stored in this browser and are never transmitted.',
          action: h('a', {
            class: 'btn btn-subtle btn-sm',
            attr: { href: '/portfolio' },
            text: 'Add positions',
          }),
        })
      }

      const state = resource.state()
      if (state.data === null && state.status === 'loading') return skeletonRows(5, { height: 20 })
      if (state.data === null) {
        return errorState({
          error: state.error,
          impact: 'Position values cannot be priced right now. Your holdings are unaffected.',
          onRetry: () => void resource.refresh(),
          compact: true,
        })
      }

      const quotes = new Map(state.data.quotes.map((q) => [q.symbol, q]))
      const instruments = new Map(state.data.instruments.map((i) => [i.symbol, i]))
      const positions = buildPositions({ lots, quotes, instruments })
      const summary = summarise(positions)
      const bySector = allocate(
        positions,
        (p) => p.sector ?? 'Unclassified',
        (p) => p.sector ?? 'Unclassified',
      )
      const hhi = concentrationIndex(positions)
      const top3 = topNWeight(positions, 3)
      const largestSector = bySector[0]

      return h(
        'div',
        { class: 'pf-summary' },
        h(
          'div',
          { class: 'pf-stats' },
          statRow('Total value', fmtMoneyCompact(summary.totalValue)),
          statRow(
            'Day P&L',
            `${fmtMoney(summary.dayPnl, { signed: true })}  ${fmtPct(summary.dayPnlPct)}`,
            summary.dayPnl >= 0 ? 'up' : 'down',
          ),
          statRow(
            'Total gain',
            `${fmtMoneyCompact(summary.totalGainLoss, { signed: true })}  ${fmtPct(summary.totalGainLossPct)}`,
            summary.totalGainLoss >= 0 ? 'up' : 'down',
          ),
          statRow('Positions', String(summary.positionCount)),
        ),

        h(
          'div',
          { class: 'pf-allocation' },
          h(
            'div',
            { class: 'section-label' },
            h('span', { class: 'label', text: 'Sector weight' }),
          ),
          h(
            'div',
            { class: 'alloc-bar', role: 'img', aria: { label: 'Sector allocation' } },
            ...bySector.slice(0, 8).map((slice) =>
              h('span', {
                class: 'alloc-seg',
                style: { width: `${slice.weight}%` },
                title: `${slice.label}: ${slice.weight.toFixed(1)}%`,
                data: { sector: slice.key },
              }),
            ),
          ),
          h(
            'ul',
            { class: 'alloc-legend' },
            ...bySector
              .slice(0, 4)
              .map((slice) =>
                h(
                  'li',
                  { class: 'alloc-legend-item' },
                  h('span', { class: 'alloc-swatch', data: { sector: slice.key } }),
                  h('span', { class: 'alloc-legend-label truncate', text: slice.label }),
                  h('span', {
                    class: 'alloc-legend-value num',
                    text: `${slice.weight.toFixed(1)}%`,
                  }),
                ),
              ),
          ),
        ),

        h(
          'div',
          { class: 'pf-observations' },
          h('div', { class: 'section-label' }, h('span', { class: 'label', text: 'Observations' })),
          largestSector && largestSector.weight > 30
            ? observation(
                'calculation',
                `${largestSector.weight.toFixed(0)}% of the book sits in ${largestSector.label.toLowerCase()}. That is a concentrated sector position, which means sector-level moves will dominate portfolio-level results.`,
              )
            : null,
          top3 !== null && top3 > 45
            ? observation(
                'calculation',
                `The three largest positions are ${top3.toFixed(0)}% of the book. Single-name risk is the dominant risk here, not market risk.`,
              )
            : null,
          hhi !== null
            ? observation(
                'calculation',
                `Herfindahl concentration index is ${hhi.toFixed(0)}. Above roughly 2,500 is conventionally read as concentrated; the threshold is a convention, not a rule.`,
              )
            : null,
          h('p', {
            class: 'pf-limitation meta',
            text: 'Factor exposure, rate and commodity sensitivity, and stress testing are Phase 4. They are absent rather than estimated, because a modelled sensitivity presented as a measurement is worse than no number at all.',
          }),
        ),
      )
    },
  )
}

function observation(kind: 'calculation' | 'interpretation', text: string): HTMLElement {
  return h('div', { class: 'pf-observation' }, claimBadge(kind), h('p', { class: 'prose', text }))
}
