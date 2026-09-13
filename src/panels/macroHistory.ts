/**
 * Macro category history.
 *
 * The analytical centre of every macro screen. A macro series' current print is
 * rarely the interesting thing; the interesting thing is its path, and its path
 * relative to the other series in its family — headline against core, two-year
 * against ten-year, claims against payrolls.
 *
 * Everything here is drawn from the observations the provider already returns.
 * Nothing is resampled, interpolated or extended: where a series is quarterly
 * and its neighbour is daily, both are drawn on their own dates.
 *
 * Where the series share a unit and a comparable magnitude they are plotted in
 * their native units, because "4.60%" is information and "112.4" is not. Where
 * they do not — a dollar index beside a barrel of crude — every series is
 * rebased to 100 at the start of the window, and the panel says so rather than
 * leaving the reader to infer it from the axis.
 */

import { h } from '../core/dom.ts'
import { onCleanup, signal } from '../core/signal.ts'
import { fmtCompact, fmtDate, fmtPrice } from '../core/format.ts'
import type { MacroSeries } from '../domain/types.ts'
import { createTimeSeriesChart, type TimeSeries } from '../charts/timeseries.ts'
import { panel, segmented } from '../components/panel.ts'
import { emptyState, skeletonBlock } from '../components/states.ts'

export type HistoryWindow = '1Y' | '3Y' | '5Y'

const WINDOWS: HistoryWindow[] = ['1Y', '3Y', '5Y']
const WINDOW_YEARS: Record<HistoryWindow, number> = { '1Y': 1, '3Y': 3, '5Y': 5 }
const YEAR_MS = 365.25 * 86_400_000

/**
 * The longest window in which every series in the category actually has data.
 *
 * Series in one family often carry very different histories — a daily market
 * rate may go back a year where a monthly policy rate goes back six. Opening on
 * five years then shows one long line and four crowded into the right-hand
 * fifth, which reads as a broken chart rather than as an honest one. Opening on
 * the common window puts every series on an equal footing; the longer windows
 * stay one click away for a reader who wants the deeper history.
 */
export function defaultWindow(source: readonly MacroSeries[]): HistoryWindow {
  if (source.length === 0) return '5Y'

  const latest = Math.max(
    ...source.map((s) => (s.latest ? Date.parse(s.latest.date) : Number.NEGATIVE_INFINITY)),
  )
  const earliestOfAll = Math.max(
    ...source.map((s) => {
      const first = s.observations[0]
      return first ? Date.parse(first.date) : Number.POSITIVE_INFINITY
    }),
  )
  if (!Number.isFinite(latest) || !Number.isFinite(earliestOfAll)) return '5Y'

  // A tolerance of one monthly step. Sixty monthly observations span fifty-nine
  // months, which everyone calls five years; without the tolerance that series
  // would fall a month short and open on three.
  const covered = (latest - earliestOfAll + 45 * 86_400_000) / YEAR_MS
  const widest = [...WINDOWS].reverse().find((w) => WINDOW_YEARS[w] <= covered)
  return widest ?? '1Y'
}

/**
 * Whether a set of series can share a native-units axis.
 *
 * Two conditions: one unit kind between them, and magnitudes close enough that
 * the smaller series is not flattened into the axis. A ratio of eight is about
 * where a line stops being readable as a shape.
 */
export function sharesAnAxis(series: readonly MacroSeries[]): boolean {
  const kinds = new Set(series.map((s) => s.meta.unitKind))
  if (kinds.size !== 1) return false

  const magnitudes = series
    .map((s) => Math.abs(s.latest?.value ?? 0))
    .filter((v) => v > 1e-9)
    .sort((a, b) => a - b)
  const lo = magnitudes[0]
  const hi = magnitudes[magnitudes.length - 1]
  if (lo === undefined || hi === undefined) return true
  return hi / lo <= 8
}

function formatterFor(series: readonly MacroSeries[], rebased: boolean): (value: number) => string {
  if (rebased) return (v) => v.toFixed(0)
  switch (series[0]?.meta.unitKind) {
    case 'percent':
      return (v) => `${v.toFixed(2)}%`
    case 'count':
      return (v) => fmtCompact(v * 1000, { decimals: 0 })
    case 'level':
      return (v) => fmtPrice(v, { decimals: v >= 1000 ? 0 : 2 })
    default:
      return (v) => fmtPrice(v, { decimals: 1 })
  }
}

