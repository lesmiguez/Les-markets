/**
 * Application shell.
 *
 * Owns the layout, the router table and the view lifecycle. Each navigation
 * disposes the previous view's reactive scope, which tears down its polling
 * resources, observers and listeners — without that, moving between screens
 * for an hour would leave a dozen timers polling panels nobody is looking at.
 */

import { h, render } from '../core/dom.ts'
import { createRoot, effect, onCleanup, type Dispose } from '../core/signal.ts'
import { Router, type LocationAdapter, type RouteMatch } from '../core/router.ts'
import { createResource } from '../core/async.ts'
import { startClock } from '../core/clock.ts'
import { api, type SystemStatus } from '../providers/client.ts'
import { store } from '../persistence/store.ts'
import type { MarketStatus } from '../domain/types.ts'
import { sidebar } from './sidebar.ts'
import { commandBar } from './commandbar.ts'
import { statusBar } from './statusbar.ts'
import { NAV } from './navigation.ts'
import { homeView } from '../views/home.ts'
import { pulseView } from '../views/pulse.ts'
import { macroView } from '../views/macro.ts'
import { companyView } from '../views/company.ts'
import { companyLandingView } from '../views/companyLanding.ts'
import { watchlistsView } from '../views/watchlists.ts'
import { portfolioView } from '../views/portfolio.ts'
import type { AppCapabilities } from './capabilities.ts'
import { teachView } from '../views/teach.ts'
import { settingsView } from '../views/settings.ts'
import { compareView } from '../views/compare.ts'
import { researchView } from '../views/research.ts'
import { deferredView } from '../views/deferred.ts'
import {
  ALERTS_DEFERRED,
  CALENDAR_DEFERRED,
  SCREENER_DEFERRED,
} from '../views/deferredSpecs.ts'
import { panel } from '../components/panel.ts'
import { emptyState } from '../components/states.ts'

type ViewFactory = () => HTMLElement

/**
 * Mount the application.
 *
 * `location` exists for the Claude Artifact build, which cannot use the History
 * API — see `src/artifact/`. The canonical application passes nothing and gets
 * real URLs.
 */
export function mountApp(
  host: HTMLElement,
  options: { location?: LocationAdapter; capabilities?: AppCapabilities } = {},
): void {
  startClock()

  const router: Router<ViewFactory> = new Router<ViewFactory>(
    [
      { pattern: '/', handler: () => () => homeView(router) },
      { pattern: '/pulse', handler: () => () => pulseView(router) },
      { pattern: '/macro', handler: () => () => macroView(router) },
      { pattern: '/macro/:section', handler: () => () => macroView(router) },
      { pattern: '/company', handler: () => () => companyLandingView(router) },
      {
        pattern: '/company/:symbol',
        handler: (match: RouteMatch) => () => companyView(match.params['symbol'] ?? ''),
      },
      {
        pattern: '/compare',
        handler: (match: RouteMatch) => () =>
          compareView({
            ...(match.query.get('a') ? { a: match.query.get('a') as string } : {}),
            ...(match.query.get('b') ? { b: match.query.get('b') as string } : {}),
          }),
      },
      { pattern: '/portfolio', handler: () => () => portfolioView(options.capabilities ?? {}) },
      ...(options.capabilities?.accountImport
        ? [
            {
              pattern: '/portfolio/import',
              handler: () => () => (options.capabilities as AppCapabilities).accountImport!(),
            },
          ]
        : []),
      { pattern: '/watchlists', handler: () => () => watchlistsView() },
      {
        pattern: '/research',
        handler: (match: RouteMatch) => () => researchView(match.query.get('symbol') ?? undefined),
      },
      { pattern: '/screeners', handler: () => () => deferredView(SCREENER_DEFERRED) },
      { pattern: '/calendar', handler: () => () => deferredView(CALENDAR_DEFERRED) },
      { pattern: '/alerts', handler: () => () => deferredView(ALERTS_DEFERRED) },
      { pattern: '/teach', handler: () => () => teachView() },
      { pattern: '/settings', handler: () => () => settingsView() },
    ],
    (match: RouteMatch) => () => notFoundView(match.path),
    options.location,
  )

  // --- Shell-level resources --------------------------------------------------
  const system = createResource<SystemStatus>((signal) => api.system.status(signal), {
    pollMs: 30_000,
    label: 'System status',
  })

  const marketStatus = createResource<MarketStatus>((signal) => api.market.status(signal), {
    pollMs: 60_000,
    label: 'Market status',
  })

  // --- Appearance, density and sidebar state reflected onto the document ------
  effect(() => {
    const theme = store.snapshot().settings.theme
    document.documentElement.dataset['theme'] = theme
    // Tells the browser which scrollbars, form controls and default canvas to
    // draw before any of our CSS applies.
    document.documentElement.style.colorScheme =
      theme === 'system' ? 'light dark' : theme === 'dark' ? 'dark' : 'light'
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#10141b' : '#f4f7fb')
  })

  effect(() => {
    const density = store.snapshot().settings.density
    document.documentElement.dataset['density'] = density
  })

  effect(() => {
    document.documentElement.dataset['provenance'] = store.snapshot().settings.alwaysShowProvenance
      ? 'always'
      : 'hover'
  })

  // --- Layout -----------------------------------------------------------------
  const main = h('main', { class: 'view-host', id: 'main', attr: { tabindex: '-1' } })

  const shell = h(
    'div',
    { class: () => `shell${store.snapshot().settings.sidebarCollapsed ? ' is-collapsed' : ''}` },
    h('a', { class: 'skip-link', attr: { href: '#main' }, text: 'Skip to content' }),
    sidebar(router),
    h(
      'div',
      { class: 'workspace' },
      commandBar(router, () => marketStatus.data()),
      main,
      statusBar(system),
    ),
  )

  render(host, shell)

  // --- View lifecycle ---------------------------------------------------------
  let disposeView: Dispose | null = null

  effect(() => {
    // Re-runs on every navigation because `resolve` reads the location signal.
    const factory = router.resolve()

    disposeView?.()
    const root = createRoot(() => factory())
    disposeView = root.dispose
    render(main, root.value)

    // A new screen starts at the top, and focus moves with it for keyboard users.
    main.scrollTop = 0
    if (document.activeElement === document.body) main.focus({ preventScroll: true })
  })

  onCleanup(() => {
    disposeView?.()
    system.dispose()
    marketStatus.dispose()
  })

  // --- Keyboard shortcuts -----------------------------------------------------
  document.addEventListener('keydown', (ev) => {
    const target = ev.target as HTMLElement | null
    const typing =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target?.isContentEditable
    if (typing) return

    if ((ev.metaKey || ev.ctrlKey) && ev.key === '\\') {
      ev.preventDefault()
      store.toggleSidebar()
      return
    }

    // Bare digits jump between the primary destinations.
    if (!ev.metaKey && !ev.ctrlKey && !ev.altKey && /^[1-7]$/.test(ev.key)) {
      const item = NAV.find((n) => n.key === ev.key)
      if (item) {
        ev.preventDefault()
        router.navigate(item.href)
      }
    }
  })

  router.start()
}

function notFoundView(path: string): HTMLElement {
  return h(
    'div',
    { class: 'view view-notfound' },
    panel(
      { title: 'Nothing here' },
      emptyState({
        title: `No screen at ${path}`,
        detail: 'The address does not match any destination in this build.',
        action: h('a', {
          class: 'btn btn-subtle btn-sm',
          attr: { href: '/' },
          text: 'Back to Home',
        }),
      }),
    ),
  )
}
