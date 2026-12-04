import { useSyncExternalStore } from 'react';

/**
 * Persistence layer. Small synchronous state (settings) lives in
 * localStorage so the first paint has the right theme; everything else is
 * kept in IndexedDB. All stores are hydrated before React mounts, so reads
 * are synchronous everywhere in the app.
 */

const DB_NAME = 'nexus';
const KV = 'kv';
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(KV);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const r = d.transaction(KV).objectStore(KV).get(key);
      r.onsuccess = () => resolve(r.result as T | undefined);
      r.onerror = () => reject(r.error);
    });
  } catch {
    return undefined;
  }
}

export async function idbSet(key: string, value: unknown): Promise<void> {
  try {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(KV, 'readwrite');
      tx.objectStore(KV).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* storage unavailable (private mode / quota): state stays in memory */
  }
}

export async function idbDel(key: string): Promise<void> {
  try {
    const d = await db();
    await new Promise<void>((resolve) => {
      const tx = d.transaction(KV, 'readwrite');
      tx.objectStore(KV).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* ignore */
  }
}

export async function idbKeys(prefix: string): Promise<string[]> {
  try {
    const d = await db();
    return await new Promise((resolve) => {
      const r = d.transaction(KV).objectStore(KV).getAllKeys();
      r.onsuccess = () => resolve((r.result as string[]).filter((k) => typeof k === 'string' && k.startsWith(prefix)));
      r.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export interface Store<T> {
  key: string;
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(fn: () => void): () => void;
  hydrate(): Promise<void>;
  reset(): void;
  /** Included in export/import bundles. */
  exportable: boolean;
}

const registry: Store<any>[] = [];

interface Opts<T> {
  /** localStorage (sync) instead of IndexedDB. */
  sync?: boolean;
  /** Merge persisted value over defaults (for object stores that gain fields). */
  merge?: (saved: any, initial: T) => T;
  exportable?: boolean;
}

export function createStore<T>(key: string, initial: T, opts: Opts<T> = {}): Store<T> {
  let value = initial;
  const subs = new Set<() => void>();
  const fullKey = `nexus:${key}`;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const persist = () => {
    if (opts.sync) {
      try {
        localStorage.setItem(fullKey, JSON.stringify(value));
      } catch {
        /* ignore */
      }
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => void idbSet(fullKey, value), 120);
  };

  const apply = (saved: unknown) => {
    if (saved === undefined || saved === null) return;
    value = opts.merge ? opts.merge(saved, initial) : (saved as T);
  };

  if (opts.sync) {
    try {
      const raw = localStorage.getItem(fullKey);
      if (raw) apply(JSON.parse(raw));
    } catch {
      /* ignore */
    }
  }

  const store: Store<T> = {
    key,
    exportable: opts.exportable ?? true,
    get: () => value,
    set(next) {
      const v = typeof next === 'function' ? (next as (p: T) => T)(value) : next;
      if (Object.is(v, value)) return;
      value = v;
      persist();
      subs.forEach((f) => f());
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    async hydrate() {
      if (opts.sync) return;
      apply(await idbGet(fullKey));
      subs.forEach((f) => f());
    },
    reset() {
      store.set(initial);
    },
  };
  registry.push(store);
  return store;
}

export function useStore<T>(store: Store<T>): T;
export function useStore<T, S>(store: Store<T>, selector: (v: T) => S): S;
export function useStore<T, S>(store: Store<T>, selector?: (v: T) => S) {
  const v = useSyncExternalStore(store.subscribe, store.get, store.get);
  return selector ? selector(v) : v;
}

export const hydrateAll = () => Promise.all(registry.map((s) => s.hydrate()));

export function exportAll(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const s of registry) if (s.exportable) out[s.key] = s.get();
  return out;
}

export function importAll(data: Record<string, unknown>): string[] {
  const done: string[] = [];
  for (const s of registry) {
    if (s.exportable && data[s.key] !== undefined) {
      s.set(data[s.key] as never);
      done.push(s.key);
    }
  }
  return done;
}

export function resetAll() {
  for (const s of registry) if (s.exportable) s.reset();
}

export const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
