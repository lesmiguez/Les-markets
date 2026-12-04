import { useSyncExternalStore } from 'react';
import { defineSource, getJSON } from '../core/data';
import { createStore } from '../core/store';

/**
 * Network diagnostics. Everything here is measured from this browser: HTTP
 * round-trip timing (not ICMP ping), the Network Information API where the
 * browser exposes it, and the public address as seen by an echo service.
 */

export const publicIp = defineSource<{ ip: string }>({
  id: 'public-ip',
  label: 'Public IP address',
  provider: 'ipify',
  home: 'https://www.ipify.org/',
  group: 'net',
  kind: 'live',
  ttl: 10 * 60_000,
  load: ({ signal }) => getJSON('https://api.ipify.org?format=json', { signal, timeout: 10000 }),
});

export interface LinkInfo {
  online: boolean;
  /** Network Information API — Chromium only; undefined elsewhere. */
  type?: string;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  supported: boolean;
}

export function linkInfo(): LinkInfo {
  const c = (navigator as any).connection ?? (navigator as any).mozConnection ?? (navigator as any).webkitConnection;
  return { online: navigator.onLine, supported: !!c, type: c?.type, effectiveType: c?.effectiveType, downlink: c?.downlink, rtt: c?.rtt, saveData: c?.saveData };
}

let linkSnap: LinkInfo = linkInfo();
const linkSubs = new Set<() => void>();
function linkChanged() {
  linkSnap = linkInfo();
  linkSubs.forEach((f) => f());
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', linkChanged);
  window.addEventListener('offline', linkChanged);
  (navigator as any).connection?.addEventListener?.('change', linkChanged);
}
export function useLink(): LinkInfo {
  return useSyncExternalStore(
    (fn) => {
      linkSubs.add(fn);
      return () => linkSubs.delete(fn);
    },
    () => linkSnap,
  );
}

export interface ProbeTarget {
  id: string;
  label: string;
  url: string;
  /** Same-origin targets can be read; others are timed as opaque requests. */
  sameOrigin?: boolean;
}
export const PROBE_TARGETS: ProbeTarget[] = [
  { id: 'origin', label: 'NEXUS host', url: `${typeof location !== 'undefined' ? location.origin : ''}${import.meta.env.BASE_URL}manifest.webmanifest`, sameOrigin: true },
  { id: 'cloudflare', label: 'Cloudflare edge', url: 'https://www.cloudflare.com/cdn-cgi/trace' },
  { id: 'google', label: 'Google edge', url: 'https://www.gstatic.com/generate_204' },
  { id: 'noaa', label: 'NOAA SWPC', url: 'https://services.swpc.noaa.gov/products/summary/10cm-flux.json' },
];

export interface ProbeResult {
  id: string;
  label: string;
  samples: (number | null)[];
  min: number | null;
  median: number | null;
  max: number | null;
  /** Mean absolute difference between consecutive samples. */
  jitter: number | null;
  lossPct: number;
}

