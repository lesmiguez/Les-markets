import { logActivity } from './activity';
import { useEffect, useSyncExternalStore } from 'react';
import { idbGet, idbSet } from './store';
import { settings, type Settings } from './settings';
import { getActiveLocation, onLocationChange, type Loc } from './location';

/**
 * Data-source engine.
 *
 * Every external feed is a `Source`: a self-describing adapter with a
 * provider, attribution link, freshness window and loader. The engine owns
 * caching (memory + IndexedDB for offline fallback), de-duplicated loads,
 * exponential backoff, Retry-After handling, auto refresh while a source is
 * on screen, and the health registry rendered by the system panel.
 *
 * Adapters never invent values: a failed load keeps the last good payload
 * (flagged cached/stale) or surfaces the error.
 */

export class HttpError extends Error {
  status: number;
  retryAfter?: number;
  constructor(status: number, msg: string, retryAfter?: number) {
    super(msg);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
/** Thrown by adapters whose prerequisites (key, gateway, permission) are missing. */
export class Unconfigured extends Error {}

interface ReqOpts {
  signal?: AbortSignal;
  timeout?: number;
  headers?: Record<string, string>;
}

async function request(url: string, o: ReqOpts = {}): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), o.timeout ?? 20000);
  o.signal?.addEventListener('abort', () => ctl.abort(o.signal!.reason), { once: true });
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: o.headers, cache: 'no-store' });
    if (!res.ok) {
      const ra = Number(res.headers.get('retry-after'));
      throw new HttpError(res.status, `HTTP ${res.status}`, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
    }
    return res;
  } catch (e: any) {
    if (e instanceof HttpError) throw e;
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new Error('Request timed out');
    throw new Error(navigator.onLine ? 'Network error or blocked by CORS' : 'Device offline');
  } finally {
    clearTimeout(t);
  }
}
export const getJSON = async <T = any>(url: string, o?: ReqOpts): Promise<T> => (await request(url, o)).json();
export const getText = async (url: string, o?: ReqOpts): Promise<string> => (await request(url, o)).text();

export type SourceKind = 'live' | 'delayed' | 'snapshot' | 'computed';
export type SourceGroup = 'env' | 'intel' | 'space' | 'fin' | 'net';
export type Status = 'idle' | 'loading' | 'ok' | 'error' | 'unconfigured';

export interface LoadCtx {
  signal: AbortSignal;
  loc: Loc;
  settings: Settings;
}

export interface SourceDef<T> {
  id: string;
  label: string;
  provider: string;
  /** Human-facing attribution URL. */
  home: string;
  group: SourceGroup;
  kind: SourceKind;
  /** Freshness window in ms; also the base auto-refresh interval. */
  ttl: number;
  /** Cache varies by active location. */
  geo?: boolean;
  /** Extra cache-variant discriminator (e.g. a watchlist hash or API key presence). */
  variant?: (s: Settings) => string;
  note?: string;
  load(ctx: LoadCtx): Promise<T>;
}

export interface SourceState<T> {
  data?: T;
  status: Status;
  error?: string;
  /** Time the payload held in `data` was fetched successfully. */
  updatedAt?: number;
  lastAttempt?: number;
  /** Payload came from the offline cache and has not been confirmed this session. */
  cached: boolean;
  variant: string;
  failures: number;
  nextRetry: number;
}

export interface Source<T> extends SourceDef<T> {
  get(): SourceState<T>;
  subscribe(fn: () => void): () => void;
  /** Load if missing or older than the TTL; resolves with whatever is available. */
  ensure(force?: boolean): Promise<SourceState<T>>;
  refresh(): Promise<SourceState<T>>;
  watchers(): number;
}

const sources = new Map<string, Source<any>>();
const healthSubs = new Set<() => void>();
let healthTick = 0;
const bumpHealth = () => {
  healthTick++;
  healthSubs.forEach((f) => f());
};

const variantOf = (def: SourceDef<any>) => {
  const s = settings.get();
  const parts: string[] = [];
  if (def.geo) {
    const l = getActiveLocation();
    parts.push(`${l.lat.toFixed(2)},${l.lon.toFixed(2)}`);
  }
  if (def.variant) parts.push(def.variant(s));
  return parts.join('|');
};

