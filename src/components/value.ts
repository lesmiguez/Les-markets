/**
 * Value renderers.
 *
 * One place that decides how a price, a change, a multiple or a range looks.
 * Views never format inline — that is how a terminal ends up with three
 * different renderings of "up 1.8%" on the same screen.
 */

import { h, type Child } from '../core/dom.ts'
import {
  direction,
  EMPTY,
  fmtChange,
  fmtCompact,
  fmtMoney,
  fmtMoneyCompact,
  fmtMultiple,
  fmtPct,
  fmtPrice,
  fmtRatio,
  fmtVolume,
  fmtYield,
  rangePosition,
} from '../core/format.ts'

export type ValueFormat =
  | 'price'
  | 'money'
  | 'moneyCompact'
  | 'compact'
  | 'percent'
  | 'change'
  | 'multiple'
  | 'ratio'
  | 'yield'
  | 'volume'
  | 'number'

export function formatValue(
  value: number | null | undefined,
  format: ValueFormat,
  decimals?: number,
): string {
  const opts = decimals !== undefined ? { decimals } : {}
  switch (format) {
    case 'price':
      return fmtPrice(value, opts)
    case 'money':
      return fmtMoney(value, opts)
    case 'moneyCompact':
      return fmtMoneyCompact(value, opts)
    case 'compact':
      return fmtCompact(value, opts)
    case 'percent':
      return fmtPct(value, { ...opts, signed: false })
    case 'change':
      return fmtChange(value, opts)
    case 'multiple':
      return fmtMultiple(value, opts)
    case 'ratio':
      return fmtRatio(value, opts)
    case 'yield':
      return fmtYield(value, opts)
    case 'volume':
      return fmtVolume(value)
    case 'number':
      return fmtPrice(value, { decimals: decimals ?? 0 })
  }
}

/** A plain number cell with tabular figures. */
export function num(
  value: number | null | undefined,
  format: ValueFormat = 'price',
  decimals?: number,
): HTMLElement {
  return h('span', { class: 'num', text: formatValue(value, format, decimals) })
}

/**
 * A signed, coloured value. `polarity: 'inverse'` is for series where a rise is
 * bad — unemployment, credit spreads, net debt — so colour still means good or
 * bad rather than merely up or down.
 */
export function signed(
  value: number | null | undefined,
  format: ValueFormat = 'change',
  options: { polarity?: 'normal' | 'inverse' | 'neutral'; decimals?: number } = {},
): HTMLElement {
  const dir = direction(value)
  const polarity = options.polarity ?? 'normal'
  const cls =
    polarity === 'neutral'
      ? 'flat'
      : polarity === 'inverse'
        ? dir === 'up'
          ? 'down'
          : dir === 'down'
            ? 'up'
            : 'flat'
        : dir

  return h('span', {
    class: `num ${cls}`,
    text: formatValue(value, format, options.decimals),
  })
}

/** Price with its change and percentage — the standard quote presentation. */
export function quoteCell(
  last: number | null | undefined,
  change: number | null | undefined,
  changePct: number | null | undefined,
  options: { size?: 'sm' | 'md' | 'lg'; decimals?: number } = {},
): HTMLElement {
  const size = options.size ?? 'md'
  return h(
    'div',
    { class: `quote-cell is-${size}` },
    h('span', {
      class: 'quote-last num',
      text: fmtPrice(last, options.decimals !== undefined ? { decimals: options.decimals } : {}),
    }),
    h(
      'span',
      { class: `quote-change num ${direction(changePct)}` },
      h('span', {
        class: 'quote-change-abs',
        text: fmtChange(
          change,
          options.decimals !== undefined ? { decimals: options.decimals } : {},
        ),
      }),
      h('span', { class: 'quote-change-pct', text: fmtPct(changePct) }),
    ),
  )
}

/** A ticker with its company name beneath. */
export function symbolCell(
  symbol: string,
  name?: string,
  options: { href?: string } = {},
): HTMLElement {
  const body = [
    h('span', { class: 'ticker', text: symbol }),
    name ? h('span', { class: 'ticker-name truncate', text: name }) : null,
  ]
  return options.href
    ? h('a', { class: 'symbol-cell', attr: { href: options.href } }, ...body)
    : h('span', { class: 'symbol-cell' }, ...body)
}

/**
 * 52-week range bar.
 * Position within the range is far more useful at a glance than the endpoints,
 * so the marker carries the information and the numbers are supporting detail.
 */
export function rangeBar(
  value: number | null | undefined,
  low: number | null | undefined,
  high: number | null | undefined,
  options: { showLabels?: boolean } = {},
): HTMLElement {
  if (value == null || low == null || high == null || !Number.isFinite(value)) {
    return h('span', { class: 'meta', text: EMPTY })
  }
  const position = rangePosition(value, low, high)

  return h(
    'div',
    {
      class: 'range-bar',
      title: `${fmtPrice(low)} – ${fmtPrice(high)}, currently ${(position * 100).toFixed(0)}% of range`,
    },
    options.showLabels ? h('span', { class: 'range-label num', text: fmtPrice(low) }) : null,
    h(
      'span',
      { class: 'range-track' },
      h('span', { class: 'range-fill', style: { width: `${position * 100}%` } }),
      h('span', { class: 'range-marker', style: { left: `${position * 100}%` } }),
    ),
    options.showLabels ? h('span', { class: 'range-label num', text: fmtPrice(high) }) : null,
  )
}

/** A labelled statistic — the unit the snapshot grids are built from. */
export function stat(
  label: string,
  value: Child,
  options: { hint?: string; wide?: boolean; align?: 'left' | 'right' } = {},
): HTMLElement {
  return h(
    'div',
    {
      class: `stat${options.wide ? ' is-wide' : ''}${options.align === 'right' ? ' is-right' : ''}`,
      ...(options.hint ? { title: options.hint } : {}),
    },
    h('span', { class: 'stat-label label', text: label }),
    h('span', { class: 'stat-value' }, value),
  )
}

/** Small pill used for tags, thesis status, sector labels. */
export function pill(
  text: string,
  tone: 'neutral' | 'accent' | 'up' | 'down' | 'warn' = 'neutral',
): HTMLElement {
  return h('span', { class: `pill pill-${tone}`, text })
}

/** A dot indicating direction, used where a full number would be noise. */
export function directionDot(value: number | null | undefined): HTMLElement {
  return h('span', { class: `dir-dot ${direction(value)}` })
}
