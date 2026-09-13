/**
 * Treasury yield curve chart.
 *
 * The curve is plotted against a square-root maturity axis rather than a
 * linear one. On a linear axis the eight tenors from one month to thirty years
 * crush the entire front end into the first few pixels, which is precisely the
 * part of the curve that carries the policy information. Square root spreads
 * the short end without the visual distortion of a full log scale.
 *
 * Comparison curves are drawn behind the current one at reduced contrast, so
 * the *shift and twist* between dates is legible — which is the question the
 * panel exists to answer.
 */

import type { CurveComparison, YieldCurve } from '../domain/types.ts'
import { fmtDate, fmtYield } from '../core/format.ts'
import { linear, padDomain, ticks } from './scale.ts'

const NS = 'http://www.w3.org/2000/svg'

export interface CurveSeries {
  key: CurveComparison | 'current'
  label: string
  curve: YieldCurve
  /** Rendering weight: the current curve is primary, comparisons are context. */
  emphasis: 'primary' | 'secondary'
}

export interface CurveChart {
  element: HTMLElement
  update: (series: readonly CurveSeries[]) => void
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

/** Square-root maturity spacing. */
const position = (years: number): number => Math.sqrt(years)

export function createCurveChart(): CurveChart {
  const root = document.createElement('div')
  root.className = 'chart chart-curve'

  const svg = el('svg', { class: 'chart-svg', preserveAspectRatio: 'none' })
  svg.setAttribute('role', 'img')
  root.appendChild(svg)

  const gridLayer = el('g', { class: 'chart-grid' })
  const axisLayer = el('g', { class: 'chart-axis' })
  const curveLayer = el('g', { class: 'curve-lines' })
  const hoverLayer = el('g', { class: 'chart-crosshair', opacity: '0' })
  const hoverLine = el('line', { class: 'chart-crosshair-line' })
  hoverLayer.appendChild(hoverLine)
  svg.append(gridLayer, curveLayer, axisLayer, hoverLayer)

  const tooltip = document.createElement('div')
  tooltip.className = 'chart-tooltip'
  root.appendChild(tooltip)

  const srSummary = document.createElement('p')
  srSummary.className = 'sr-only'
  root.appendChild(srSummary)

  let series: readonly CurveSeries[] = []
  let width = 0
  let height = 0
  let plot = { x: 0, y: 0, w: 0, h: 0 }
  let tenorX: Array<{ tenor: string; px: number; years: number }> = []

  const resizeObserver = new ResizeObserver((entries) => {
    const box = entries[0]?.contentRect
    if (!box) return
    width = box.width
    height = box.height
    draw()
  })
  resizeObserver.observe(root)

  function draw(): void {
    const primary = series.find((s) => s.emphasis === 'primary')
    if (width <= 0 || height <= 40 || !primary || primary.curve.points.length === 0) {
      curveLayer.replaceChildren()
      gridLayer.replaceChildren()
      axisLayer.replaceChildren()
      return
    }

    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.setAttribute('width', String(width))
    svg.setAttribute('height', String(height))

    const axisWidth = 44
    const axisHeight = 20
    plot = {
      x: 2,
      y: 8,
      w: Math.max(20, width - axisWidth - 2),
      h: Math.max(20, height - axisHeight - 8),
    }

    const allYields = series.flatMap((s) => s.curve.points.map((p) => p.yield))
    const yDomain = padDomain([Math.min(...allYields), Math.max(...allYields)], 0.18)

    const points = primary.curve.points
    const xDomain: [number, number] = [
      position(points[0]?.years ?? 0.08),
      position(points[points.length - 1]?.years ?? 30),
    ]

    const x = linear(xDomain, [plot.x, plot.x + plot.w])
    const y = linear(yDomain, [plot.y + plot.h, plot.y])

    tenorX = points.map((p) => ({ tenor: p.tenor, px: x(position(p.years)), years: p.years }))

    // --- Grid + yield axis ----------------------------------------------------
    gridLayer.replaceChildren()
    axisLayer.replaceChildren()

    for (const value of ticks(yDomain, Math.max(2, Math.floor(plot.h / 38)))) {
      const py = Math.round(y(value)) + 0.5
      gridLayer.appendChild(
        el('line', { x1: plot.x, y1: py, x2: plot.x + plot.w, y2: py, class: 'chart-gridline' }),
      )
      const text = el('text', {
        x: plot.x + plot.w + 7,
        y: py,
        class: 'chart-axis-label',
        'dominant-baseline': 'middle',
      })
      text.textContent = `${value.toFixed(2)}%`
      axisLayer.appendChild(text)
    }

    // --- Tenor axis -----------------------------------------------------------
    //
    // Every tenor gets a gridline and a marker, because every tenor is an
    // observation. Not every tenor gets a *label*: the square-root axis packs
    // the bills into the first few per cent of the width, and at the full
    // fourteen-tenor set "1M 1.5M 2M 3M 4M" overlaps into an unreadable smear.
    // Labels are therefore thinned left to right on a minimum spacing, with the
    // last tenor always kept so the axis reads end to end.
    const MIN_LABEL_GAP = 30
    const labelled = new Set<number>()
    let lastLabelX = Number.NEGATIVE_INFINITY
    tenorX.forEach((tick, index) => {
      const isLast = index === tenorX.length - 1
      if (!isLast && tick.px - lastLabelX < MIN_LABEL_GAP) return
      // Keeping the last label can crowd the one before it; drop that instead.
      if (isLast && tick.px - lastLabelX < MIN_LABEL_GAP) {
        labelled.delete(tenorX.length - 2)
      }
      labelled.add(index)
      lastLabelX = tick.px
    })

    tenorX.forEach((tick, index) => {
      const px = Math.round(tick.px) + 0.5
      gridLayer.appendChild(
        el('line', {
          x1: px,
          y1: plot.y,
          x2: px,
          y2: plot.y + plot.h,
          class: 'chart-gridline is-vertical',
        }),
      )
      if (!labelled.has(index)) return

      const text = el('text', {
        x: px,
        y: plot.y + plot.h + 13,
        class: 'chart-axis-label',
        'text-anchor': 'middle',
      })
      text.textContent = tick.tenor
      axisLayer.appendChild(text)
    })

    // --- Curves ---------------------------------------------------------------
    curveLayer.replaceChildren()
    // Draw comparisons first so the current curve sits on top.
    const ordered = [...series].sort(
      (a, b) => (a.emphasis === 'primary' ? 1 : 0) - (b.emphasis === 'primary' ? 1 : 0),
    )

    for (const entry of ordered) {
      const pts = entry.curve.points
      if (pts.length === 0) continue
      let d = ''
      pts.forEach((p, i) => {
        d += `${i === 0 ? 'M' : 'L'}${x(position(p.years)).toFixed(2)} ${y(p.yield).toFixed(2)}`
      })

      const group = el('g', { class: `curve-series is-${entry.emphasis}`, 'data-key': entry.key })
      group.appendChild(el('path', { d, class: 'curve-line', fill: 'none' }))

      if (entry.emphasis === 'primary') {
        for (const p of pts) {
          group.appendChild(
            el('circle', { cx: x(position(p.years)), cy: y(p.yield), r: 2.5, class: 'curve-dot' }),
          )
        }
      }
      curveLayer.appendChild(group)
    }

    // --- Accessible summary ---------------------------------------------------
    srSummary.textContent = `Treasury par yield curve for ${fmtDate(primary.curve.date, true)}: ${points
      .map((p) => `${p.tenor} ${fmtYield(p.yield)}`)
      .join(', ')}.`
    svg.setAttribute('aria-label', srSummary.textContent)
  }

  function onMove(ev: PointerEvent): void {
    if (tenorX.length === 0) return
    const rect = root.getBoundingClientRect()
    const px = ev.clientX - rect.left

    let nearest = tenorX[0] as (typeof tenorX)[number]
    for (const tick of tenorX) {
      if (Math.abs(tick.px - px) < Math.abs(nearest.px - px)) nearest = tick
    }

    hoverLayer.setAttribute('opacity', '1')
    hoverLine.setAttribute('x1', String(nearest.px))
    hoverLine.setAttribute('y1', String(plot.y))
    hoverLine.setAttribute('x2', String(nearest.px))
    hoverLine.setAttribute('y2', String(plot.y + plot.h))

    tooltip.innerHTML = ''
    const title = document.createElement('div')
    title.className = 'chart-tooltip-time'
    title.textContent = `${nearest.tenor} Treasury`
    tooltip.appendChild(title)

    const list = document.createElement('dl')
    list.className = 'chart-tooltip-ohlc is-wide'
    const primary = series.find((s) => s.emphasis === 'primary')
    const primaryYield = primary?.curve.points.find((p) => p.tenor === nearest.tenor)?.yield

    for (const entry of series) {
      const value = entry.curve.points.find((p) => p.tenor === nearest.tenor)?.yield
      if (value === undefined) continue
      const dt = document.createElement('dt')
      dt.textContent = entry.label
      const dd = document.createElement('dd')
      dd.className = 'num'
      if (entry.emphasis === 'primary' || primaryYield === undefined) {
        dd.textContent = fmtYield(value)
      } else {
        const diff = (primaryYield - value) * 100
        dd.innerHTML = `${fmtYield(value)} <span class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '+' : '−'}${Math.abs(diff).toFixed(0)}bp</span>`
      }
      list.append(dt, dd)
    }
    tooltip.appendChild(list)
    tooltip.classList.add('is-visible')

    const tipWidth = tooltip.offsetWidth
    const flip = nearest.px + tipWidth + 20 > rect.width
    tooltip.style.transform = `translate(${Math.max(4, flip ? nearest.px - tipWidth - 12 : nearest.px + 12)}px, ${plot.y + 4}px)`
  }

  function onLeave(): void {
    hoverLayer.setAttribute('opacity', '0')
    tooltip.classList.remove('is-visible')
  }

  root.addEventListener('pointermove', onMove)
  root.addEventListener('pointerleave', onLeave)

  return {
    element: root,
    update(next) {
      series = next
      onLeave()
      draw()
    },
    destroy() {
      resizeObserver.disconnect()
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointerleave', onLeave)
    },
  }
}
