/**
 * Macro dashboard.
 *
 * Seven categories, one of which — Rates — leads with the Treasury curve
 * because that is where the cross-asset information density is highest.
 *
 * Series cards show the latest print, the change on the prior print, and the
 * year-over-year move, with a sparkline for shape. Colour follows *polarity*
 * rather than direction: rising unemployment and rising credit spreads are
 * red, because a macro dashboard where "up is green" misleads on half its
 * series.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { EMPTY, fmtDate } from '../core/format.ts'
import { fmtMacroChange, fmtMacroValue } from '../domain/macroFormat.ts'
import type { Router } from '../core/router.ts'
import type { MacroCategory, MacroSeries } from '../domain/types.ts'
import { api } from '../providers/client.ts'
import { extent, percentileRank } from '../calc/series.ts'
import { sparkline } from '../charts/sparkline.ts'
import { panel } from '../components/panel.ts'
import { emptyState, errorState, skeletonRows } from '../components/states.ts'
import { provenanceChip } from '../components/provenance.ts'
import { rangeBar } from '../components/value.ts'
import { hasTopic, teachButton } from '../components/teach.ts'
import { yieldCurvePanel } from '../panels/curve.ts'
import { macroHistoryPanel } from '../panels/macroHistory.ts'

const CATEGORIES: Array<{ id: MacroCategory; label: string; blurb: string }> = [
  { id: 'rates', label: 'Rates', blurb: 'The curve, policy expectations and credit spreads.' },
  { id: 'inflation', label: 'Inflation', blurb: 'CPI and PCE, headline and core.' },
  { id: 'growth', label: 'Growth', blurb: 'Output, production, retail activity and surveys.' },
  { id: 'labor', label: 'Labor', blurb: 'Employment, wages and weekly claims.' },
  { id: 'commodities', label: 'Commodities', blurb: 'Energy, metals and industrial inputs.' },
  { id: 'fx', label: 'FX', blurb: 'The dollar, broad and quoted.' },
  {
    id: 'liquidity',
    label: 'Liquidity',
    blurb: 'Money, the Federal Reserve balance sheet and fiscal position.',
  },
]

const formatValue = (series: MacroSeries, value: number): string =>
  fmtMacroValue(series.meta, value)

const formatChange = (series: MacroSeries, change: number | null): string =>
  fmtMacroChange(series.meta, change)

function changeClass(series: MacroSeries, change: number | null): string {
  if (change === null || Math.abs(change) < 1e-9) return 'flat'
  const rising = change > 0
  if (series.meta.polarity === 'neutral') return rising ? 'up' : 'down'
  const good = series.meta.polarity === 'positive' ? rising : !rising
  return good ? 'up' : 'down'
}

function seriesCard(series: MacroSeries): HTMLElement {
  const latest = series.latest
  const values = series.observations.map((o) => o.value)
  const teachKey = series.meta.sourceId ?? series.meta.id

  return h(
    'article',
    { class: 'macro-card', title: series.meta.description },
    h(
      'div',
      { class: 'macro-card-head' },
      h('span', { class: 'macro-card-name truncate', text: series.meta.shortName }),
      // Both, never one or the other. The teach button is an affordance; the
      // provenance chip is the claim about where the number came from, and a
      // card that drops it because it happens to have an explainer would sit
      // in a row of DEMO-marked neighbours looking more authoritative than
      // them while being exactly as synthetic.
      h(
        'div',
        { class: 'macro-card-marks' },
        hasTopic(teachKey)
          ? teachButton(teachKey, {
              value: latest ? formatValue(series, latest.value) : undefined,
              label: series.meta.shortName,
            })
          : null,
        provenanceChip(series.provenance, { compact: true }),
      ),
    ),
    h(
      'div',
      { class: 'macro-card-figures' },
      h('span', {
        class: 'macro-card-value num',
        text: latest ? formatValue(series, latest.value) : '—',
      }),
      h('span', {
        class: `macro-card-change num ${changeClass(series, series.change)}`,
        text: formatChange(series, series.change),
      }),
    ),
    h(
      'div',
      { class: 'macro-card-spark' },
      sparkline(values.slice(-60), { width: 132, height: 30 }),
    ),
    h(
      'div',
      { class: 'macro-card-foot' },
      h('span', { class: 'meta truncate', text: series.meta.units }),
      latest ? h('span', { class: 'meta', text: fmtDate(latest.date, true) }) : null,
    ),
    series.yoy !== null
      ? h(
          'div',
          { class: 'macro-card-yoy' },
          h('span', { class: 'label', text: 'YoY' }),
          h('span', {
            class: `num ${changeClass(series, series.yoy)}`,
            text: formatChange(series, series.yoy),
          }),
        )
      : null,
  )
}

/**
 * One row of range context.
 *
 * The question a level answers on its own is "what is it?". The question this
 * row answers is "is that high?" — which is the one a reader actually has, and
 * which the current print cannot answer without its own distribution behind it.
 */
