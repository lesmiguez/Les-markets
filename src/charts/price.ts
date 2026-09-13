/**
 * The primary price chart.
 *
 * Hand-built SVG. Reused everywhere a price series appears — the home cockpit,
 * company intelligence, macro series — so its behaviour is learned once.
 *
 * Design notes
 *   - The price axis sits on the right, where a trading screen puts it, so the
 *     left edge of the plot aligns with the panel's content column.
 *   - Volume is drawn behind the price at low contrast. It is context, not a
 *     second subject; giving it its own axis would be noise.
 *   - The crosshair snaps to the nearest bar and reports that bar's values.
 *     A crosshair that floats between data points invites misreading.
 *   - Colour encodes the period's direction against its own baseline, so a
 *     chart's tint answers "up or down over this window?" before it is read.
 */

import type { Bar } from '../domain/types.ts'
import { fmtDate, fmtPrice, fmtTime, fmtVolume, fmtPct } from '../core/format.ts'
import { extent } from '../calc/series.ts'
import { includeValue, linear, padDomain, ticks, timeTicks } from './scale.ts'

const NS = 'http://www.w3.org/2000/svg'

export interface PriceChartOptions {
  /** Show volume bars behind the price. */
  volume?: boolean
  /** Draw a dashed reference line (previous close on a 1D chart). */
  baseline?: boolean
  /** Fill under the line. */
  area?: boolean
  /** Height reserved for the time axis. 0 hides it. */
  axisHeight?: number
  /** Width reserved for the price axis. 0 hides it. */
  axisWidth?: number
  /** Accessible description prefix. */
  label?: string
  /** Force a colour instead of deriving it from direction. */
  accent?: 'auto' | 'accent'
  /** Minimum pixel height before the chart declines to render. */
  minHeight?: number
}

