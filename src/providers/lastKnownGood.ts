/**
 * Last-known-good store.
 *
 * The single most important behaviour in this phase: when a live provider
 * fails, LES Markets must not quietly substitute synthetic data. A real
 * observation that is six hours old is worth far more to a reader than a
 * plausible fabrication that is current, *provided the interface says which it
 * is looking at*.
 *
 * So every successful live response is retained here, keyed by the request that
 * produced it. On a subsequent failure the registry serves the retained value
 * and marks the slot `stale`, carrying the original retrieval time so the
 * interface can say how old it is. Only when there is nothing retained does the
 * demo engine answer, and that is reported as `degraded`.
 *
 * Retention is bounded two ways — by age and by entry count — because this runs
 * in a long-lived server process and an unbounded map keyed by user input is a
 * memory leak waiting for a bored user with a stock screener.
 */

export interface RetainedValue<T> {
  value: T
  /** When the successful upstream response was received. */
  retrievedAt: string
  /** Provider that produced it, for the envelope. */
  provider: string
}

export interface LastKnownGoodOptions {
  /** Beyond this age a retained value is no longer worth serving. */
  maxAgeMs?: number
  /** Hard ceiling on retained entries; the oldest is evicted first. */
  maxEntries?: number
}

const DEFAULT_MAX_AGE = 7 * 24 * 60 * 60 * 1000 // a week
const DEFAULT_MAX_ENTRIES = 500

export class LastKnownGoodStore {
  private readonly entries = new Map<string, RetainedValue<unknown>>()
  private readonly maxAgeMs: number
  private readonly maxEntries: number

  constructor(options: LastKnownGoodOptions = {}) {
    this.maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  }

  remember<T>(key: string, value: T, provider: string, at: Date = new Date()): void {
    // Re-inserting moves the key to the end of the iteration order, which is
    // what makes the eviction below least-recently-written rather than
    // arbitrary.
    this.entries.delete(key)
    this.entries.set(key, { value, retrievedAt: at.toISOString(), provider })

    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next()
      if (oldest.done) break
      this.entries.delete(oldest.value)
    }
  }

  /** The retained value, or null if there is none or it is past its useful age. */
  recall<T>(key: string, now: number = Date.now()): RetainedValue<T> | null {
    const hit = this.entries.get(key)
    if (!hit) return null

    const retrieved = Date.parse(hit.retrievedAt)
    if (!Number.isFinite(retrieved) || now - retrieved > this.maxAgeMs) {
      this.entries.delete(key)
      return null
    }
    return hit as RetainedValue<T>
  }

  forget(prefix?: string): void {
    if (prefix === undefined) {
      this.entries.clear()
      return
    }
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) this.entries.delete(key)
    }
  }

  get size(): number {
    return this.entries.size
  }
}