function rangeRow(series: MacroSeries): HTMLElement | null {
  const latest = series.latest
  if (!latest) return null

  const values = series.observations.map((o) => o.value)
  const span = extent(values)
  if (!span) return null

  const rank = percentileRank(values, latest.value)

  // A month and a year back, measured in observations rather than in days, so a
  // quarterly series steps by quarters and a daily one by trading days.
  const perYear: Record<string, number> = {
    daily: 252,
    weekly: 52,
    monthly: 12,
    quarterly: 4,
    annual: 1,
  }
  const periods = perYear[series.meta.frequency] ?? 12
  const back = (n: number): number | null => {
    const index = values.length - 1 - n
    return index >= 0 ? (values[index] as number) : null
  }
  const monthAgo = back(Math.max(1, Math.round(periods / 12)))
  const yearAgo = back(periods)

  const delta = (prior: number | null): HTMLElement =>
    h('span', {
      class: `range-row-delta num ${prior === null ? 'flat' : changeClass(series, latest.value - prior)}`,
      text: prior === null ? EMPTY : formatChange(series, latest.value - prior),
    })

  return h(
    'div',
    { class: 'range-row' },
    h('span', { class: 'range-row-name truncate', text: series.meta.shortName }),
    h('span', { class: 'range-row-value num', text: formatValue(series, latest.value) }),
    delta(monthAgo),
    delta(yearAgo),
    h(
      'div',
      { class: 'range-row-track' },
      rangeBar(latest.value, span[0], span[1], { showLabels: true }),
    ),
    h('span', {
      class: 'range-row-rank num meta',
      title: 'Percentile of the current print within the history served.',
      text: rank === null ? EMPTY : `${rank.toFixed(0)}th`,
    }),
  )
}

export function macroView(router: Router<unknown>): HTMLElement {
  const path = router.location().path
  const fromPath = path.split('/')[2] as MacroCategory | undefined
  const category = signal<MacroCategory>(
    CATEGORIES.some((c) => c.id === fromPath) ? (fromPath as MacroCategory) : 'rates',
  )

  const resource = createResource((abort) => api.macro.catalogue(category(), abort), {
    pollMs: 600_000,
    staleMs: 1_800_000,
    label: 'Macro catalogue',
  })
  onCleanup(resource.dispose)

  let current = category.peek()
  const select = (next: MacroCategory): void => {
    if (next === current) return
    current = next
    category.set(next)
    router.navigate(`/macro/${next}`, { replace: true })
    void resource.refresh()
  }

  const active = (): (typeof CATEGORIES)[number] =>
    CATEGORIES.find((c) => c.id === category()) ?? (CATEGORIES[0] as (typeof CATEGORIES)[number])

  return h(
    'div',
    { class: 'view view-macro' },

    h(
      'div',
      { class: 'view-head' },
      h(
        'div',
        { class: 'view-head-titles' },
        h('span', { class: 'label', text: 'Macro' }),
        h('h1', { class: 'view-title', text: () => active().label }),
        h('p', { class: 'view-blurb', text: () => active().blurb }),
      ),
      h(
        'div',
        // Underlined, like the company sections and the portfolio accounts:
        // these are mutually exclusive views of the screen. The track variant
        // is kept for parameter switches — a timeframe, a heat-map
        // granularity — where the control changes how one view is drawn rather
        // than which view you are on.
        { class: 'tabs is-underlined', role: 'tablist', aria: { label: 'Macro categories' } },
        ...CATEGORIES.map((item) =>
          h('button', {
            class: () => `tab${category() === item.id ? ' is-selected' : ''}`,
            attr: { type: 'button', role: 'tab' },
            aria: { selected: () => String(category() === item.id) },
            text: item.label,
            on: { click: () => select(item.id) },
          }),
        ),
      ),
    ),

    // Rates leads with the curve; every other category leads with its history.
    () => (category() === 'rates' ? yieldCurvePanel({ area: 'curve', full: true }) : null),

    macroHistoryPanel({
      series: () => resource.data() ?? [],
      categoryLabel: () => active().label,
      loading: () => resource.state().data === null && resource.state().status === 'loading',
    }),

    panel({ title: () => `${active().label} series`, className: 'panel-macro-series' }, () => {
      const state = resource.state()
      if (state.data === null && state.status === 'loading') {
        return h(
          'div',
          { class: 'macro-grid' },
          skeletonRows(8, { height: 92, widths: [100, 100, 100, 100] }),
        )
      }
      if (state.data === null) {
        return errorState({
          error: state.error,
          impact: 'Macro series are unavailable.',
          onRetry: () => void resource.refresh(),
        })
      }
      if (state.data.length === 0) {
        return emptyState({
          title: 'No series in this category',
          detail: 'The configured macro provider does not serve series in this category yet.',
        })
      }
      return h('div', { class: 'macro-grid' }, ...state.data.map(seriesCard))
    }),

    panel(
      {
        eyebrow: 'Context',
        title: 'Where each series sits in its own range',
        meta: h('span', {
          class: 'meta',
          text: 'Position of the current print within the full history this provider serves, with the move over one month and one year.',
        }),
        className: 'panel-macro-ranges',
        flush: true,
      },
      () => {
        const state = resource.state()
        if (state.data === null) return skeletonRows(5, { height: 26 })
        if (state.data.length === 0) return null
        return h(
          'div',
          { class: 'range-rows' },
          ...state.data.map(rangeRow).filter((row): row is HTMLElement => row !== null),
        )
      },
    ),
  )
}
