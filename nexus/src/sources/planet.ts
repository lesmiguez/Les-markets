/**
 * Planetary layers for the globe and the dossier: aurora forecast, storm tracks,
 * regional earthquake history and conditions at an arbitrary point.
 * All endpoints are public, keyless and CORS-enabled.
 */
import { defineSource, getJSON } from '../core/data';
import { idbGet, idbSet } from '../core/store';

// ── NOAA SWPC OVATION aurora forecast ────────────────────────

export interface AuroraGrid {
  /** Model observation time (epoch ms). */
  observed: number;
  /** Time the forecast is valid for (epoch ms). */
  forecast: number;
  /** 360 × 181 probabilities (0–100), row-major by latitude from −90, column = longitude 0…359 °E. */
  grid: number[];
  /** Highest probability anywhere on the grid. */
  max: number;
  /** Lowest |latitude| (north, south) where probability reaches 10 %. */
  edgeN: number | null;
  edgeS: number | null;
}

export const aurora = defineSource<AuroraGrid>({
  id: 'swpc-ovation-globe',
  label: 'Aurora overlay for the globe (OVATION)',
  provider: 'NOAA Space Weather Prediction Center',
  home: 'https://www.swpc.noaa.gov/products/aurora-30-minute-forecast',
  group: 'space',
  kind: 'live',
  ttl: 15 * 60_000,
  note: 'OVATION Prime 30–90 minute forecast: probability of visible aurora on a 1° grid. About 0.9 MB per refresh; loaded only while the aurora layer is on.',
  async load({ signal }) {
    const j = await getJSON('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json', { signal, timeout: 45000 });
    const grid = new Array<number>(360 * 181).fill(0);
    let max = 0;
    let edgeN: number | null = null, edgeS: number | null = null;
    for (const c of j.coordinates ?? []) {
      const lon = ((Math.round(c[0]) % 360) + 360) % 360, lat = Math.round(c[1]), v = +c[2] || 0;
      if (lat < -90 || lat > 90) continue;
      grid[(lat + 90) * 360 + lon] = v;
      if (v > max) max = v;
      if (v >= 10) {
        if (lat > 0 && (edgeN === null || lat < edgeN)) edgeN = lat;
        if (lat < 0 && (edgeS === null || lat > edgeS)) edgeS = lat;
      }
    }
    if (!j.coordinates?.length) throw new Error('Empty aurora grid');
    return { observed: Date.parse(j['Observation Time']), forecast: Date.parse(j['Forecast Time']), grid, max, edgeN, edgeS };
  },
});

// ── NASA EONET severe-storm tracks ───────────────────────────

export interface StormTrack {
  id: string;
  title: string;
  open: boolean;
  url: string;
  /** Chronological fixes. */
  points: { t: number; lat: number; lon: number; kts: number | null }[];
}

export const stormTracks = defineSource<StormTrack[]>({
  id: 'eonet-storms',
  label: 'Tropical and severe storm tracks',
  provider: 'NASA EONET',
  home: 'https://eonet.gsfc.nasa.gov/',
  group: 'intel',
  kind: 'live',
  ttl: 60 * 60_000,
  note: 'Named storms tracked by EONET in the last 45 days, with every published position fix. Empty outside storm seasons.',
  async load({ signal }) {
    const j = await getJSON('https://eonet.gsfc.nasa.gov/api/v3/events?status=all&category=severeStorms&days=45&limit=40', { signal, timeout: 30000 });
    const out: StormTrack[] = [];
    for (const e of j.events ?? []) {
      const points = (e.geometry ?? [])
        .filter((g: any) => g.type === 'Point' && Array.isArray(g.coordinates))
        .map((g: any) => ({ t: Date.parse(g.date), lon: g.coordinates[0], lat: g.coordinates[1], kts: g.magnitudeUnit === 'kts' ? g.magnitudeValue ?? null : null }))
        .filter((p: any) => Number.isFinite(p.t))
        .sort((a: any, b: any) => a.t - b.t);
      if (points.length) out.push({ id: e.id, title: e.title, open: !e.closed, url: e.sources?.[0]?.url ?? e.link, points });
    }
    return out;
  },
});

