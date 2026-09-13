/**
 * Sparklines.
 *
 * Twelve pixels of height that answer "which way has this been going?".
 * No axes, no labels, no interaction — a sparkline that needs explaining has
 * failed at the only thing it does.
 */

const NS = 'http://www.w3.org/2000/svg'

export interface SparkOptions {
  width?: number
  height?: number
  /** Compare the last value against this instead of the first. */
  reference?: number
  /** Fill beneath the line. */
  area?: boolean
  strokeWidth?: number
}

export function sparkline(values: readonly number[], options: SparkOptions = {}): SVGSVGElement {
  const { width = 64, height = 18, area = true, strokeWidth = 1.25 } = options

  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('class', 'spark')
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('aria-hidden', 'true')

  const clean = values.filter((v) => Number.isFinite(v))
  if (clean.length < 2) return svg

  const first = clean[0] as number
  const last = clean[clean.length - 1] as number
  const reference = options.reference ?? first
  const direction = last >= reference ? 'up' : 'down'
  svg.dataset['direction'] = direction

  let lo = Infinity
  let hi = -Infinity
  for (const v of clean) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  // A flat series should sit on the centre line rather than collapse to an edge.
  const span = hi - lo || Math.abs(hi) * 0.01 || 1
  const pad = strokeWidth + 0.5

  const x = (i: number): number => (i / (clean.length - 1)) * width
  const y = (v: number): number => pad + (1 - (v - lo) / span) * (height - pad * 2)

  let d = ''
  for (let i = 0; i < clean.length; i++) {
    d += `${i === 0 ? 'M' : 'L'}${x(i).toFixed(2)} ${y(clean[i] as number).toFixed(2)}`
  }

  if (area) {
    const fill = document.createElementNS(NS, 'path')
    fill.setAttribute('class', 'spark-area')
    fill.setAttribute('d', `${d}L${width} ${height}L0 ${height}Z`)
    svg.appendChild(fill)
  }

  const line = document.createElementNS(NS, 'path')
  line.setAttribute('class', 'spark-line')
  line.setAttribute('d', d)
  line.setAttribute('fill', 'none')
  line.setAttribute('stroke-width', String(strokeWidth))
  svg.appendChild(line)

  return svg
}
