/**
 * Storage adapters.
 *
 * Persistence starts in the browser because this is a single-user application
 * and a portfolio is private data that has no business leaving the machine
 * until the user decides otherwise. The interface is deliberately narrow and
 * async so that moving to a server-side store later is an adapter swap, not a
 * refactor of every call site.
 */

export interface StorageAdapter {
  readonly id: string
  get<T>(key: string): Promise<T | null>
  set<T>(key: string, value: T): Promise<void>
  remove(key: string): Promise<void>
  keys(): Promise<string[]>
  /** True when writes will actually persist. */
  readonly durable: boolean
}

const PREFIX = 'les.markets.'

/**
 * localStorage adapter.
 *
 * Guards every access: Safari private mode throws on write, some enterprise
 * policies disable storage entirely, and a quota error mid-session must not
 * take down the interface.
 */
export class LocalStorageAdapter implements StorageAdapter {
  readonly id = 'localStorage'
  readonly durable: boolean

  constructor() {
    this.durable = probe()
  }

  async get<T>(key: string): Promise<T | null> {
    if (!this.durable) return null
    try {
      const raw = window.localStorage.getItem(PREFIX + key)
      return raw === null ? null : (JSON.parse(raw) as T)
    } catch {
      // Corrupt JSON is treated as absent rather than fatal.
      return null
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (!this.durable) return
    try {
      window.localStorage.setItem(PREFIX + key, JSON.stringify(value))
    } catch (err) {
      console.warn('[les:storage] write failed', err)
    }
  }

  async remove(key: string): Promise<void> {
    if (!this.durable) return
    try {
      window.localStorage.removeItem(PREFIX + key)
    } catch {
      /* ignore */
    }
  }

  async keys(): Promise<string[]> {
    if (!this.durable) return []
    const out: string[] = []
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i)
        if (key?.startsWith(PREFIX)) out.push(key.slice(PREFIX.length))
      }
    } catch {
      /* ignore */
    }
    return out
  }
}

/** In-memory fallback. Used in tests, and when storage is unavailable. */
export class MemoryAdapter implements StorageAdapter {
  readonly id = 'memory'
  readonly durable = false
  private readonly store = new Map<string, string>()

  async get<T>(key: string): Promise<T | null> {
    const raw = this.store.get(key)
    return raw === undefined ? null : (JSON.parse(raw) as T)
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, JSON.stringify(value))
  }

  async remove(key: string): Promise<void> {
    this.store.delete(key)
  }

  async keys(): Promise<string[]> {
    return [...this.store.keys()]
  }
}

function probe(): boolean {
  try {
    const key = `${PREFIX}__probe__`
    window.localStorage.setItem(key, '1')
    window.localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

/** Pick the best available adapter for the current environment. */
export function createAdapter(): StorageAdapter {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return new MemoryAdapter()
  }
  const local = new LocalStorageAdapter()
  return local.durable ? local : new MemoryAdapter()
}