export interface PriceChart {
  element: HTMLElement
  update: (bars: readonly Bar[], baseline?: number) => void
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

let gradientSeq = 0

export function createPriceChart(options: PriceChartOptions = {}): PriceChart {
  const {
    volume = true,
    baseline: showBaseline = false,
    area = true,
    axisHeight = 20,
    axisWidth = 52,
    label = 'Price',
    accent = 'auto',
    minHeight = 60,
  } = options

  const gradientId = `les-grad-${++gradientSeq}`

  const root = document.createElement('div')
  root.className = 'chart'

  const svg = el('svg', { class: 'chart-svg', preserveAspectRatio: 'none' })
  svg.setAttribute('role', 'img')
  root.appendChild(svg)

  // Layers, back to front. Order here is the paint order.
  const defs = el('defs')
  const gradient = el('linearGradient', { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' })
  const stopTop = el('stop', { offset: '0%', 'stop-color': 'currentColor', 'stop-opacity': '0.16' })
  const stopBottom = el('stop', {
    offset: '100%',
    'stop-color': 'currentColor',
    'stop-opacity': '0',
  })
  gradient.append(stopTop, stopBottom)
  defs.appendChild(gradient)

  const gridLayer = el('g', { class: 'chart-grid' })
  const volumeLayer = el('g', { class: 'chart-volume' })
  const areaPath = el('path', { class: 'chart-area', fill: `url(#${gradientId})` })
  const linePath = el('path', { class: 'chart-line', fill: 'none' })
  const baselinePath = el('line', { class: 'chart-baseline' })
  const axisLayer = el('g', { class: 'chart-axis' })
  const crosshairLayer = el('g', { class: 'chart-crosshair', opacity: '0' })
  const crossX = el('line', { class: 'chart-crosshair-line' })
  const crossY = el('line', { class: 'chart-crosshair-line' })
  const crossDot = el('circle', { class: 'chart-crosshair-dot', r: '3' })
  const crossLabel = el('g', { class: 'chart-crosshair-label' })
  const crossLabelBox = el('rect', { rx: '2', height: '15' })
  const crossLabelText = el('text', { 'dominant-baseline': 'middle' })
  crossLabel.append(crossLabelBox, crossLabelText)
  crosshairLayer.append(crossX, crossY, crossDot, crossLabel)

  svg.append(
    defs,
    gridLayer,
    volumeLayer,
    areaPath,
    linePath,
    baselinePath,
    axisLayer,
    crosshairLayer,
  )

  const tooltip = document.createElement('div')
  tooltip.className = 'chart-tooltip'
  tooltip.setAttribute('aria-hidden', 'true')
  root.appendChild(tooltip)

  const srSummary = document.createElement('p')
  srSummary.className = 'sr-only'
  root.appendChild(srSummary)

  // --- State -----------------------------------------------------------------
  let bars: readonly Bar[] = []
  let baselineValue: number | undefined
  let width = 0
  let height = 0
  let plot = { x: 0, y: 0, w: 0, h: 0 }
  let xs: number[] = []
  let ys: number[] = []
  let priceDecimals = 2

  const resizeObserver = new ResizeObserver((entries) => {
    const box = entries[0]?.contentRect
    if (!box) return
    if (Math.abs(box.width - width) < 1 && Math.abs(box.height - height) < 1) return
    width = box.width
    height = box.height
    draw()
  })
  resizeObserver.observe(root)

  // --- Drawing ---------------------------------------------------------------

  function draw(): void {
    if (width <= 0 || height < minHeight || bars.length === 0) {
      svg.setAttribute('viewBox', `0 0 ${Math.max(1, width)} ${Math.max(1, height)}`)
      linePath.setAttribute('d', '')
      areaPath.setAttribute('d', '')
      gridLayer.replaceChildren()
      axisLayer.replaceChildren()
      volumeLayer.replaceChildren()
      return
    }

    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.setAttribute('width', String(width))
    svg.setAttribute('height', String(height))

    plot = {
      x: 0,
      y: 4,
      w: Math.max(10, width - axisWidth),
      h: Math.max(10, height - axisHeight - 4),
    }

    const closes = bars.map((b) => b.c)
    const first = closes[0] as number
    const last = closes[closes.length - 1] as number
    const reference = baselineValue ?? first
    priceDecimals = Math.abs(last) >= 1000 ? 2 : Math.abs(last) >= 10 ? 2 : 3

    // Domain: the series, plus the baseline when it is shown.
    let priceDomain = extent(closes) ?? [0, 1]
    // Include intraday highs and lows so wicks are not clipped.
    const highs = bars.map((b) => b.h).filter((v) => Number.isFinite(v))
    const lows = bars.map((b) => b.l).filter((v) => Number.isFinite(v))
    if (highs.length)
      priceDomain = [Math.min(priceDomain[0], ...lows), Math.max(priceDomain[1], ...highs)]
    if (showBaseline) priceDomain = includeValue(priceDomain, reference)
    priceDomain = padDomain(priceDomain, 0.08)

    const times = bars.map((b) => b.t)
    const timeDomain: [number, number] = [times[0] as number, times[times.length - 1] as number]

    const x = linear(timeDomain, [plot.x, plot.x + plot.w])
    const y = linear(priceDomain, [plot.y + plot.h, plot.y])

    xs = times.map((t) => x(t))
    ys = closes.map((c) => y(c))

    // --- Direction and colour ------------------------------------------------
    const direction = last >= reference ? 'up' : 'down'
    root.dataset['direction'] = accent === 'accent' ? 'accent' : direction

    // --- Grid + price axis ---------------------------------------------------
    gridLayer.replaceChildren()
    axisLayer.replaceChildren()

    const priceTicks = ticks(priceDomain, Math.max(2, Math.floor(plot.h / 44)))
    for (const value of priceTicks) {
      const py = Math.round(y(value)) + 0.5
      gridLayer.appendChild(
        el('line', { x1: plot.x, y1: py, x2: plot.x + plot.w, y2: py, class: 'chart-gridline' }),
      )
      if (axisWidth > 0) {
        const text = el('text', {
          x: plot.x + plot.w + 7,
          y: py,
          class: 'chart-axis-label',
          'dominant-baseline': 'middle',
        })
        text.textContent = fmtPrice(value, { decimals: priceDecimals })
        axisLayer.appendChild(text)
      }
    }

    // --- Time axis -----------------------------------------------------------
    if (axisHeight > 0) {
      const tTicks = timeTicks(times, Math.max(2, Math.floor(plot.w / 88)))
      for (const tick of tTicks) {
        const px = Math.round(x(tick.t)) + 0.5
        const text = el('text', {
          x: px,
          y: plot.y + plot.h + 13,
          class: tick.major ? 'chart-axis-label is-major' : 'chart-axis-label',
          'text-anchor': 'middle',
        })
        text.textContent = tick.label
        axisLayer.appendChild(text)
      }
    }

    // --- Volume --------------------------------------------------------------
    volumeLayer.replaceChildren()
    if (volume && bars.some((b) => (b.v ?? 0) > 0)) {
      const maxVolume = Math.max(...bars.map((b) => b.v ?? 0))
      const volumeHeight = plot.h * 0.16
      const barWidth = Math.max(1, (plot.w / bars.length) * 0.62)
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i] as Bar
        if (!bar.v) continue
        const h = (bar.v / maxVolume) * volumeHeight
        const prior = i > 0 ? (bars[i - 1] as Bar).c : bar.o
        volumeLayer.appendChild(
          el('rect', {
            x: (xs[i] as number) - barWidth / 2,
            y: plot.y + plot.h - h,
            width: barWidth,
            height: h,
            class: bar.c >= prior ? 'chart-volume-bar is-up' : 'chart-volume-bar is-down',
          }),
        )
      }
    }

    // --- Baseline ------------------------------------------------------------
    if (showBaseline && Number.isFinite(reference)) {
      const by = Math.round(y(reference)) + 0.5
      baselinePath.setAttribute('x1', String(plot.x))
      baselinePath.setAttribute('y1', String(by))
      baselinePath.setAttribute('x2', String(plot.x + plot.w))
      baselinePath.setAttribute('y2', String(by))
      baselinePath.setAttribute('opacity', '1')
    } else {
      baselinePath.setAttribute('opacity', '0')
    }

    // --- Line and area -------------------------------------------------------
    let d = ''
    for (let i = 0; i < xs.length; i++) {
      d += `${i === 0 ? 'M' : 'L'}${(xs[i] as number).toFixed(2)} ${(ys[i] as number).toFixed(2)}`
    }
    linePath.setAttribute('d', d)

    if (area && d) {
      const bottom = (plot.y + plot.h).toFixed(2)
      areaPath.setAttribute(
        'd',
        `${d}L${(xs[xs.length - 1] as number).toFixed(2)} ${bottom}L${(xs[0] as number).toFixed(2)} ${bottom}Z`,
      )
    } else {
      areaPath.setAttribute('d', '')
    }

    // --- Accessible summary --------------------------------------------------
    const changePct = reference !== 0 ? ((last - reference) / reference) * 100 : 0
    const lo = Math.min(...closes)
    const hi = Math.max(...closes)
    srSummary.textContent = `${label}: ${bars.length} observations from ${fmtDate(timeDomain[0], true)} to ${fmtDate(timeDomain[1], true)}. Opened at ${fmtPrice(first)}, closed at ${fmtPrice(last)}, ${fmtPct(changePct)} over the period. Range ${fmtPrice(lo)} to ${fmtPrice(hi)}.`
    svg.setAttribute('aria-label', srSummary.textContent)
  }

  // --- Interaction -----------------------------------------------------------

  function nearestIndex(px: number): number {
    if (xs.length === 0) return -1
    // Binary search on a monotonic array beats a linear scan on 1,300 points.
    let lo = 0
    let hi = xs.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if ((xs[mid] as number) < px) lo = mid
      else hi = mid
    }
    return Math.abs((xs[lo] as number) - px) <= Math.abs((xs[hi] as number) - px) ? lo : hi
  }

