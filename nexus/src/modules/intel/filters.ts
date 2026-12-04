import { createStore } from '../../core/store';
import { CATS, type IntelCat, type IntelEvent } from '../../sources/intel';
import { distanceKm } from '../../core/geo';

export type Recency = '1h' | '6h' | '24h' | '3d' | '7d' | 'all';
export const RECENCY: { v: Recency; l: string; ms: number }[] = [
  { v: '1h', l: '1H', ms: 3600e3 },
  { v: '6h', l: '6H', ms: 6 * 3600e3 },
  { v: '24h', l: '24H', ms: 86400e3 },
  { v: '3d', l: '3D', ms: 3 * 86400e3 },
  { v: '7d', l: '7D', ms: 7 * 86400e3 },
  { v: 'all', l: 'All', ms: Infinity },
];

export interface IntelFilters {
  /** Category layers; a missing key means enabled. */
  cats: Partial<Record<IntelCat, boolean>>;
  /** 'all', 'near' or a region name from core/geo REGIONS. */
  region: string;
  radiusKm: number;
  recency: Recency;
  minSig: 1 | 2 | 3 | 4;
  sort: 'recent' | 'sig';
  /** Primary display: WebGL globe or flat chart. */
  view: 'globe' | 'map';
  /** Optional globe layers. */
  aurora: boolean;
  zones: boolean;
  tracks: boolean;
}

export const DEFAULT_FILTERS: IntelFilters = { cats: {}, region: 'all', radiusKm: 1000, recency: 'all', minSig: 1, sort: 'recent', view: 'globe', aurora: false, zones: false, tracks: true };

/** View state for the Intel module. Not part of export bundles. */
export const filters = createStore<IntelFilters>('intel-filters', DEFAULT_FILTERS, {
  exportable: false,
  merge: (saved, initial) => ({ ...initial, ...saved, cats: { ...(saved?.cats ?? {}) } }),
});
// Stores created inside a lazily loaded module miss the boot-time hydration pass.
void filters.hydrate();

export const catOn = (f: IntelFilters, c: IntelCat) => f.cats[c] !== false;

export interface Filtered {
  /** Passing every filter, in display order. */
  shown: IntelEvent[];
  /** Per-category count after region / recency / significance, before layer toggles. */
  counts: Record<IntelCat, number>;
  /** Dropped by a location filter only because they carry no position. */
  unlocated: number;
}

export function applyFilters(events: IntelEvent[], f: IntelFilters, me: { lat: number; lon: number }, text: string, now = Date.now()): Filtered {
  const counts = Object.fromEntries(CATS.map((c) => [c.id, 0])) as Record<IntelCat, number>;
  const win = RECENCY.find((r) => r.v === f.recency)?.ms ?? Infinity;
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown: IntelEvent[] = [];
  let unlocated = 0;
  for (const e of events) {
    // Scheduled items (launches) carry a future time and always pass recency.
    if (e.time < now - win) continue;
    if (e.sig < f.minSig) continue;
    if (f.region === 'near') {
      if (e.lat === undefined || e.lon === undefined) { unlocated++; continue; }
      if (distanceKm(me.lat, me.lon, e.lat, e.lon) > f.radiusKm) continue;
    } else if (f.region !== 'all') {
      if (!e.region) { unlocated++; continue; }
      if (e.region !== f.region) continue;
    }
    if (words.length) {
      const hay = `${e.title} ${e.source} ${e.detail ?? ''}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
    }
    counts[e.cat]++;
    if (catOn(f, e.cat)) shown.push(e);
  }
  if (f.sort === 'sig') shown.sort((a, b) => b.sig - a.sig || b.time - a.time);
  return { shown, counts, unlocated };
}

export const SIG_LABEL = ['', 'Routine', 'Notable', 'Significant', 'Critical'];
export const sigClass = (s: number) => (s >= 4 ? 'crit' : s === 3 ? 'warn' : s === 2 ? 'blue' : 'faint');

export type Shape = 'circle' | 'diamond' | 'square' | 'tri' | 'cross' | 'ring';
/** Marker glyph per category, so layers that share a colour stay distinguishable. */
export const CAT_SHAPE: Record<IntelCat, Shape> = {
  quake: 'circle', weather: 'diamond', maritime: 'tri', disaster: 'square', cyber: 'ring',
  outage: 'cross', world: 'ring', economy: 'ring', tech: 'ring', space: 'tri',
};
export const catDef = (c: IntelCat) => CATS.find((x) => x.id === c)!;
export const catVar = (c: IntelCat) => `var(--${catDef(c).color})`;
