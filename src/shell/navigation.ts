/**
 * Navigation model.
 *
 * One declaration drives the sidebar, the command bar's route suggestions and
 * the keyboard shortcuts.
 *
 * `phase` is load-bearing rather than decorative. Every destination in the
 * sidebar exists and opens, but the ones scheduled for later phases open onto
 * an honest statement of what is built, what is not, and what the architecture
 * already supports — not a blank page and not a fake screen.
 */

import type { IconName } from './icons.ts'

export type Phase = 1 | 2 | 3 | 4

export interface NavItem {
  id: string
  label: string
  href: string
  icon: IconName
  phase: Phase
  /** Keyboard shortcut digit, where one is assigned. */
  key?: string
  /** One line shown in the command bar and on planned screens. */
  summary: string
}

export const NAV: readonly NavItem[] = [
  {
    id: 'home',
    label: 'Home',
    href: '/',
    icon: 'home',
    phase: 1,
    key: '1',
    summary: 'The executive market cockpit — what happened, why, and what matters.',
  },
  {
    id: 'pulse',
    label: 'Market Pulse',
    href: '/pulse',
    icon: 'pulse',
    phase: 1,
    key: '2',
    summary: 'Breadth, sector structure and the full heat map.',
  },
  {
    id: 'macro',
    label: 'Macro',
    href: '/macro',
    icon: 'macro',
    phase: 1,
    key: '3',
    summary: 'Rates, inflation, growth, labour, commodities, FX and liquidity.',
  },
  {
    id: 'company',
    label: 'Company Intelligence',
    href: '/company',
    icon: 'company',
    phase: 1,
    key: '4',
    summary:
      'Institutional-grade company analysis: snapshot, financials, quality of earnings, filings.',
  },
  {
    id: 'compare',
    label: 'Compare',
    href: '/compare',
    icon: 'compare',
    phase: 1,
    key: '5',
    summary:
      'Two companies side by side on filed fundamentals: margins, returns on capital, leverage and cash.',
  },
  {
    id: 'portfolio',
    label: 'Portfolio',
    href: '/portfolio',
    icon: 'portfolio',
    phase: 1,
    key: '6',
    summary: 'Positions, allocation and exposure — stored locally, never transmitted.',
  },
  {
    id: 'watchlists',
    label: 'Watchlists',
    href: '/watchlists',
    icon: 'watchlist',
    phase: 1,
    key: '7',
    summary: 'Multiple persistent lists with valuation and thesis status.',
  },
  {
    id: 'research',
    label: 'Research',
    href: '/research',
    icon: 'research',
    phase: 1,
    summary:
      'Thesis notes per company with an auditable revision history, stored in this browser only.',
  },
  {
    id: 'screeners',
    label: 'Screeners',
    href: '/screeners',
    icon: 'screener',
    phase: 3,
    summary: 'Fundamental screening across growth, quality, leverage and valuation.',
  },
  {
    id: 'calendar',
    label: 'Calendar',
    href: '/calendar',
    icon: 'calendar',
    phase: 3,
    summary: 'Earnings dates, economic releases and Treasury auctions.',
  },
  {
    id: 'alerts',
    label: 'Alerts',
    href: '/alerts',
    icon: 'alert',
    phase: 3,
    summary: 'Conditions worth being told about, on price, valuation, macro and thesis.',
  },
  {
    id: 'teach',
    label: 'Teach Me',
    href: '/teach',
    icon: 'teach',
    phase: 1,
    summary: 'Progressive explanation of every metric, from plain English to mechanics.',
  },
]

export const SETTINGS_ITEM: NavItem = {
  id: 'settings',
  label: 'Settings',
  href: '/settings',
  icon: 'settings',
  phase: 1,
  summary: 'Data providers, density, persistence and attribution.',
}

/**
 * How a destination's readiness is named.
 *
 * "Phase 3" is a word from a plan, not from the product. What a reader needs to
 * know standing in front of a navigation entry is whether it works, and the
 * only useful distinction is between the screens that do and the screens that
 * are deliberately empty until a later version.
 */
export const PHASE_LABEL: Record<Phase, string> = {
  1: 'Available',
  2: 'V1.1',
  3: 'V1.1',
  4: 'V1.1',
}

export function navItemFor(path: string): NavItem | undefined {
  if (path === '/') return NAV[0]
  return [...NAV, SETTINGS_ITEM].find((item) => item.href !== '/' && path.startsWith(item.href))
}
