/**
 * Primary chart panel.
 *
 * Wraps the reusable price chart with a symbol header, a timeframe control and
 * the period statistics a reader wants next to a chart rather than under it.
 * Used on the home page for the index, and on the company page for the stock.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { createResource } from '../core/async.ts'
import { fmtChange, fmtPct, fmtPrice, fmtVolume } from '../core/format.ts'
import { maxDrawdown, totalReturn } from '../calc/series.ts'
import { api } from '../providers/client.ts'
import { createPriceChart } from '../charts/price.ts'
import { panel, segmented } from '../components/panel.ts'
import { errorState, skeletonBlock } from '../components/states.ts'
import { provenanceChip } from '../components/provenance.ts'
import type { Timeframe } from '../domain/types.ts'

const TIMEFRAMES: readonly Timeframe[] = ['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y']

export interface ChartPanelOptions {
  symbol: string
  title: string
  subtitle?: string
  area?: string
  defaultTimeframe?: Timeframe
  /** Hide the panel header — for embedding under a company header. */
  bare?: boolean
  decimals?: number
}

export function chartPanel(options: ChartPanelOptions): HTMLElement {
  const timeframe = signal<Timeframe>(options.defaultTimeframe ?? '1Y')

  const resource = createResource(
    (abort) => api.market.series(options.symbol, timeframe(), abort),
    {
      pollMs: 60_000,
      staleMs: 180_000,
      label: `${options.symbol} series`,
    },
  )
  onCleanup(resource.dispose)

  const chart = createPriceChart({
    volume: true,
    area: true,
    baseline: timeframe.peek() === '1D',
    label: options.title,
  })
  onCleanup(chart.destroy)

  let currentTimeframe: Timeframe = timeframe.peek()
  const onTimeframe = (next: Timeframe): void => {
    if (next === currentTimeframe) return
    currentTimeframe = next
    timeframe.set(next)
    void resource.refresh()
  }

  /** Period statistics computed from the same bars the chart drew. */
  const stats = (): HTMLElement | null => {
    const series = resource.data()
    if (!series || series.bars.length < 2) return null

    const closes = series.bars.map((b) => b.c)
    const first = series.baseline ?? (closes[0] as number)
    const last = closes[closes.length - 1] as number
    const change = last - first
    const changePct = first !== 0 ? (change / first) * 100 : 0
    const high = Math.max(...series.bars.map((b) => b.h))
    const low = Math.min(...series.bars.map((b) => b.l))
    const volume = series.bars.reduce((acc, b) => acc + (b.v ?? 0), 0)
    const drawdown = maxDrawdown(closes)
    const period = totalReturn(closes)

    const cell = (label: string, value: string, cls = ''): HTMLElement =>
      h(
        'div',
        { class: 'chart-stat' },
        h('span', { class: 'chart-stat-label label', text: label }),
        h('span', { class: `chart-stat-value num ${cls}`, text: value }),
      )

    return h(
      'div',
      { class: 'chart-stats' },
      cell('Last', fmtPrice(last, { decimals: options.decimals ?? 2 })),
      cell(
        'Change',
        `${fmtChange(change, { decimals: options.decimals ?? 2 })}  ${fmtPct(changePct)}`,
        change >= 0 ? 'up' : 'down',
      ),
      cell('High', fmtPrice(high, { decimals: options.decimals ?? 2 })),
      cell('Low', fmtPrice(low, { decimals: options.decimals ?? 2 })),
      volume > 0 ? cell('Volume', fmtVolume(volume)) : null,
      drawdown !== null && timeframe() !== '1D'
        ? cell('Max drawdown', fmtPct(drawdown), 'down')
        : null,
      period !== null && timeframe() !== '1D'
        ? cell('Period return', fmtPct(period), period >= 0 ? 'up' : 'down')
        : null,
    )
  }

  const stage = h('div', { class: 'chart-stage' }, chart.element, () => {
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
          impact: 'The price series is unavailable.',
          onRetry: () => void resource.refresh(),
        }),
      )
    }
    chart.update(state.data.bars, timeframe() === '1D' ? state.data.baseline : undefined)
    return null
  })

  const controls = segmented<Timeframe>([...TIMEFRAMES], () => timeframe(), onTimeframe, {
    ariaLabel: 'Chart timeframe',
  })

  /**
   * The series' own source, stated on the chart.
   *
   * This is not decoration. The current quote and the price history are two
   * different observations, and on a free Alpaca account they come from two
   * different feeds by design: a quote is `current` intent and resolves to IEX
   * in real time, while bars are `context` intent and resolve to the
   * consolidated tape fifteen minutes behind. They can also come from entirely
   * different providers — if the live bars request fails, the registry serves
   * the demo engine's synthetic history and marks it `degraded`.
   *
   * The company page renders this panel `bare`, and that branch used to drop
   * the chip the framed branch has always shown. The result was a chart with no
   * source at all sitting directly beneath a header labelled `LIVE · IEX`,
   * which reads as one claim covering both. It is the one place in the product
   * where a synthetic series could be mistaken for a live one.
   */
  const sourceChip = (): HTMLElement | null => {
    const series = resource.data()
    return series ? provenanceChip(series.provenance, { compact: true }) : null
  }

  if (options.bare) {
    return h(
      'div',
      { class: 'chart-panel is-bare' },
      h('div', { class: 'chart-toolbar' }, () => stats(), () => sourceChip(), controls),
      stage,
    )
  }

  return panel(
    {
      title: options.title,
      ...(options.subtitle ? { eyebrow: options.subtitle } : {}),
      area: options.area ?? 'chart',
      className: 'panel-chart',
      actions: controls,
      meta: () => sourceChip(),
    },
    h('div', { class: 'chart-panel' }, () => stats(), stage),
  )
}
