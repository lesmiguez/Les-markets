/**
 * Market heat map — a squarified treemap.
 *
 * Two decisions carry this component.
 *
 * Layout: a squarified treemap rather than a grid, because area has to mean
 * market weight. A grid of equal tiles says a 3% sector matters as much as a
 * 32% one, which is the opposite of the truth.
 *
 * Colour: a bounded, perceptually gentle ramp. Most sessions move sectors by
 * well under two percent, so a naive full-saturation scale paints an ordinary
 * day as a Christmas tree. Intensity here is driven by a soft-clipped scale
 * against a ±2% reference, with a deliberately low floor so a flat sector
 * reads as neutral charcoal rather than as a weak signal.
 */

import type { HeatMapNode } from '../domain/types.ts'
import { fmtPct } from '../core/format.ts'

export interface HeatMapOptions {
  /** Percentage move that saturates the colour ramp. */
  saturateAt?: number
  onSelect?: (node: HeatMapNode, path: HeatMapNode[]) => void
  /** Render each block's children inside it. */
  nested?: boolean
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

interface Placed {
  node: HeatMapNode
  rect: Rect
}

/**
 * Squarified treemap (Bruls, Huizing & van Wijk).
 * Lays items into rows chosen to keep aspect ratios near 1, which is what
 * makes labels fit and areas comparable.
 */
export function squarify(nodes: readonly HeatMapNode[], bounds: Rect): Placed[] {
  const items = nodes.filter((n) => n.value > 0)
  if (items.length === 0) return []

  const total = items.reduce((acc, n) => acc + n.value, 0)
  const area = bounds.w * bounds.h
  if (area <= 0 || total <= 0) return []

  const scaled = items.map((node) => ({ node, area: (node.value / total) * area }))
  const out: Placed[] = []
  let rect: Rect = { ...bounds }
  let row: typeof scaled = []

  const shortestSide = (r: Rect): number => Math.min(r.w, r.h)

  const worstRatio = (candidate: typeof scaled, side: number): number => {
    if (candidate.length === 0) return Infinity
    const sum = candidate.reduce((acc, c) => acc + c.area, 0)
    const max = Math.max(...candidate.map((c) => c.area))
    const min = Math.min(...candidate.map((c) => c.area))
    const side2 = side * side
    const sum2 = sum * sum
    return Math.max((side2 * max) / sum2, sum2 / (side2 * min))
  }

  const layoutRow = (candidate: typeof scaled, container: Rect): Rect => {
    const sum = candidate.reduce((acc, c) => acc + c.area, 0)
    const horizontal = container.w >= container.h

    if (horizontal) {
      const rowWidth = sum / container.h
      let y = container.y
      for (const item of candidate) {
        const h = item.area / rowWidth
        out.push({ node: item.node, rect: { x: container.x, y, w: rowWidth, h } })
        y += h
      }
      return {
        x: container.x + rowWidth,
        y: container.y,
        w: container.w - rowWidth,
        h: container.h,
      }
    }

    const rowHeight = sum / container.w
    let x = container.x
    for (const item of candidate) {
      const w = item.area / rowHeight
      out.push({ node: item.node, rect: { x, y: container.y, w, h: rowHeight } })
      x += w
    }
    return {
      x: container.x,
      y: container.y + rowHeight,
      w: container.w,
      h: container.h - rowHeight,
    }
  }

  for (const item of scaled) {
    const side = shortestSide(rect)
    const withItem = [...row, item]
    if (row.length === 0 || worstRatio(withItem, side) <= worstRatio(row, side)) {
      row = withItem
    } else {
      rect = layoutRow(row, rect)
      row = [item]
    }
  }
  if (row.length > 0) layoutRow(row, rect)

  return out
}

/**
 * Colour intensity for a percentage move, 0..1.
 * `tanh` gives a soft ceiling: large moves stay distinguishable from each
 * other instead of all clipping to maximum saturation.
 */
export function intensity(changePct: number, saturateAt: number): number {
  if (!Number.isFinite(changePct) || saturateAt <= 0) return 0
  return Math.min(1, Math.abs(Math.tanh(changePct / saturateAt)))
}

/**
 * Whether `text` fits in `px` of width at `fontPx`, allowing for the tile's
 * horizontal padding.
 *
 * An estimate rather than a measurement: laying out a hidden node per tile to
 * measure it would cost a layout pass for every block on every resize, and a
 * conservative average advance width of 0.56em is close enough for a decision
 * whose only two outcomes are "show it" and "don't".
 */
function fits(text: string, px: number, fontPx: number): boolean {
  return text.length * fontPx * 0.56 <= px - 18
}

/**
 * Conventional short forms for the eleven GICS sectors.
 *
 * Bare initials are not good enough here: Consumer Staples and Communication
 * Services both reduce to "CS", and a heat map that labels two different tiles
 * identically is worse than one that labels neither.
 */
const SECTOR_SHORT: Record<string, string> = {
  'Information Technology': 'Tech',
  'Consumer Discretionary': 'Cons. Disc.',
  'Consumer Staples': 'Staples',
  'Communication Services': 'Comms',
  'Health Care': 'Health',
  'Real Estate': 'Real Est.',
  Financials: 'Fin.',
  Industrials: 'Indust.',
  Utilities: 'Util.',
  Materials: 'Mat.',
  Energy: 'Enrg.',
}

/** Initials for a multi-word name — "Basic Materials" becomes "BM". */
function initials(label: string): string {
  return label
    .split(/[\s/&-]+/)
    .filter((word) => word.length > 0 && /[A-Za-z]/.test(word[0] as string))
    .map((word) => (word[0] as string).toUpperCase())
    .join('')
}

/**
 * The largest honest label for a tile of this width: the full name, else a real
 * abbreviation, else nothing. Never a fragment.
 */
function labelFor(node: HeatMapNode, width: number): string | null {
  if (fits(node.label, width, 12)) return node.label

  // A ticker is already an abbreviation, and a shortened ticker is a lie.
  if (/^[A-Z][A-Z.]{0,5}$/.test(node.key)) return null

  const known = SECTOR_SHORT[node.label]
  if (known !== undefined && fits(known, width, 12)) return known

  const short = initials(node.label)
  if (short.length >= 2 && fits(short, width, 12)) return short
  return null
}

export function createHeatMap(options: HeatMapOptions = {}): {
  element: HTMLElement
  update: (root: HeatMapNode) => void
  destroy: () => void
} {
  const { saturateAt = 2.4, nested = true } = options

  const host = document.createElement('div')
  host.className = 'heatmap'

  let data: HeatMapNode | null = null
  let width = 0
  let height = 0

  const resizeObserver = new ResizeObserver((entries) => {
    const box = entries[0]?.contentRect
    if (!box) return
    if (Math.abs(box.width - width) < 2 && Math.abs(box.height - height) < 2) return
    width = box.width
    height = box.height
    render()
  })
  resizeObserver.observe(host)

  function tile(placed: Placed, depth: number, path: HeatMapNode[]): HTMLElement {
    const { node, rect } = placed
    const alpha = intensity(node.changePct, saturateAt)
    const direction = node.changePct > 0.02 ? 'up' : node.changePct < -0.02 ? 'down' : 'flat'

    const block = document.createElement(options.onSelect ? 'button' : 'div')
    block.className = `heat-block depth-${depth} is-${direction}`
    block.style.left = `${rect.x}px`
    block.style.top = `${rect.y}px`
    block.style.width = `${rect.w}px`
    block.style.height = `${rect.h}px`
    // A low ceiling matters more than the floor: most sessions move sectors
    // under 1%, and a scale that saturates there turns an ordinary day into a
    // wall of colour that carries no information. The tint says which way and
    // roughly how far; the printed figure inside the block says exactly.
    block.style.setProperty('--heat-alpha', String(0.05 + alpha * 0.3))

    if (options.onSelect) {
      ;(block as HTMLButtonElement).type = 'button'
      block.addEventListener('click', () => options.onSelect?.(node, path))
    }

    block.title = `${node.label}${node.sublabel ? ` — ${node.sublabel}` : ''}: ${fmtPct(node.changePct)}`

    // A tile shows its full name, or a real abbreviation, or nothing at all.
    // It never shows a fragment: "Real ..." and "Ut..." make the application
    // look broken, and they carry less information than an empty tile plus a
    // tooltip, which every tile has.
    const label = labelFor(node, rect.w)
    const canValue = rect.h > 38 && fits(fmtPct(node.changePct), rect.w, 12)

    if (label !== null && rect.h > 24) {
      const inner = document.createElement('span')
      inner.className = 'heat-block-body'

      const name = document.createElement('span')
      name.className = 'heat-block-label'
      name.textContent = label
      inner.appendChild(name)

      if (canValue) {
        const value = document.createElement('span')
        value.className = 'heat-block-value num'
        value.textContent = fmtPct(node.changePct)
        inner.appendChild(value)
      }
      block.appendChild(inner)
    }

    // Nest one level: sectors contain their industries or constituents.
    if (nested && node.children?.length && rect.w > 110 && rect.h > 80 && depth === 0) {
      const inset: Rect = { x: 0, y: 17, w: rect.w - 2, h: rect.h - 19 }
      const children = squarify(node.children, inset)
      const layer = document.createElement('div')
      layer.className = 'heat-children'
      for (const child of children) {
        if (child.rect.w < 8 || child.rect.h < 8) continue
        layer.appendChild(tile(child, depth + 1, [...path, node]))
      }
      block.appendChild(layer)
      block.classList.add('has-children')
    }

    return block
  }

  function render(): void {
    host.replaceChildren()
    if (!data || width <= 0 || height <= 0) return
    const children = data.children ?? []
    if (children.length === 0) return

    const placed = squarify(children, { x: 0, y: 0, w: width, h: height })
    for (const item of placed) {
      if (item.rect.w < 2 || item.rect.h < 2) continue
      host.appendChild(tile(item, 0, [data]))
    }
  }

  return {
    element: host,
    update(root) {
      data = root
      render()
    },
    destroy() {
      resizeObserver.disconnect()
    },
  }
}
