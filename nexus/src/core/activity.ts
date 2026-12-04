/**
 * Application activity log: a record of things NEXUS actually did this session
 * (fetches, failures, navigation, saves). Nothing is ever synthesised here —
 * if it is in the log, the app did it.
 */
import { useSyncExternalStore } from 'react';

export type ActivityKind = 'fetch' | 'error' | 'nav' | 'save' | 'system' | 'sensor' | 'user';
export interface Activity {
  id: number;
  t: number;
  kind: ActivityKind;
  /** Short machine-ish subject, e.g. a source id or module id. */
  subject: string;
  text: string;
  /** Milliseconds, for fetches. */
  ms?: number;
  /** Approximate payload size in bytes, when known. */
  bytes?: number;
}

const MAX = 400;
let log: Activity[] = [];
let seq = 0;
const subs = new Set<() => void>();
export const sessionStart = Date.now();
const counters = { fetches: 0, errors: 0, bytes: 0, navs: 0 };

export function logActivity(kind: ActivityKind, subject: string, text: string, extra: { ms?: number; bytes?: number } = {}): void {
  log = [{ id: ++seq, t: Date.now(), kind, subject, text, ...extra }, ...log].slice(0, MAX);
  if (kind === 'fetch') counters.fetches++;
  if (kind === 'error') counters.errors++;
  if (kind === 'nav') counters.navs++;
  if (extra.bytes) counters.bytes += extra.bytes;
  subs.forEach((f) => f());
}

export const getActivity = () => log;
export const getCounters = () => ({ ...counters });
const subscribe = (fn: () => void) => (subs.add(fn), () => subs.delete(fn));
export function useActivity(): Activity[] {
  return useSyncExternalStore(subscribe, getActivity, getActivity);
}
