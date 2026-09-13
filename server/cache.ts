/**
 * Server-side response cache.
 *
 * A TTL cache with request coalescing. Coalescing matters more than the TTL
 * here: on first paint the home page asks for eight things at once, and several
 * of them derive from the same upstream call. Without coalescing, a
 * rate-limited provider sees a burst; with it, it sees one request.
 *
 * Every entry carries the metadata needed to answer, for any number on screen,
 * the four questions this product promises to answer:
 *
 *   - where did it come from        → `provider`
 *   - when was it observed          → `observedAt`
 *   - when did we retrieve it       → `storedAt`
 *   - how long may it be served     → `expiresAt`, and the policy that set it
 *
 * A cache that holds only `{value, expiresAt}` can serve a forty-minute-old
 * figure while the interface says "live", because nothing downstream knows how
 * old it is. Everything here exists so that cannot happen.
 */

export interface CacheEntryMeta {
  /** Request identity: what was asked for, not just which endpoint. */
  key: string
  /** Which freshness policy governed this entry. */
  policy: string
  /** Who supplied the value. */
  provider?: string
  /** The slot state at the moment it was stored: live, stale, degraded, demo. */
  status?: string
  /** When the value was retrieved. */
  storedAt: string
  /** When it stops being servable. */
  expiresAt: string
  /** The instant the value describes, where the value carries one. */
  observedAt?: string
}

interface Entry<T> {
  value: T
  expiresAtMs: number
  meta: CacheEntryMeta
}

/** What a caller can tell the cache about the value it just computed. */
export interface ValueDescription {
  provider?: string
  status?: string
  observedAt?: string
}

export interface CacheResult<T> {
  value: T
  cached: boolean
  meta: CacheEntryMeta
}

export interface WrapOptions<T> {
  /** Seconds the value may be served. */
  ttlSeconds: number
  /** The freshness policy this TTL came from, recorded for diagnostics. */
  policy: string
  /** Pull provider, status and observation date out of the computed value. */
  describe?: (value: T) => ValueDescription
}

export class TtlCache {
  private readonly entries = new Map<string, Entry<unknown>>()
  private readonly inFlight = new Map<string, Promise<Entry<unknown>>>()

  /**
   * Return a cached value, or compute it. Concurrent callers for the same key
   * share one computation — and one set of metadata, so two callers cannot
   * disagree about when the value was retrieved.
   */
  async wrap<T>(
    key: string,
    options: WrapOptions<T>,
    compute: () => Promise<T>,
  ): Promise<CacheResult<T>> {
    const now = Date.now()
    const hit = this.entries.get(key)
    if (hit && hit.expiresAtMs > now) {
      return { value: hit.value as T, cached: true, meta: hit.meta }
    }

    const pending = this.inFlight.get(key)
    if (pending) {
      const entry = (await pending) as Entry<T>
      return { value: entry.value, cached: true, meta: entry.meta }
    }

    const promise = compute()
      .then((value) => {
        const storedAt = Date.now()
        const described = options.describe?.(value) ?? {}
        const entry: Entry<T> = {
          value,
          expiresAtMs: storedAt + options.ttlSeconds * 1000,
          meta: {
            key,
            policy: options.policy,
            storedAt: new Date(storedAt).toISOString(),
            expiresAt: new Date(storedAt + options.ttlSeconds * 1000).toISOString(),
            ...(described.provider ? { provider: described.provider } : {}),
            ...(described.status ? { status: described.status } : {}),
            ...(described.observedAt ? { observedAt: described.observedAt } : {}),
          },
        }
        this.entries.set(key, entry as Entry<unknown>)
        return entry as Entry<unknown>
      })
      .finally(() => {
        this.inFlight.delete(key)
      })

    this.inFlight.set(key, promise)
    const entry = (await promise) as Entry<T>
    return { value: entry.value, cached: false, meta: entry.meta }
  }

  invalidate(prefix?: string): void {
    if (!prefix) {
      this.entries.clear()
      return
    }
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key)
    }
  }

  /** Drop expired entries. Called on an interval so the map cannot grow without bound. */
  sweep(): void {
    const now = Date.now()
    for (const [key, entry] of this.entries) {
      if (entry.expiresAtMs <= now) this.entries.delete(key)
    }
  }

  /**
   * Everything currently held, newest first.
   *
   * Exposed so the application can show what it is serving and how old it is,
   * rather than asking a reader to take "live" on trust.
   */
  describe(): CacheEntryMeta[] {
    return [...this.entries.values()]
      .map((entry) => entry.meta)
      .sort((a, b) => b.storedAt.localeCompare(a.storedAt))
  }

  get size(): number {
    return this.entries.size
  }
}
