/**
 * History-API router.
 *
 * Small by design: a route table of patterns, a signal holding the current
 * match, and one delegated click handler so every internal <a> works without
 * ceremony. The server serves index.html for any non-asset, non-API path, so
 * deep links and refreshes behave.
 */

import { signal, type ReadSignal } from './signal.ts'

export interface RouteMatch {
  /** The matched pattern, e.g. "/company/:symbol". */
  pattern: string
  path: string
  params: Record<string, string>
  query: URLSearchParams
  hash: string
}

export interface RouteDef<T = unknown> {
  pattern: string
  handler: (match: RouteMatch) => T
}

interface CompiledRoute<T> {
  pattern: string
  segments: string[]
  handler: (match: RouteMatch) => T
}

function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean)
}

function matchSegments(
  routeSegments: readonly string[],
  pathSegments: readonly string[],
): Record<string, string> | null {
  const params: Record<string, string> = {}

  for (let i = 0; i < routeSegments.length; i++) {
    const routeSeg = routeSegments[i]
    if (routeSeg === undefined) return null

    // Catch-all: "/macro/*" absorbs the remainder.
    if (routeSeg === '*') {
      params['rest'] = pathSegments.slice(i).join('/')
      return params
    }

    const pathSeg = pathSegments[i]
    if (pathSeg === undefined) {
      // Optional trailing param: "/macro/:section?"
      if (routeSeg.startsWith(':') && routeSeg.endsWith('?')) continue
      return null
    }

    if (routeSeg.startsWith(':')) {
      const name = routeSeg.slice(1).replace(/\?$/, '')
      params[name] = decodeURIComponent(pathSeg)
    } else if (routeSeg !== pathSeg) {
      return null
    }
  }

  // Extra path segments mean this is not the route.
  if (pathSegments.length > routeSegments.length) return null
  return params
}

export class Router<T> {
  private readonly routes: CompiledRoute<T>[]
  private readonly notFound: (match: RouteMatch) => T
  private readonly current = signal<RouteMatch>(readLocation())

  constructor(routes: RouteDef<T>[], notFound: (match: RouteMatch) => T) {
    this.routes = routes.map((r) => ({
      pattern: r.pattern,
      segments: splitPath(r.pattern),
      handler: r.handler,
    }))
    this.notFound = notFound
  }

  /** The active location. Read inside an effect to re-render on navigation. */
  get location(): ReadSignal<RouteMatch> {
    return this.current
  }

  /** Resolve the current location to a view. */
  resolve(): T {
    const loc = this.current()
    for (const route of this.routes) {
      const params = matchSegments(route.segments, splitPath(loc.path))
      if (params) return route.handler({ ...loc, pattern: route.pattern, params })
    }
    return this.notFound(loc)
  }

  /** True when `path` is the active route (or a parent of it). */
  isActive(path: string, exact = false): boolean {
    const current = this.current().path
    if (exact || path === '/') return current === path
    return current === path || current.startsWith(path + '/')
  }

  navigate(to: string, options: { replace?: boolean; state?: unknown } = {}): void {
    const url = new URL(to, window.location.origin)
    const target = url.pathname + url.search + url.hash
    const currentHref = window.location.pathname + window.location.search + window.location.hash
    if (target === currentHref) return

    if (options.replace) window.history.replaceState(options.state ?? null, '', target)
    else window.history.pushState(options.state ?? null, '', target)

    this.current.set(readLocation())
  }

  /** Begin listening to popstate and intercepting internal link clicks. */
  start(): () => void {
    const onPop = () => this.current.set(readLocation())
    window.addEventListener('popstate', onPop)

    const onClick = (ev: MouseEvent) => {
      if (ev.defaultPrevented || ev.button !== 0) return
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return

      const anchor = (ev.target as Element | null)?.closest?.('a')
      if (!anchor) return
      const href = anchor.getAttribute('href')
      if (!href || href.startsWith('#')) return
      if (anchor.target && anchor.target !== '_self') return
      if (anchor.hasAttribute('download')) return
      if (anchor.dataset['external'] !== undefined) return

      const url = new URL(href, window.location.origin)
      if (url.origin !== window.location.origin) return

      ev.preventDefault()
      this.navigate(url.pathname + url.search + url.hash)
    }
    document.addEventListener('click', onClick)

    return () => {
      window.removeEventListener('popstate', onPop)
      document.removeEventListener('click', onClick)
    }
  }
}

function readLocation(): RouteMatch {
  const { pathname, search, hash } = window.location
  return {
    pattern: '',
    path: pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname,
    params: {},
    query: new URLSearchParams(search),
    hash,
  }
}
