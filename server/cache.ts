/**
 * Server-side response cache.
 *
 * A small TTL cache with request coalescing. Coalescing matters more than the
 * TTL here: on first paint the home page asks for eight things at once, and
 * several of them derive from the same upstream call. Without coalescing,
 * a rate-limited provider sees a burst; with it, it sees one request.
 */

interface Entry<T> {
  value: T
  expiresAt: number
}

export class TtlCache {
  private readonly entries = new Map<string, Entry<unknown>>()
  private readonly inFlight = new Map<string, Promise<unknown>>()

  /**
   * Return a cached value, or compute it. Concurrent callers for the same key
   * share one computation.
   */
  async wrap<T>(
    key: string,
    ttlSeconds: number,
    compute: () => Promise<T>,
  ): Promise<{ value: T; cached: boolean }> {
    const now = Date.now()
    const hit = this.entries.get(key)
    if (hit && hit.expiresAt > now) {
      return { value: hit.value as T, cached: true }
    }

    const pending = this.inFlight.get(key)
    if (pending) {
      return { value: (await pending) as T, cached: true }
    }

    const promise = compute()
      .then((value) => {
        this.entries.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 })
        return value
      })
      .finally(() => {
        this.inFlight.delete(key)
      })

    this.inFlight.set(key, promise)
    return { value: (await promise) as T, cached: false }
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
      if (entry.expiresAt <= now) this.entries.delete(key)
    }
  }

  get size(): number {
    return this.entries.size
  }
}