async function timeOnce(t: ProbeTarget, timeout = 6000): Promise<number | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const sep = t.url.includes('?') ? '&' : '?';
  const t0 = performance.now();
  try {
    await fetch(`${t.url}${sep}nx=${Math.random().toString(36).slice(2)}`, { mode: t.sameOrigin ? 'same-origin' : 'no-cors', cache: 'no-store', signal: ctl.signal, credentials: 'omit' });
    return performance.now() - t0;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function summarise(t: ProbeTarget, samples: (number | null)[]): ProbeResult {
  const good = samples.filter((x): x is number => x !== null).sort((a, b) => a - b);
  const seq = samples.filter((x): x is number => x !== null);
  let jitter: number | null = null;
  if (seq.length > 1) jitter = seq.slice(1).reduce((a, v, i) => a + Math.abs(v - seq[i]), 0) / (seq.length - 1);
  return {
    id: t.id, label: t.label, samples,
    min: good[0] ?? null, median: good.length ? good[Math.floor(good.length / 2)] : null, max: good[good.length - 1] ?? null,
    jitter, lossPct: samples.length ? ((samples.length - good.length) / samples.length) * 100 : 0,
  };
}

/** Sequential HTTP round-trips to each target. The first sample (connection setup) is discarded. */
export async function runProbes(count = 6, onProgress?: (r: ProbeResult[]) => void, targets = PROBE_TARGETS): Promise<ProbeResult[]> {
  const raw: (number | null)[][] = targets.map(() => []);
  const view = () => targets.map((t, i) => summarise(t, raw[i].slice(1)));
  for (let n = 0; n <= count; n++) {
    await Promise.all(targets.map(async (t, i) => void raw[i].push(await timeOnce(t))));
    onProgress?.(view());
  }
  return view();
}

export interface Throughput {
  mbps: number;
  bytes: number;
  ms: number;
}
/** Download-rate estimate from Cloudflare's public speed-test endpoint. */
export async function measureDownlink(bytes = 4_000_000, onProgress?: (mbps: number) => void): Promise<Throughput> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const t0 = performance.now();
    const res = await fetch(`https://speed.cloudflare.com/__down?bytes=${bytes}&nx=${Date.now()}`, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.byteLength;
      onProgress?.((got * 8) / ((performance.now() - t0) / 1000) / 1e6);
    }
    const ms = performance.now() - t0;
    return { mbps: (got * 8) / (ms / 1000) / 1e6, bytes: got, ms };
  } catch (e: any) {
    throw new Error(e?.name === 'AbortError' ? 'Throughput test timed out' : 'Throughput endpoint unreachable');
  } finally {
    clearTimeout(timer);
  }
}

/** Qualitative grade from median round-trip, jitter and loss. Thresholds are shown in the UI. */
export function gradeLink(r: ProbeResult[]): { grade: string; cls: string; basis: string } {
  const ok = r.filter((x) => x.median !== null);
  if (!ok.length) return { grade: 'NO LINK', cls: 'crit', basis: 'No probe target answered' };
  const med = ok.map((x) => x.median!).sort((a, b) => a - b)[Math.floor(ok.length / 2)];
  const jit = Math.max(...ok.map((x) => x.jitter ?? 0));
  const loss = r.reduce((a, x) => a + x.lossPct, 0) / r.length;
  const basis = `median ${med.toFixed(0)} ms · jitter ${jit.toFixed(0)} ms · loss ${loss.toFixed(0)}%`;
  if (loss >= 25 || med > 800) return { grade: 'POOR', cls: 'crit', basis };
  if (loss > 5 || med > 300 || jit > 150) return { grade: 'DEGRADED', cls: 'warn', basis };
  if (med > 120 || jit > 50) return { grade: 'FAIR', cls: 'blue', basis };
  return { grade: 'GOOD', cls: 'ok', basis };
}

// ── Connection history ───────────────────────────────────────

export interface NetLogEntry {
  t: number;
  event: 'online' | 'offline' | 'test' | 'change' | 'start';
  type?: string;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  medianMs?: number;
  jitterMs?: number;
  lossPct?: number;
  mbps?: number;
  ip?: string;
  grade?: string;
}
export const netlog = createStore<NetLogEntry[]>('netlog', []);

export function logNet(event: NetLogEntry['event'], extra: Partial<NetLogEntry> = {}) {
  const l = linkInfo();
  const ip = publicIp.get().data?.ip;
  netlog.set((prev) => [{ t: Date.now(), event, type: l.type, effectiveType: l.effectiveType, downlink: l.downlink, rtt: l.rtt, ip, ...extra }, ...prev].slice(0, 400));
}

let logging = false;
export function startNetLogging() {
  if (logging) return;
  logging = true;
  logNet(navigator.onLine ? 'start' : 'offline');
  window.addEventListener('online', () => logNet('online'));
  window.addEventListener('offline', () => logNet('offline'));
  let last = linkInfo().effectiveType;
  (navigator as any).connection?.addEventListener?.('change', () => {
    const now = linkInfo().effectiveType;
    if (now !== last) {
      last = now;
      logNet('change');
    }
  });
}
