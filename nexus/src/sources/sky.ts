import { defineSource, getJSON, getText } from '../core/data';

/** NOAA SWPC products for the sky screens: aurora nowcast, solar cycle, 3-day outlook. */
const SW = 'https://services.swpc.noaa.gov';
const utc = (s: string) => Date.parse(/Z$/.test(s) ? s : s + 'Z');

export interface AuroraGrid {
  /** When the driving solar-wind measurement was taken. */
  observed: number;
  /** When the nowcast is valid for (typically 30–90 minutes after `observed`). */
  forecast: number;
  /** 360 × 181 probabilities (0–100 %), index = lon(0..359) × 181 + (lat + 90). */
  grid: number[];
  maxN: number;
  maxS: number;
}

/** Probability of visible aurora directly overhead at a point, percent. */
export function auroraAt(g: AuroraGrid, lat: number, lon: number): number {
  const lo = ((Math.round(lon) % 360) + 360) % 360;
  const la = Math.max(-90, Math.min(90, Math.round(lat)));
  return g.grid[lo * 181 + la + 90] ?? 0;
}

export const aurora = defineSource<AuroraGrid>({
  id: 'swpc-ovation',
  label: 'Aurora nowcast (OVATION)',
  provider: 'NOAA Space Weather Prediction Center',
  home: 'https://www.swpc.noaa.gov/products/aurora-30-minute-forecast',
  group: 'space',
  kind: 'live',
  ttl: 10 * 60_000,
  note: 'OVATION Prime model driven by measured solar wind. A 30–90 minute outlook, not a forecast for the whole night. About 0.9 MB per refresh.',
  async load({ signal }) {
    const j = await getJSON<{ 'Observation Time': string; 'Forecast Time': string; coordinates: [number, number, number][] }>(`${SW}/json/ovation_aurora_latest.json`, { signal, timeout: 45000 });
    if (!Array.isArray(j.coordinates) || j.coordinates.length < 65000) throw new Error('Unexpected OVATION payload');
    const grid = new Array<number>(360 * 181).fill(0);
    let maxN = 0, maxS = 0;
    for (const [lon, lat, v] of j.coordinates) {
      if (lon < 0 || lon > 359 || lat < -90 || lat > 90) continue;
      grid[lon * 181 + lat + 90] = v;
      if (lat > 0) maxN = Math.max(maxN, v);
      else if (lat < 0) maxS = Math.max(maxS, v);
    }
    return { observed: utc(j['Observation Time']), forecast: utc(j['Forecast Time']), grid, maxN, maxS };
  },
});

export interface SolarCycle {
  /** Monthly mean sunspot number (SILSO) and 10.7 cm flux, last ~22 years. */
  observed: { t: number; ssn: number; f107: number | null }[];
  predicted: { t: number; ssn: number; lo: number; hi: number }[];
}
const month = (tag: string) => Date.parse(`${tag}-15T00:00:00Z`);

export const solarCycle = defineSource<SolarCycle>({
  id: 'swpc-solar-cycle',
  label: 'Solar cycle progression',
  provider: 'NOAA Space Weather Prediction Center',
  home: 'https://www.swpc.noaa.gov/products/solar-cycle-progression',
  group: 'space',
  kind: 'delayed',
  ttl: 24 * 3600_000,
  note: 'Monthly values; the prediction is the official NOAA/NASA panel forecast with its uncertainty range.',
  async load({ signal }) {
    const [obs, pred] = await Promise.all([
      getJSON<any[]>(`${SW}/json/solar-cycle/observed-solar-cycle-indices.json`, { signal, timeout: 30000 }),
      getJSON<any[]>(`${SW}/json/solar-cycle/predicted-solar-cycle.json`, { signal, timeout: 30000 }).catch(() => [] as any[]),
    ]);
    const from = Date.now() - 22 * 365.25 * 86400000;
    return {
      observed: obs
        .map((r) => ({ t: month(r['time-tag']), ssn: +r.ssn, f107: r['f10.7'] > 0 ? +r['f10.7'] : null }))
        .filter((r) => Number.isFinite(r.t) && r.t >= from && r.ssn >= 0),
      predicted: pred
        .map((r) => ({ t: month(r['time-tag']), ssn: +r.predicted_ssn, lo: +r.low_ssn, hi: +r.high_ssn }))
        .filter((r) => Number.isFinite(r.t) && Number.isFinite(r.ssn)),
    };
  },
});

export interface Outlook {
  issued: string;
  text: string;
}

export const outlook = defineSource<Outlook>({
  id: 'swpc-3day',
  label: 'Space weather 3-day forecast',
  provider: 'NOAA Space Weather Prediction Center',
  home: 'https://www.swpc.noaa.gov/products/3-day-forecast',
  group: 'space',
  kind: 'live',
  ttl: 3 * 3600_000,
  async load({ signal }) {
    const raw = await getText(`${SW}/text/3-day-forecast.txt`, { signal, timeout: 20000 });
    if (!/3-Day Forecast/i.test(raw)) throw new Error('Unexpected forecast text');
    const issued = /:Issued:\s*(.+)/.exec(raw)?.[1]?.trim() ?? '';
    const text = raw.split('\n').filter((l) => !/^[:#]/.test(l)).join('\n').trim();
    return { issued, text };
  },
});

/** Latest GOES SUVI 195 Å frame. Loaded as an image only when the user asks (≈0.7 MB). */
export const SUVI_URL = `${SW}/images/animations/suvi/primary/195/latest.png`;
