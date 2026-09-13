/**
 * Multi-series time chart.
 *
 * The macro workspace's workhorse: several series of the same shape plotted
 * against a shared date axis, with a crosshair that reads every series at the
 * hovered date. That last part is the whole point — a macro question is almost
 * never "what is CPI?" but "what is CPI doing relative to core, and since
 * when?", and you cannot answer it by hovering one line at a time.
 *
 * Series may carry different observation dates and frequencies. Rather than
 * resampling — which would invent observations that were never published — each
 * series is drawn on its own dates, and the crosshair reports each series' most
 * recent observation at or before the hovered date, which is what the number
 * would have been on that day.
 */

import { linear, padDomain, ticks, timeTicks } from './scale.ts'

const NS = 'http://www.w3.org/2000/svg'

export interface TimePoint {
  /** Epoch milliseconds. */
  t: number
  value: number
}

export interface TimeSeries {
  key: string
  label: string
  points: readonly TimePoint[]
  /** Palette slot 0–5; picked by the caller so colours stay stable across renders. */
  colorIndex: number
  /** Secondary series are drawn thinner and quieter — context, not subject. */
  emphasis?: 'primary' | 'secondary'
}

export interface TimeSeriesOptions {
  /** Formats a value for the axis and the tooltip. */
  format?: (value: number) => string
  /** Draw a zero line when the domain crosses zero. */
  zeroLine?: boolean
}

export interface TimeSeriesChart {
  element: HTMLElement
  /**
   * The formatter can change with the data — a category whose series share a
   * unit prints percentages, one that does not prints a rebased index — so it
   * is supplied per update rather than fixed at construction.
   */
  update: (series: readonly TimeSeries[], options?: TimeSeriesOptions) => void
  destroy: () => void
}

const el = <K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(NS, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
  return node
}