export function defineSource<T>(def: SourceDef<T>): Source<T> {
  let state: SourceState<T> = { status: 'idle', cached: false, variant: '', failures: 0, nextRetry: 0 };
  const subs = new Set<() => void>();
  let inflight: Promise<SourceState<T>> | null = null;
  let abort: AbortController | null = null;
  let hydrated = '';

  const emit = (next: Partial<SourceState<T>>) => {
    state = { ...state, ...next };
    subs.forEach((f) => f());
    bumpHealth();
  };
  const cacheKey = (v: string) => `nexus:cache:${def.id}${v ? '@' + v : ''}`;

  const hydrate = async (v: string) => {
    if (hydrated === v + '!') return;
    hydrated = v + '!';
    const saved = await idbGet<{ t: number; d: T }>(cacheKey(v));
    if (saved && state.variant === v && state.data === undefined) emit({ data: saved.d, updatedAt: saved.t, cached: true });
  };

  const run = async (): Promise<SourceState<T>> => {
    const v = variantOf(def);
    if (state.variant !== v) {
      abort?.abort();
      state = { status: 'idle', cached: false, variant: v, failures: 0, nextRetry: 0 };
    }
    await hydrate(v);
    emit({ status: 'loading', lastAttempt: Date.now() });
    abort = new AbortController();
    try {
      const t0 = Date.now();
      const data = await def.load({ signal: abort.signal, loc: getActiveLocation(), settings: settings.get() });
      if (variantOf(def) !== v) return state;
      const t = Date.now();
      logActivity('fetch', def.id, `${def.label} — ${def.provider}`, { ms: t - t0 });
      emit({ data, status: 'ok', error: undefined, updatedAt: t, cached: false, failures: 0, nextRetry: 0 });
      void idbSet(cacheKey(v), { t, d: data });
    } catch (e: any) {
      if (variantOf(def) !== v) return state;
      if (e instanceof Unconfigured) {
        emit({ status: 'unconfigured', error: e.message, nextRetry: Number.MAX_SAFE_INTEGER });
      } else {
        const failures = state.failures + 1;
        const wait = e instanceof HttpError && e.retryAfter ? e.retryAfter : Math.min(30_000 * 2 ** (failures - 1), 15 * 60_000);
        emit({ status: 'error', error: String(e?.message ?? e), failures, nextRetry: Date.now() + wait });
        logActivity('error', def.id, `${def.label}: ${String(e?.message ?? e)} (next try in ${wait >= 3600_000 ? `${(wait / 3600_000).toFixed(1)} h` : wait >= 60_000 ? `${Math.round(wait / 60_000)} min` : `${Math.round(wait / 1000)} s`})`);
      }
    }
    return state;
  };

  const src: Source<T> = {
    ...def,
    get: () => state,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    watchers: () => subs.size,
    refresh() {
      if (!inflight) inflight = run().finally(() => (inflight = null));
      return inflight;
    },
    async ensure(force = false) {
      const v = variantOf(def);
      const fresh = state.variant === v && state.updatedAt !== undefined && !state.cached && Date.now() - state.updatedAt < def.ttl;
      if (fresh && !force) return state;
      if (!force && state.variant === v && Date.now() < state.nextRetry) return state;
      return src.refresh();
    },
  };
  sources.set(def.id, src);
  return src;
}

export const allSources = () => [...sources.values()];
export const sourceById = (id: string) => sources.get(id);

export interface Freshness {
  cls: 'live' | 'delayed' | 'cached' | 'stale' | 'err' | 'loading' | 'idle';
  label: string;
}

export function isStale(src: SourceDef<any>, st: SourceState<any>, now = Date.now()) {
  return st.updatedAt !== undefined && now - st.updatedAt > Math.max(src.ttl * 3, src.ttl + 120_000);
}

export function freshness(src: SourceDef<any>, st: SourceState<any>, now = Date.now()): Freshness {
  if (st.status === 'unconfigured') return { cls: 'idle', label: 'not configured' };
  if (st.data === undefined) {
    if (st.status === 'loading' || st.status === 'idle') return { cls: 'loading', label: 'acquiring' };
    return { cls: 'err', label: 'unavailable' };
  }
  const age = ageLabel(now - (st.updatedAt ?? now));
  if (isStale(src, st, now)) return { cls: 'stale', label: `stale ${age}` };
  if (st.status === 'error') return { cls: 'stale', label: `retrying · ${age}` };
  if (st.cached) return { cls: 'cached', label: `cached ${age}` };
  if (src.kind === 'live') return { cls: 'live', label: `live ${age}` };
  if (src.kind === 'computed') return { cls: 'live', label: 'computed' };
  return { cls: 'delayed', label: `${src.kind} ${age}` };
}

export function ageLabel(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export interface Live<T> extends SourceState<T> {
  src: Source<T>;
  refresh(): void;
  loading: boolean;
}

const noSub = () => () => undefined;

/** Subscribe a component to a source; loads on mount and keeps it fresh while mounted. */
export function useSource<T>(src: Source<T>, enabled = true): Live<T> {
  // A disabled source must not count as watched, or the scheduler would refresh it.
  const st = useSyncExternalStore(enabled ? src.subscribe : noSub, src.get, src.get);
  useEffect(() => {
    if (enabled) void src.ensure();
  }, [src, enabled]);
  return { ...st, src, refresh: () => void src.ensure(true), loading: st.status === 'loading' };
}

export function useHealth() {
  useSyncExternalStore(
    (fn) => {
      healthSubs.add(fn);
      return () => healthSubs.delete(fn);
    },
    () => healthTick,
    () => healthTick,
  );
  return allSources();
}

export function refreshAll(group?: SourceGroup, onlyWatched = true) {
  return Promise.all(
    allSources()
      .filter((s) => (!group || s.group === group) && (!onlyWatched || s.watchers() > 0 || s.get().updatedAt !== undefined))
      .map((s) => s.ensure(true)),
  );
}

let started = false;
/** One scheduler for the whole app: refreshes on-screen sources when due. */
export function startScheduler() {
  if (started) return;
  started = true;
  const tick = () => {
    const s = settings.get();
    if (document.hidden || !navigator.onLine || !s.autoRefresh) return;
    const now = Date.now();
    for (const src of sources.values()) {
      if (src.watchers() === 0) continue;
      const st = src.get();
      if (st.status === 'loading' || now < st.nextRetry) continue;
      const due = st.updatedAt === undefined || st.cached || now - st.updatedAt > src.ttl * s.refreshScale;
      if (due && (st.lastAttempt === undefined || now - st.lastAttempt > 10_000)) void src.refresh();
    }
  };
  setInterval(tick, 10_000);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('online', () => {
    for (const src of sources.values()) if (src.get().status === 'error') src.get().nextRetry = 0;
    tick();
  });
  onLocationChange(() => {
    for (const src of sources.values()) if (src.geo && src.watchers() > 0) void src.ensure();
  });
}
