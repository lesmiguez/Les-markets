/**
 * Async resources.
 *
 * Panels in this terminal load independently and must fail independently: a
 * dead news feed cannot be allowed to blank the market cockpit. Every panel
 * therefore owns a `Resource`, which is a small state machine:
 *
 *   idle → loading → ready
 *                  ↘ error
 *
 * A resource that has previously succeeded keeps serving its last value while
 * refreshing, and marks it `stale`. That is what stops the screen flashing on
 * every poll — and, more importantly, it lets the UI say plainly that a figure
 * is old rather than quietly presenting it as live.
 */

import { batch, signal, type ReadSignal } from './signal.ts'

export type ResourceStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ResourceState<T> {
  status: ResourceStatus
  data: T | null
  error: Error | null
  /** Wall-clock time the current `data` was fetched. */
  fetchedAt: number | null
  /** True when data is being refreshed over an existing value. */
  refreshing: boolean
}

export interface Resource<T> {
  state: ReadSignal<ResourceState<T>>
  data: ReadSignal<T | null>
  status: ReadSignal<ResourceStatus>
  error: ReadSignal<Error | null>
  /** True when a value is present but older than its freshness budget. */
  stale: ReadSignal<boolean>
  refresh: () => Promise<void>
  dispose: () => void
}

export interface ResourceOptions {
  /** Poll interval in ms. Omit for fetch-once. */
  pollMs?: number
  /** Age in ms after which the held value is considered stale. */
  staleMs?: number
  /** Delay the first fetch (used to stagger panel loads on first paint). */
  initialDelayMs?: number
  /** Pause polling when the tab is hidden. Defaults to true. */
  pauseWhenHidden?: boolean
  /** Label used in error reporting. */
  label?: string
}

export function createResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  options: ResourceOptions = {},
): Resource<T> {
  const state = signal<ResourceState<T>>({
    status: 'idle',
    data: null,
    error: null,
    fetchedAt: null,
    refreshing: false,
  })

  // `now` ticks only while a stale threshold is configured, so that the
  // staleness indicator updates without every panel running a timer.
  const now = signal(Date.now())

  let controller: AbortController | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let staleTimer: ReturnType<typeof setInterval> | null = null
  let startTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  let inFlight = 0

  async function load(): Promise<void> {
    if (disposed) return
    const generation = ++inFlight
    controller?.abort()
    controller = new AbortController()

    const previous = state.peek()
    state.set({
      ...previous,
      status: previous.data !== null ? 'ready' : 'loading',
      refreshing: true,
      error: previous.data !== null ? previous.error : null,
    })

    try {
      const data = await fetcher(controller.signal)
      if (disposed || generation !== inFlight) return
      batch(() => {
        state.set({
          status: 'ready',
          data,
          error: null,
          fetchedAt: Date.now(),
          refreshing: false,
        })
        now.set(Date.now())
      })
    } catch (err) {
      if (disposed || generation !== inFlight) return
      if (err instanceof DOMException && err.name === 'AbortError') return
      const error = err instanceof Error ? err : new Error(String(err))
      if (options.label) error.message = `${options.label}: ${error.message}`
      state.update((prev) => ({
        ...prev,
        // Keep the last good value visible; the UI marks it as degraded.
        status: prev.data !== null ? 'ready' : 'error',
        error,
        refreshing: false,
      }))
    }
  }

  function startPolling(): void {
    if (pollTimer || !options.pollMs || disposed) return
    pollTimer = setInterval(() => {
      if (options.pauseWhenHidden !== false && document.visibilityState === 'hidden') return
      void load()
    }, options.pollMs)
  }

  if (options.staleMs) {
    staleTimer = setInterval(() => now.set(Date.now()), Math.min(options.staleMs, 15_000))
  }

  if (options.initialDelayMs && options.initialDelayMs > 0) {
    startTimer = setTimeout(() => {
      void load()
      startPolling()
    }, options.initialDelayMs)
  } else {
    void load()
    startPolling()
  }

  const onVisible = (): void => {
    if (document.visibilityState === 'visible' && options.pollMs) void load()
  }
  document.addEventListener('visibilitychange', onVisible)

  const read = <R>(select: (s: ResourceState<T>) => R): ReadSignal<R> => {
    const accessor = (() => select(state())) as ReadSignal<R>
    accessor.peek = () => select(state.peek())
    return accessor
  }

  const stale = (() => {
    const s = state()
    if (!options.staleMs || s.fetchedAt === null) return false
    return now() - s.fetchedAt > options.staleMs
  }) as ReadSignal<boolean>
  stale.peek = () => {
    const s = state.peek()
    if (!options.staleMs || s.fetchedAt === null) return false
    return Date.now() - s.fetchedAt > options.staleMs
  }

  return {
    state,
    data: read((s) => s.data),
    status: read((s) => s.status),
    error: read((s) => s.error),
    stale,
    refresh: load,
    dispose: () => {
      disposed = true
      controller?.abort()
      if (pollTimer) clearInterval(pollTimer)
      if (staleTimer) clearInterval(staleTimer)
      if (startTimer) clearTimeout(startTimer)
      document.removeEventListener('visibilitychange', onVisible)
    },
  }
}

/** Debounce an async call — used by the command bar and symbol search. */
export function debounce<Args extends unknown[]>(
  fn: (...args: Args) => void,
  ms: number,
): ((...args: Args) => void) & { cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const wrapped = (...args: Args): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn(...args), ms)
  }
  wrapped.cancel = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  return wrapped
}

/** Run promises with a concurrency cap, preserving input order. */
export async function mapLimit<In, Out>(
  items: readonly In[],
  limit: number,
  fn: (item: In, index: number) => Promise<Out>,
): Promise<Out[]> {
  const results = new Array<Out>(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      const item = items[index] as In
      results[index] = await fn(item, index)
    }
  })
  await Promise.all(workers)
  return results
}