interface Windowed {
  data: TimeSeries[]
  rebased: boolean
  from: number | null
}

function buildWindow(source: readonly MacroSeries[], years: number): Windowed {
  if (source.length === 0) return { data: [], rebased: false, from: null }

  const latest = Math.max(
    ...source.map((s) => (s.latest ? Date.parse(s.latest.date) : Number.NEGATIVE_INFINITY)),
  )
  const cutoff = latest - years * YEAR_MS
  const rebased = !sharesAnAxis(source)

  const data: TimeSeries[] = source.map((s, index) => {
    const points = s.observations
      .map((o) => ({ t: Date.parse(o.date), value: o.value }))
      .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.value) && p.t >= cutoff)

    const base = points[0]?.value
    const scaled =
      rebased && base !== undefined && Math.abs(base) > 1e-9
        ? points.map((p) => ({ t: p.t, value: (p.value / base) * 100 }))
        : points

    return {
      key: s.meta.id,
      label: s.meta.shortName,
      points: scaled,
      colorIndex: index % 6,
      emphasis: index === 0 ? 'primary' : 'secondary',
    }
  })

  const starts = data.flatMap((s) => (s.points[0] ? [s.points[0].t] : []))
  return { data, rebased, from: starts.length > 0 ? Math.min(...starts) : null }
}

export function macroHistoryPanel(options: {
  series: () => readonly MacroSeries[]
  categoryLabel: () => string
  loading: () => boolean
}): HTMLElement {
  // Null until the reader picks one, so the panel follows the data's own
  // coverage as the category changes rather than sticking on a window that
  // suited the last one.
  const picked = signal<HistoryWindow | null>(null)
  const window = (): HistoryWindow => picked() ?? defaultWindow(options.series())

  const chart = createTimeSeriesChart()
  onCleanup(chart.destroy)

  const view = (): Windowed & { source: readonly MacroSeries[] } => {
    const source = options.series()
    return { ...buildWindow(source, WINDOW_YEARS[window()]), source }
  }

  const legend = (): HTMLElement | null => {
    const { data, rebased, source } = view()
    if (data.length === 0) return null
    const format = formatterFor(source, rebased)

    return h(
      'div',
      { class: 'ts-legend' },
      ...data.map((entry, index) => {
        const last = entry.points[entry.points.length - 1]
        return h(
          'div',
          { class: 'ts-legend-item', data: { color: String(entry.colorIndex) } },
          h('span', { class: 'ts-swatch' }),
          h('span', {
            class: 'ts-legend-label truncate',
            text: source[index]?.meta.shortName ?? entry.label,
          }),
          h('span', { class: 'ts-legend-value num', text: last ? format(last.value) : '—' }),
        )
      }),
    )
  }

  return panel(
    {
      eyebrow: 'History',
      title: () =>
        `${options.categoryLabel()} since ${new Date().getFullYear() - WINDOW_YEARS[window()]}`,
      meta: () => {
        const { rebased, from, source } = view()
        if (source.length === 0) return null
        return h('span', {
          class: 'meta',
          text: rebased
            ? `Rebased to 100 at ${from ? fmtDate(new Date(from).toISOString(), true) : 'the start of the window'} — these series do not share a unit.`
            : (source[0]?.meta.units ?? ''),
        })
      },
      className: 'panel-macro-history',
      actions: segmented<HistoryWindow>(WINDOWS, window, (next) => picked.set(next), {
        ariaLabel: 'History window',
      }),
    },

    h(
      'div',
      { class: 'ts-wrap' },
      h('div', { class: 'chart-stage ts-stage' }, chart.element, () => {
        if (options.loading()) return h('div', { class: 'chart-overlay' }, skeletonBlock('100%'))

        const { data, rebased, source } = view()
        if (source.length === 0) {
          return h(
            'div',
            { class: 'chart-overlay' },
            emptyState({
              title: 'No history to plot',
              detail:
                'The configured macro provider serves no series in this category. Connecting one in Settings will populate this chart.',
            }),
          )
        }
        chart.update(data, { format: formatterFor(source, rebased) })
        return null
      }),
      () => legend(),
    ),
  )
}
