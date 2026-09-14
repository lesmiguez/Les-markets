/**
 * Router.
 *
 * Small by design: a route table of patterns, a signal holding the current
 * match, and one delegated click handler so every internal <a> works without
 * ceremony. The server serves index.html for any non-asset, non-API path, so
 * deep links and refreshes behave.
 *
 * **Where the location lives is pluggable.** The History API is the right answer
 * for the canonical application — real URLs, working deep links, a back button
 * that means something. It is the wrong answer inside a Claude Artifact, where
 * the page is served from a path of the host's choosing (so `/` is not where
 * the application thinks it is) and a sandboxed frame may refuse `pushState`
 * outright. Rather than have the router guess, the location is an adapter: the
 * canonical build passes the history one, the artifact passes an in-page one.
 */

import { signal, type ReadSignal } from './signal.ts'

/** Where the current route is read from and written to. */
export interface LocationAdapter {
  read(): { path: string; search: string; hash: string }
  /** Record a navigation. May be a no-op where the environment has no URL bar. */
  write(target: string, replace: boolean): void
  /** Notify on external navigation — a back button, a hash edit. */
  subscribe(onChange: () => void): () => void
}

/**
 * The History API: real URLs, real deep links, a working back button.
 *
 * `write` is defensive because some embedded contexts refuse `pushState` with a
 * SecurityError. Losing the URL update is survivable; losing navigation is not,
 * so the failure is swallowed and the router's own signal carries on.
 */
export const historyLocation: LocationAdapter = {
  read() {
    const { pathname, search, hash } = window.location
    return { path: pathname, search, hash }
  },

  write(target, replace) {
    try {
      if (replace) window.history.replaceState(null, '', target)
      else window.history.pushState(null, '', target)
    } catch {
      /* The URL could not be updated; the in-memory route still changed. */
    }
  },

  subscribe(onChange) {
    window.addEventListener('popstate', onChange)
    return () => window.removeEventListener('popstate', onChange)
  },
}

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
  private readonly adapter: LocationAdapter
  private readonly current: ReturnType<typeof signal<RouteMatch>>

  constructor(
    routes: RouteDef<T>[],
    notFound: (match: RouteMatch) => T,
    location: LocationAdapter = historyLocation,
  ) {
    this.routes = routes.map((r) => ({
      pattern: r.pattern,
      segments: splitPath(r.pattern),
      handler: r.handler,
    }))
    this.notFound = notFound
    this.adapter = location
    this.current = signal<RouteMatch>(readLocation(location))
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

  navigate(to: string, options: { replace?: boolean } = {}): void {
    const url = new URL(to, 'http://les.local')
    const target = url.pathname + url.search + url.hash
    const here = this.adapter.read()
    if (target === here.path + here.search + here.hash) return

    this.adapter.write(target, options.replace ?? false)
    this.current.set(readLocation(this.adapter))
  }

  /** Begin listening for external navigation and intercepting internal links. */
  start(): () => void {
    const onPop = (): void => this.current.set(readLocation(this.adapter))
    const unsubscribe = this.adapter.subscribe(onPop)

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

      // Only same-document links. An absolute URL to another host, or a
      // protocol-relative one, belongs to the browser.
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return

      const url = new URL(href, 'http://les.local')
      ev.preventDefault()
      this.navigate(url.pathname + url.search + url.hash)
    }
    document.addEventListener('click', onClick)

    return () => {
      unsubscribe()
      document.removeEventListener('click', onClick)
    }
  }
}

function readLocation(location: LocationAdapter): RouteMatch {
  const { path, search, hash } = location.read()
  return {
    pattern: '',
    path: path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path,
    params: {},
    query: new URLSearchParams(search),
    hash,
  }
}
