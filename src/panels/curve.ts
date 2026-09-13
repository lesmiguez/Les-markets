/**
 * Treasury yield curve panel.
 *
 * The comparison selector is the point of the panel. A curve on its own tells
 * you the level; a curve against a month ago tells you whether the market has
 * repriced policy, repriced growth, or simply shifted — and those have
 * different consequences for everything else on the screen.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { fmtDate, fmtYield } from '../core/format.ts'
import { api } from '../providers/client.ts'
import { createCurveChart, type CurveSeries } from '../charts/curve.ts'
import { panel } from '../components/panel.ts'
import { errorState, skeletonBlock } from '../components/states.ts'
import { provenanceChip } from '../components/provenance.ts'
import { teachButton } from '../components/teach.ts'
import type { CurveComparison } from '../domain/types.ts'

const COMPARISONS: Array<{ id: CurveComparison; label: string; title: string }> = [
  { id: '1D', label: '1D', title: 'One day ago' },
  { id: '1W', label: '1W', title: 'One week ago' },
  { id: '1M', label: '1M', title: 'One month ago' },
  { id: '1Y', label: '1Y', title: 'One year ago' },
]

export function yieldCurvePanel(
  options: { area?: string; showSpreads?: boolean; full?: boolean } = {},
): HTMLElement {
  const selected = signal<Set<CurveComparison>>(new Set<CurveComparison>(['1M']))

  const resource = createResource((abort) => api.macro.yieldCurve(abort), {
    pollMs: 300_000,
    staleMs: 900_000,
    label: 'Yield curve',
  })
  onCleanup(resource.dispose)

  const chart = createCurveChart()
  onCleanup(chart.destroy)

  const toggle = (id: CurveComparison): void => {
    const next = new Set(selected())
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected.set(next)
  }

  const tenorTable = (): HTMLElement | null => {
    const data = resource.data()
    if (!data) return null
    const comparison = [...selected()][0]
    const prior = comparison ? data.comparisons[comparison] : undefined

    return h(
      'div',
      { class: 'curve-tenors' },
      ...data.current.points.map((point) => {
        const before = prior?.points.find((p) => p.tenor === point.tenor)
        const deltaBps = before ? (point.yield - before.yield) * 100 : null
        return h(
          'div',
          { class: 'curve-tenor' },
          h('span', { class: 'curve-tenor-label label', text: point.tenor }),
          h('span', { class: 'curve-tenor-yield num', text: fmtYield(point.yield) }),
          deltaBps !== null
            ? h('span', {
                class: `curve-tenor-delta num ${deltaBps >= 0 ? 'up' : 'down'}`,
                text: `${deltaBps >= 0 ? '+' : '−'}${Math.abs(deltaBps).toFixed(0)}`,
              })
            : null,
        )
      }),
    )
  }

  const spreads = (): HTMLElement | null => {
    if (options.showSpreads === false) return null
    const data = resource.data()
    if (!data?.spreads?.length) return null

    return h(
      'div',
      { class: 'curve-spreads' },
      ...data.spreads.map((spread) =>
        h(
          'div',
          { class: 'curve-spread', title: spread.description },
          h(
            'div',
            { class: 'curve-spread-head' },
            h('span', { class: 'label', text: spread.label }),
            teachButton(spread.key, {
              value: `${(spread.value * 100).toFixed(0)}bp`,
              label: spread.label,
            }),
          ),
          h('span', {
            class: `curve-spread-value num ${spread.value >= 0 ? 'up' : 'down'}`,
            text: `${spread.value >= 0 ? '+' : '−'}${Math.abs(spread.value * 100).toFixed(0)}bp`,
          }),
          h('span', {
            class: `curve-spread-change num ${spread.change >= 0 ? 'up' : 'down'}`,
            text: `${spread.change >= 0 ? '+' : '−'}${Math.abs(spread.change * 100).toFixed(1)} on the day`,
          }),
        ),
      ),
    )
  }

  return panel(
    {
      eyebrow: 'Rates',
      title: 'U.S. Treasury yield curve',
      area: options.area ?? 'macro',
      className: `panel-curve${options.full ? ' is-full' : ''}`,
      meta: () => {
        const data = resource.data()
        return data
          ? h(
              'span',
              { class: 'panel-meta-row' },
              h('span', { class: 'meta', text: `Par curve, ${fmtDate(data.current.date, true)}` }),
              provenanceChip(data.current.provenance, { compact: true }),
            )
          : null
      },
      actions: h(
        'div',
        { class: 'curve-compare' },
        h('span', { class: 'label curve-compare-label', text: 'Compare' }),
        ...COMPARISONS.map((comparison) =>
          h('button', {
            class: () => `chip${selected().has(comparison.id) ? ' is-selected' : ''}`,
            attr: { type: 'button' },
            aria: { pressed: () => String(selected().has(comparison.id)) },
            title: comparison.title,
            text: comparison.label,
            on: { click: () => toggle(comparison.id) },
          }),
        ),
      ),
    },

    h(
      'div',
      { class: 'curve-layout' },
      h('div', { class: 'curve-stage' }, chart.element, () => {
        const state = resource.state()
        if (state.data === null && state.status === 'loading') {
          return h('div', { class: 'chart-overlay' }, skeletonBlock('100%'))
        }
        if (state.data === null) {
          return h(
            'div',
            { class: 'chart-overlay' },
            errorState({
              error: state.error,
              impact: 'The yield curve is unavailable.',
              onRetry: () => void resource.refresh(),
            }),
          )
        }

        const series: CurveSeries[] = [
          { key: 'current', label: 'Today', curve: state.data.current, emphasis: 'primary' },
        ]
        for (const comparison of COMPARISONS) {
          if (!selected().has(comparison.id)) continue
          const curve = state.data.comparisons[comparison.id]
          if (curve)
            series.push({
              key: comparison.id,
              label: comparison.title,
              curve,
              emphasis: 'secondary',
            })
        }
        chart.update(series)
        return null
      }),
      () => tenorTable(),
      () => spreads(),
    ),
  )
}
