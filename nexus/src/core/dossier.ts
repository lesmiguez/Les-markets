/**
 * Dossier: the one place any "thing" in NEXUS can be opened, cross-referenced and saved.
 * Modules call openDossier(entity); the dossier sheet (src/dossier) renders it with
 * location context, nearby events, history and bookmarking.
 */
import { useSyncExternalStore } from 'react';
import { createStore } from './store';
import { logActivity } from './activity';

export type EntityKind = 'quake' | 'event' | 'alert' | 'storm' | 'launch' | 'satellite' | 'place' | 'outage' | 'vuln' | 'article' | 'body' | 'instrument';

export interface Entity {
  /** Stable id, unique within its kind (e.g. the USGS event id). */
  id: string;
  kind: EntityKind;
  title: string;
  subtitle?: string;
  /** Epoch ms the thing happened / was issued. */
  time?: number;
  lat?: number;
  lon?: number;
  /** Provider name for attribution. */
  source?: string;
  url?: string;
  /** Free-form facts shown as a key/value table. */
  facts?: Record<string, string | number>;
  /** Longer text (alert body, description). */
  body?: string;
  /** Kind-specific extras, e.g. { mag, depthKm } or { noradId }. */
  meta?: Record<string, string | number | boolean>;
}

export interface Bookmark extends Entity {
  savedAt: number;
  note?: string;
  tags?: string[];
}

/** Saved entities — part of the user's backup. */
export const bookmarks = createStore<Bookmark[]>('bookmarks', []);
/** Recently opened entities (most recent first, capped). */
export const recents = createStore<(Entity & { openedAt: number })[]>('recents', [], { exportable: false });

const key = (e: Pick<Entity, 'id' | 'kind'>) => `${e.kind}:${e.id}`;
export const entityKey = key;
export const isBookmarked = (e: Pick<Entity, 'id' | 'kind'>) => bookmarks.get().some((b) => key(b) === key(e));
export function toggleBookmark(e: Entity): boolean {
  const on = isBookmarked(e);
  bookmarks.set((list) => (on ? list.filter((b) => key(b) !== key(e)) : [{ ...e, savedAt: Date.now() }, ...list]));
  logActivity('save', e.kind, `${on ? 'Removed bookmark' : 'Bookmarked'}: ${e.title}`);
  return !on;
}

let current: Entity | null = null;
const subs = new Set<() => void>();
export function openDossier(e: Entity): void {
  current = e;
  recents.set((list) => [{ ...e, openedAt: Date.now() }, ...list.filter((r) => key(r) !== key(e))].slice(0, 40));
  logActivity('user', e.kind, `Opened ${e.title}`);
  subs.forEach((f) => f());
}
export function closeDossier(): void {
  current = null;
  subs.forEach((f) => f());
}
const subscribe = (fn: () => void) => (subs.add(fn), () => subs.delete(fn));
export function useDossier(): Entity | null {
  return useSyncExternalStore(subscribe, () => current, () => current);
}
