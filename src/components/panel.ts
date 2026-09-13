/**
 * Panel — the one container in the system.
 *
 * Everything on a screen is a panel or lives inside one. Panels are separated
 * by hairlines and tonal shifts rather than by cards with borders and shadows,
 * which is what keeps a dense screen from reading as a pile of boxes.
 */

import { h, type Child } from '../core/dom.ts'

export interface PanelOptions {
  title?: string | (() => string)
  /** Small uppercase eyebrow above the title. */
  eyebrow?: string | (() => string)
  /** Right-aligned controls in the header: tabs, selects, buttons. */
  actions?: Child
  /** Subtitle or metadata rendered under the title. */
  meta?: Child
  /** Remove body padding — for tables and charts that bleed to the edge. */
  flush?: boolean
  /** Let the body scroll internally rather than growing the panel. */
  scroll?: boolean
  className?: string
  /** Sets a grid-area name when the panel is placed in a named grid. */
  area?: string
  id?: string
}

export function panel(options: PanelOptions, ...body: Child[]): HTMLElement {
  const hasHeader = Boolean(options.title || options.eyebrow || options.actions)

  return h(
    'section',
    {
      class: `panel${options.flush ? ' is-flush' : ''}${options.scroll ? ' is-scroll' : ''}${options.className ? ` ${options.className}` : ''}`,
      ...(options.area ? { style: { 'grid-area': options.area } } : {}),
      ...(options.id ? { id: options.id } : {}),
    },
    hasHeader
      ? h(
          'header',
          { class: 'panel-head' },
          h(
            'div',
            { class: 'panel-head-titles' },
            options.eyebrow
              ? h('span', { class: 'label panel-eyebrow', text: options.eyebrow })
              : null,
            options.title ? h('h2', { class: 'panel-title', text: options.title }) : null,
            options.meta ? h('div', { class: 'panel-meta' }, options.meta) : null,
          ),
          options.actions ? h('div', { class: 'panel-actions' }, options.actions) : null,
        )
      : null,
    h('div', { class: 'panel-body' }, ...body),
  )
}

/** A horizontal rule that reads as structure rather than decoration. */
export function divider(): HTMLElement {
  return h('div', { class: 'divider' })
}

/** Section heading used inside a panel body. */
export function sectionLabel(text: string, actions?: Child): HTMLElement {
  return h(
    'div',
    { class: 'section-label' },
    h('span', { class: 'label', text }),
    actions ? h('div', { class: 'section-label-actions' }, actions) : null,
  )
}

export interface ButtonOptions {
  variant?: 'ghost' | 'subtle' | 'primary'
  size?: 'sm' | 'md'
  onClick?: () => void
  title?: string
  disabled?: boolean | (() => boolean)
  active?: () => boolean
  ariaLabel?: string
}

export function button(label: Child, options: ButtonOptions = {}): HTMLElement {
  const { variant = 'ghost', size = 'sm' } = options
  return h(
    'button',
    {
      class: () => `btn btn-${variant} btn-${size}${options.active?.() ? ' is-active' : ''}`,
      attr: {
        type: 'button',
        ...(typeof options.disabled === 'function'
          ? { disabled: () => (options.disabled as () => boolean)() }
          : options.disabled
            ? { disabled: true }
            : {}),
      },
      ...(options.title ? { title: options.title } : {}),
      ...(options.ariaLabel ? { aria: { label: options.ariaLabel } } : {}),
      ...(options.onClick ? { on: { click: options.onClick } } : {}),
    },
    label,
  )
}

/** A compact segmented control — timeframe pickers, tab-like switches. */
export function segmented<T extends string>(
  items: readonly T[],
  selected: () => T,
  onSelect: (value: T) => void,
  options: { labels?: Partial<Record<T, string>>; ariaLabel?: string } = {},
): HTMLElement {
  return h(
    'div',
    {
      class: 'segmented',
      role: 'group',
      ...(options.ariaLabel ? { aria: { label: options.ariaLabel } } : {}),
    },
    ...items.map((item) =>
      h('button', {
        class: () => `segmented-item${selected() === item ? ' is-selected' : ''}`,
        attr: { type: 'button' },
        aria: { pressed: () => String(selected() === item) },
        text: options.labels?.[item] ?? item,
        on: { click: () => onSelect(item) },
      }),
    ),
  )
}