// ── USGS regional earthquake history (on demand) ─────────────

export interface HistoricQuake {
  id: string;
  mag: number;
  place: string;
  time: number;
  lat: number;
  lon: number;
  depth: number;
  url: string;
}
export interface QuakeHistory {
  radiusKm: number;
  since: number;
  /** All catalogued M4.5+ events in the radius. */
  count45: number;
  /** M5.5+ events, largest first (capped at `cap`). */
  major: HistoricQuake[];
  cap: number;
  fetchedAt: number;
}

const HIST_SINCE = '1976-01-01';
const HIST_TTL = 7 * 86400_000;
const mem = new Map<string, Promise<any>>();

/** Catalogue context around a point: how seismically active has this spot been since 1976? */
export function quakeHistory(lat: number, lon: number, radiusKm = 300): Promise<QuakeHistory> {
  const key = `nexus:cache:quake-history:${lat.toFixed(1)},${lon.toFixed(1)},${radiusKm}`;
  const hit = mem.get(key);
  if (hit) return hit;
  const p = (async (): Promise<QuakeHistory> => {
    const saved = await idbGet<QuakeHistory>(key).catch(() => undefined);
    if (saved && Date.now() - saved.fetchedAt < HIST_TTL) return saved;
    try {
      const base = 'https://earthquake.usgs.gov/fdsnws/event/1';
      const q = `latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&maxradiuskm=${radiusKm}&starttime=${HIST_SINCE}`;
      const cap = 200;
      const [cnt, maj] = await Promise.all([
        getJSON(`${base}/count?format=geojson&${q}&minmagnitude=4.5`, { timeout: 30000 }),
        getJSON(`${base}/query?format=geojson&${q}&minmagnitude=5.5&orderby=magnitude&limit=${cap}`, { timeout: 40000 }),
      ]);
      const major: HistoricQuake[] = (maj.features ?? []).map((f: any) => ({
        id: f.id, mag: f.properties.mag, place: f.properties.place ?? 'Unknown location', time: f.properties.time,
        lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], depth: f.geometry.coordinates[2] ?? 0, url: f.properties.url,
      }));
      const res: QuakeHistory = { radiusKm, since: Date.parse(HIST_SINCE), count45: cnt.count ?? 0, major, cap, fetchedAt: Date.now() };
      void idbSet(key, res);
      return res;
    } catch (e) {
      if (saved) return saved;
      mem.delete(key);
      throw e;
    }
  })();
  mem.set(key, p);
  return p;
}

// ── Conditions and civil time at a point (Open-Meteo) ────────

export interface PointNow {
  tz: string;
  tzAbbr: string;
  utcOffsetSec: number;
  elevation: number | null;
  tempC: number | null;
  windKmh: number | null;
  windDir: number | null;
  code: number | null;
  isDay: boolean | null;
  fetchedAt: number;
}

/** Time zone, elevation and current weather at any coordinate. One light request, cached for 20 minutes. */
export function pointNow(lat: number, lon: number): Promise<PointNow> {
  const key = `pt:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = mem.get(key) as Promise<PointNow> | undefined;
  if (hit) return hit;
  const p = (async (): Promise<PointNow> => {
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,is_day&timezone=auto`, { timeout: 15000 });
    return {
      tz: j.timezone, tzAbbr: j.timezone_abbreviation, utcOffsetSec: j.utc_offset_seconds ?? 0, elevation: j.elevation ?? null,
      tempC: j.current?.temperature_2m ?? null, windKmh: j.current?.wind_speed_10m ?? null, windDir: j.current?.wind_direction_10m ?? null,
      code: j.current?.weather_code ?? null, isDay: j.current ? !!j.current.is_day : null, fetchedAt: Date.now(),
    };
  })();
  mem.set(key, p);
  p.then(() => setTimeout(() => mem.delete(key), 20 * 60_000), () => mem.delete(key));
  return p;
}
