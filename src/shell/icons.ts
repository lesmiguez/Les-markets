/**
 * Icons.
 *
 * Hand-drawn on a 16×16 grid with a single 1.35px stroke weight, square-ish
 * geometry and no fills. Consistency of weight and grid is what stops an icon
 * set reading as clip art assembled from three different libraries.
 */

import { svg } from '../core/dom.ts'

export type IconName =
  | 'home'
  | 'pulse'
  | 'macro'
  | 'company'
  | 'compare'
  | 'portfolio'
  | 'watchlist'
  | 'research'
  | 'screener'
  | 'calendar'
  | 'alert'
  | 'teach'
  | 'settings'
  | 'search'
  | 'chevron'
  | 'collapse'
  | 'plus'
  | 'close'
  | 'external'
  | 'refresh'
  | 'check'

/** Path data only — stroke and size come from CSS, so icons inherit context. */
const PATHS: Record<IconName, string[]> = {
  // A cockpit: one wide panel over two narrow ones.
  home: ['M2.5 3.5h11v4h-11z', 'M2.5 9.5h4.5v3h-4.5z', 'M9 9.5h4.5v3h-4.5z'],
  // A tape print.
  pulse: ['M1.5 9.5h2.6l1.6-5 2.3 8 1.9-4.4 1.3 1.4h3.3'],
  // A yield curve rising off a baseline.
  macro: ['M2 12.8V3.2', 'M2 12.8h12', 'M3.2 11c2.6 0 3.1-4.6 5.2-5.6 1.8-.9 3.6-.4 5.1 1.2'],
  // A building elevation.
  company: [
    'M3.5 13.5v-10l5-1.5v11.5',
    'M8.5 6.5h4v7',
    'M3.5 13.5h10',
    'M5.5 6h1M5.5 8.5h1M10 9h1',
  ],
  // Two measured bars.
  compare: ['M4 13V6', 'M8 13V3', 'M12 13V8', 'M2 13.5h12'],
  // A book of positions.
  portfolio: ['M2.5 4.5h11v8h-11z', 'M2.5 7h11', 'M6.2 4.5V12.5'],
  // A list with a marked row.
  watchlist: ['M5.5 4.5h8M5.5 8h8M5.5 11.5h8', 'M2.5 4.5h1M2.5 8h1M2.5 11.5h1'],
  // A page of notes.
  research: ['M3.5 2.5h6l3 3v8h-9z', 'M9.5 2.5v3h3', 'M5.5 8h5M5.5 10.5h3'],
  // A funnel.
  screener: ['M2 3.5h12l-4.6 5v4.2l-2.8 1.3V8.5z'],
  calendar: [
    'M2.5 4h11v9.5h-11z',
    'M2.5 6.8h11',
    'M5.5 2.5v2.6M10.5 2.5v2.6',
    'M5 9.4h1.4M7.6 9.4H9M10.2 9.4h1.4',
  ],
  alert: [
    'M4.3 11.2V7.4a3.7 3.7 0 0 1 7.4 0v3.8',
    'M2.8 11.2h10.4',
    'M6.6 13.2a1.5 1.5 0 0 0 2.8 0',
  ],
  // An open book.
  teach: [
    'M8 4.4v8.4',
    'M8 4.4C6.6 3.2 4.6 3 2.5 3.4v8c2.1-.4 4.1-.2 5.5 1',
    'M8 4.4c1.4-1.2 3.4-1.4 5.5-1v8c-2.1-.4-4.1-.2-5.5 1',
  ],
  // Sliders.
  settings: [
    'M2.5 5h6M11 5h2.5',
    'M2.5 11h2.5M7.5 11h6',
    'M9.6 5a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0',
    'M5 11a1.2 1.2 0 1 0 2.4 0A1.2 1.2 0 0 0 5 11',
  ],
  search: ['M7.2 12.2a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M10.9 10.9 14 14'],
  chevron: ['M6 3.5 10.5 8 6 12.5'],
  collapse: ['M10 3.5 5.5 8l4.5 4.5', 'M13.5 3v10'],
  plus: ['M8 3.5v9M3.5 8h9'],
  close: ['M4 4l8 8M12 4l-8 8'],
  external: ['M9 3.5h3.5V7', 'M12.5 3.5 7.5 8.5', 'M11 9.5v3h-8v-8h3'],
  refresh: ['M13 8a5 5 0 1 1-1.6-3.7', 'M13.2 2.6v2.6h-2.6'],
  check: ['M3.5 8.4 6.4 11.3 12.5 5.2'],
}

export function icon(
  name: IconName,
  options: { size?: number; className?: string } = {},
): SVGSVGElement {
  const size = options.size ?? 16
  return svg(
    'svg',
    {
      class: `icon icon-${name}${options.className ? ` ${options.className}` : ''}`,
      attr: {
        viewBox: '0 0 16 16',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1.35',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
      },
    },
    ...PATHS[name].map((d) => svg('path', { attr: { d } })),
  )
}