/** The most recent point at or before `t`, or null if the series starts later. */
function valueAt(points: readonly TimePoint[], t: number): TimePoint | null {
  let lo = 0
  let hi = points.length - 1
  let found: TimePoint | null = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const point = points[mid] as TimePoint
    if (point.t <= t) {
      found = point
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

export function createTimeSeriesChart(options: TimeSeriesOptions = {}): TimeSeriesChart {
  let settings: TimeSeriesOptions = { ...options }
  const format = (value: number): string =>
    (settings.format ?? ((v: number) => v.toFixed(2)))(value)

  const root = document.createElement('div')
  root.className = 'chart chart-timeseries'

  const svg = el('svg', { class: 'chart-svg', preserveAspectRatio: 'none' })
  svg.setAttribute('role', 'img')
  root.appendChild(svg)

  const gridLayer = el('g', { class: 'chart-grid' })
  const lineLayer = el('g', { class: 'ts-lines' })
  const axisLayer = el('g', { class: 'chart-axis' })
  const hoverLayer = el('g', { class: 'chart-crosshair', opacity: '0' })
  const hoverLine = el('line', { class: 'chart-crosshair-line' })
  hoverLayer.appendChild(hoverLine)
  svg.append(gridLayer, lineLayer, axisLayer, hoverLayer)

  const tooltip = document.createElement('div')
  tooltip.className = 'chart-tooltip'
  root.appendChild(tooltip)

  const srSummary = document.createElement('p')
  srSummary.className = 'sr-only'
  root.appendChild(srSummary)

  let series: readonly TimeSeries[] = []
  let width = 0
  let height = 0
  let plot = { x: 0, y: 0, w: 0, h: 0 }
  let xScale = linear([0, 1], [0, 1])
  let dots: SVGCircleElement[] = []

  const resizeObserver = new ResizeObserver((entries) => {
    const box = entries[0]?.contentRect
    if (!box) return
    width = box.width
    height = box.height
    draw()
  })
  resizeObserver.observe(root)

  function draw(): void {
    const drawable = series.filter((s) => s.points.length > 1)
    if (width <= 0 || height <= 40 || drawable.length === 0) {
      gridLayer.replaceChildren()
      lineLayer.replaceChildren()
      axisLayer.replaceChildren()
      return
    }

    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.setAttribute('width', String(width))
    svg.setAttribute('height', String(height))

    const axisWidth = 52
    const axisHeight = 22
    plot = {
      x: 2,
      y: 10,
      w: Math.max(20, width - axisWidth - 2),
      h: Math.max(20, height - axisHeight - 10),
    }

    const allValues = drawable.flatMap((s) => s.points.map((p) => p.value))
    const allTimes = drawable.flatMap((s) => s.points.map((p) => p.t))
    const yDomain = padDomain([Math.min(...allValues), Math.max(...allValues)], 0.12)
    const xDomain: [number, number] = [Math.min(...allTimes), Math.max(...allTimes)]

    xScale = linear(xDomain, [plot.x, plot.x + plot.w])
    const y = linear(yDomain, [plot.y + plot.h, plot.y])

    // --- Grid and value axis --------------------------------------------------
    gridLayer.replaceChildren()
    axisLayer.replaceChildren()

    for (const value of ticks(yDomain, Math.max(2, Math.floor(plot.h / 46)))) {
      const py = Math.round(y(value)) + 0.5
      gridLayer.appendChild(
        el('line', { x1: plot.x, y1: py, x2: plot.x + plot.w, y2: py, class: 'chart-gridline' }),
      )
      const text = el('text', {
        x: plot.x + plot.w + 8,
        y: py,
        class: 'chart-axis-label',
        'dominant-baseline': 'middle',
      })
      text.textContent = format(value)
      axisLayer.appendChild(text)
    }

    if (settings.zeroLine && yDomain[0] < 0 && yDomain[1] > 0) {
      const py = Math.round(y(0)) + 0.5
      gridLayer.appendChild(
        el('line', { x1: plot.x, y1: py, x2: plot.x + plot.w, y2: py, class: 'chart-baseline' }),
      )
    }

    // --- Date axis ------------------------------------------------------------
    const sorted = [...new Set(allTimes)].sort((a, b) => a - b)
    for (const tick of timeTicks(sorted, Math.max(3, Math.floor(plot.w / 92)))) {
      const px = Math.round(xScale(tick.t)) + 0.5
      if (px < plot.x || px > plot.x + plot.w) continue
      gridLayer.appendChild(
        el('line', {
          x1: px,
          y1: plot.y,
          x2: px,
          y2: plot.y + plot.h,
          class: 'chart-gridline is-vertical',
        }),
      )
      const text = el('text', {
        x: px,
        y: plot.y + plot.h + 15,
        class: `chart-axis-label${tick.major ? ' is-major' : ''}`,
        'text-anchor': 'middle',
      })
      text.textContent = tick.label
      axisLayer.appendChild(text)
    }

    // --- Lines ----------------------------------------------------------------
    lineLayer.replaceChildren()
    dots = []
    // Secondary first, so the subject of the chart sits on top of its context.
    const ordered = [...drawable].sort(
      (a, b) => (a.emphasis === 'secondary' ? 0 : 1) - (b.emphasis === 'secondary' ? 0 : 1),
    )

    for (const entry of ordered) {
      let d = ''
      entry.points.forEach((p, i) => {
        d += `${i === 0 ? 'M' : 'L'}${xScale(p.t).toFixed(2)} ${y(p.value).toFixed(2)}`
      })
      const group = el('g', {
        class: `ts-series is-${entry.emphasis ?? 'primary'}`,
        'data-color': entry.colorIndex,
      })
      group.appendChild(el('path', { d, class: 'ts-line', fill: 'none' }))
      lineLayer.appendChild(group)

      const dot = el('circle', { r: 3.5, class: 'ts-dot', 'data-color': entry.colorIndex })
      dot.setAttribute('opacity', '0')
      hoverLayer.appendChild(dot)
      dots.push(dot)
    }

    const summary = drawable
      .map((s) => {
        const last = s.points[s.points.length - 1]
        return last ? `${s.label} ${format(last.value)}` : s.label
      })
      .join('; ')
    srSummary.textContent = `Time series chart. ${summary}.`
    svg.setAttribute('aria-label', srSummary.textContent)
  }

  function onMove(ev: PointerEvent): void {
    const drawable = series.filter((s) => s.points.length > 1)
    if (drawable.length === 0 || plot.w <= 0) return

    const rect = root.getBoundingClientRect()
    const px = Math.min(plot.x + plot.w, Math.max(plot.x, ev.clientX - rect.left))
    const t = xScale.invert(px)

    // Snap to the nearest observation on the densest series, so the crosshair
    // lands on real dates rather than between them.
    const dense = drawable.reduce((a, b) => (b.points.length > a.points.length ? b : a))
    const nearest = dense.points.reduce((best, p) =>
      Math.abs(p.t - t) < Math.abs(best.t - t) ? p : best,
    )
    const snapX = xScale(nearest.t)

    hoverLayer.setAttribute('opacity', '1')
    hoverLine.setAttribute('x1', String(snapX))
    hoverLine.setAttribute('y1', String(plot.y))
    hoverLine.setAttribute('x2', String(snapX))
    hoverLine.setAttribute('y2', String(plot.y + plot.h))

    tooltip.innerHTML = ''
    const title = document.createElement('div')
    title.className = 'chart-tooltip-time'
    title.textContent = new Date(nearest.t).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
    tooltip.appendChild(title)

    const list = document.createElement('dl')
    list.className = 'chart-tooltip-ohlc is-wide'
    const allValues = drawable.flatMap((s) => s.points.map((p) => p.value))
    const yDomain = padDomain([Math.min(...allValues), Math.max(...allValues)], 0.12)
    const y = linear(yDomain, [plot.y + plot.h, plot.y])

    drawable.forEach((entry, i) => {
      const point = valueAt(entry.points, nearest.t)
      const dot = dots[i]
      if (!point) {
        dot?.setAttribute('opacity', '0')
        return
      }
      if (dot) {
        dot.setAttribute('cx', String(snapX))
        dot.setAttribute('cy', String(y(point.value)))
        dot.setAttribute('opacity', '1')
      }
      const dt = document.createElement('dt')
      dt.className = 'ts-key'
      dt.dataset['color'] = String(entry.colorIndex)
      dt.textContent = entry.label
      const dd = document.createElement('dd')
      dd.className = 'num'
      dd.textContent = format(point.value)
      list.append(dt, dd)
    })
    tooltip.appendChild(list)
    tooltip.classList.add('is-visible')

    const tipWidth = tooltip.offsetWidth
    const flip = snapX + tipWidth + 20 > rect.width
    tooltip.style.transform = `translate(${Math.max(
      4,
      flip ? snapX - tipWidth - 12 : snapX + 12,
    )}px, ${plot.y + 4}px)`
  }

  function onLeave(): void {
    hoverLayer.setAttribute('opacity', '0')
    for (const dot of dots) dot.setAttribute('opacity', '0')
    tooltip.classList.remove('is-visible')
  }

  root.addEventListener('pointermove', onMove)
  root.addEventListener('pointerleave', onLeave)

  return {
    element: root,
    update(next, nextOptions) {
      series = next
      if (nextOptions) settings = { ...settings, ...nextOptions }
      onLeave()
      hoverLayer.replaceChildren(hoverLine)
      draw()
    },
    destroy() {
      resizeObserver.disconnect()
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointerleave', onLeave)
    },
  }
}