  function showCrosshair(clientX: number, clientY: number): void {
    if (bars.length === 0) return
    const rect = root.getBoundingClientRect()
    const px = clientX - rect.left
    const index = nearestIndex(px)
    if (index < 0) return

    const bar = bars[index] as Bar
    const cx = xs[index] as number
    const cy = ys[index] as number

    crosshairLayer.setAttribute('opacity', '1')
    crossX.setAttribute('x1', String(cx))
    crossX.setAttribute('y1', String(plot.y))
    crossX.setAttribute('x2', String(cx))
    crossX.setAttribute('y2', String(plot.y + plot.h))
    crossY.setAttribute('x1', String(plot.x))
    crossY.setAttribute('y1', String(cy))
    crossY.setAttribute('x2', String(plot.x + plot.w))
    crossY.setAttribute('y2', String(cy))
    crossDot.setAttribute('cx', String(cx))
    crossDot.setAttribute('cy', String(cy))

    // Price readout pinned to the axis gutter.
    if (axisWidth > 0) {
      const text = fmtPrice(bar.c, { decimals: priceDecimals })
      crossLabelText.textContent = text
      const boxWidth = Math.max(38, text.length * 6.6 + 10)
      crossLabel.setAttribute('opacity', '1')
      crossLabelBox.setAttribute('x', String(plot.x + plot.w + 3))
      crossLabelBox.setAttribute('y', String(cy - 7.5))
      crossLabelBox.setAttribute('width', String(Math.min(boxWidth, axisWidth - 4)))
      crossLabelText.setAttribute('x', String(plot.x + plot.w + 8))
      crossLabelText.setAttribute('y', String(cy))
    } else {
      crossLabel.setAttribute('opacity', '0')
    }

    // Tooltip
    const reference = baselineValue ?? (bars[0] as Bar).c
    const change = bar.c - reference
    const changePct = reference !== 0 ? (change / reference) * 100 : 0
    const intraday = (bars[bars.length - 1] as Bar).t - (bars[0] as Bar).t < 3 * 86_400_000

    tooltip.innerHTML = ''
    const time = document.createElement('div')
    time.className = 'chart-tooltip-time'
    time.textContent = intraday ? `${fmtDate(bar.t)} · ${fmtTime(bar.t)}` : fmtDate(bar.t, true)
    tooltip.appendChild(time)

    const price = document.createElement('div')
    price.className = `chart-tooltip-price num ${change >= 0 ? 'up' : 'down'}`
    price.textContent = fmtPrice(bar.c, { decimals: priceDecimals })
    tooltip.appendChild(price)

    const delta = document.createElement('div')
    delta.className = `chart-tooltip-delta num ${change >= 0 ? 'up' : 'down'}`
    delta.textContent = `${fmtPrice(change, { signed: true, decimals: priceDecimals })}  ${fmtPct(changePct)}`
    tooltip.appendChild(delta)

    if (bar.o !== bar.c || bar.h !== bar.l) {
      const ohlc = document.createElement('dl')
      ohlc.className = 'chart-tooltip-ohlc'
      const rows: Array<[string, string]> = [
        ['O', fmtPrice(bar.o, { decimals: priceDecimals })],
        ['H', fmtPrice(bar.h, { decimals: priceDecimals })],
        ['L', fmtPrice(bar.l, { decimals: priceDecimals })],
        ['C', fmtPrice(bar.c, { decimals: priceDecimals })],
      ]
      if (bar.v) rows.push(['Vol', fmtVolume(bar.v)])
      for (const [key, value] of rows) {
        const dt = document.createElement('dt')
        dt.textContent = key
        const dd = document.createElement('dd')
        dd.className = 'num'
        dd.textContent = value
        ohlc.append(dt, dd)
      }
      tooltip.appendChild(ohlc)
    }

    tooltip.classList.add('is-visible')
    // Keep the tooltip inside the panel: flip to the left of the cursor near
    // the right edge, and clamp vertically.
    const tipWidth = tooltip.offsetWidth
    const tipHeight = tooltip.offsetHeight
    const flip = cx + tipWidth + 22 > rect.width
    const left = flip ? cx - tipWidth - 14 : cx + 14
    const top = Math.min(
      Math.max(4, clientY - rect.top - tipHeight / 2),
      rect.height - tipHeight - 4,
    )
    tooltip.style.transform = `translate(${Math.max(4, left)}px, ${top}px)`
  }

  function hideCrosshair(): void {
    crosshairLayer.setAttribute('opacity', '0')
    tooltip.classList.remove('is-visible')
  }

  const onPointerMove = (ev: PointerEvent): void => showCrosshair(ev.clientX, ev.clientY)
  const onPointerLeave = (): void => hideCrosshair()

  root.addEventListener('pointermove', onPointerMove)
  root.addEventListener('pointerleave', onPointerLeave)
  root.addEventListener('pointerdown', onPointerMove)

  return {
    element: root,
    update(next: readonly Bar[], nextBaseline?: number) {
      bars = next
      baselineValue = nextBaseline
      hideCrosshair()
      draw()
    },
    destroy() {
      resizeObserver.disconnect()
      root.removeEventListener('pointermove', onPointerMove)
      root.removeEventListener('pointerleave', onPointerLeave)
      root.removeEventListener('pointerdown', onPointerMove)
    },
  }
}
