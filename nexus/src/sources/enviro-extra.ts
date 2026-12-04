import { defineSource, getJSON } from '../core/data';

/**
 * Extra Open-Meteo products for the Environmental module: a regional wind grid,
 * a 10-day hourly atmosphere record with a vertical profile, and a 92-day daily
 * record. All values metric. Model analysis / forecast, not station observations.
 */

const OM = 'https://api.open-meteo.com/v1/forecast';
const url = (p: Record<string, string>) => `${OM}?${new URLSearchParams(p).toString()}`;

// ── Regional wind grid ───────────────────────────────────────

export const WIND_LEVELS = [
  { id: '10m', label: 'Surface', sub: '10 m', alt: '10 m above ground' },
  { id: '850hPa', label: '850 hPa', sub: '≈1.5 km', alt: '≈1.5 km / 5,000 ft — low-level flow' },
  { id: '500hPa', label: '500 hPa', sub: '≈5.5 km', alt: '≈5.5 km / 18,000 ft — steering flow' },
  { id: '250hPa', label: '250 hPa', sub: '≈10.5 km', alt: '≈10.5 km / 34,000 ft — jet stream level' },
] as const;
export type WindLevel = (typeof WIND_LEVELS)[number]['id'];

export interface WindField {
  /** Valid time of the vectors. */
  t: number;
  n: number;
  lats: number[];
  lons: number[];
  /** Per level: speed km/h and direction (degrees the wind blows FROM), row-major, south→north, west→east. */
  levels: Record<WindLevel, { speed: (number | null)[]; dir: (number | null)[] }>;
  spanDeg: number;
}

const GRID_N = 7;
const SPAN = 6; // degrees of latitude covered

export const windField = defineSource<WindField>({
  id: 'wind-field',
  label: 'Regional wind field',
  provider: 'Open-Meteo',
  home: 'https://open-meteo.com/',
  group: 'env',
  kind: 'live',
  ttl: 45 * 60_000,
  geo: true,
  note: `Model winds on a ${GRID_N}×${GRID_N} grid around the active location, interpolated between grid points for display. One batched request, cached 45 min.`,
  async load({ loc, signal }) {
    // Snap the grid origin to whole degrees so small position changes reuse the same request.
    const lat0 = Math.max(-80, Math.min(80, Math.round(loc.lat)));
    const lon0 = Math.round(loc.lon);
    const lonSpan = Math.min(24, SPAN / Math.max(0.25, Math.cos((lat0 * Math.PI) / 180)));
    const lats = Array.from({ length: GRID_N }, (_, i) => lat0 - SPAN / 2 + (SPAN * i) / (GRID_N - 1));
    const lons = Array.from({ length: GRID_N }, (_, i) => lon0 - lonSpan / 2 + (lonSpan * i) / (GRID_N - 1));
    const la: string[] = [], lo: string[] = [];
    for (const a of lats) for (const o of lons) (la.push(a.toFixed(2)), lo.push((((o + 540) % 360) - 180).toFixed(2)));
    const vars = WIND_LEVELS.flatMap((l) => [`wind_speed_${l.id}`, `wind_direction_${l.id}`]);
    const j = await getJSON(url({ latitude: la.join(','), longitude: lo.join(','), hourly: vars.join(','), forecast_hours: '1', timeformat: 'unixtime' }), { signal, timeout: 30000 });
    const rows: any[] = Array.isArray(j) ? j : [j];
    if (rows.length !== GRID_N * GRID_N) throw new Error('Unexpected wind grid response');
    const levels = Object.fromEntries(WIND_LEVELS.map((l) => [l.id, { speed: rows.map((r) => r.hourly?.[`wind_speed_${l.id}`]?.[0] ?? null), dir: rows.map((r) => r.hourly?.[`wind_direction_${l.id}`]?.[0] ?? null) }])) as WindField['levels'];
    return { t: (rows[0].hourly?.time?.[0] ?? Date.now() / 1000) * 1000, n: GRID_N, lats, lons, levels, spanDeg: SPAN };
  },
});

// ── 10-day hourly atmosphere + vertical profile ──────────────

export const PROFILE_LEVELS = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200] as const;

export interface AtmosHour {
  t: number;
  temp: number | null;
  dew: number | null;
  precip: number | null;
  pop: number | null;
  pressure: number | null;
  wind: number | null;
  gust: number | null;
  dir: number | null;
  cloud: number | null;
  cloudLow: number | null;
  cloudMid: number | null;
  cloudHigh: number | null;
  cape: number | null;
  li: number | null;
  cin: number | null;
  freezing: number | null;
  uv: number | null;
  soilT: number | null;
  soilM: number | null;
  vis: number | null;
  code: number | null;
}
export interface ProfileLevel {
  hpa: number;
  /** Geopotential height, m. */
  z: number | null;
  temp: number | null;
  rh: number | null;
  dew: number | null;
  wind: number | null;
  dir: number | null;
}
export interface Atmos {
  tz: string;
  tzAbbr: string;
  elevation: number;
  /** Past 3 days through +7 days. */
  hours: AtmosHour[];
  /** Vertical profile for the hour nearest the request time. */
  profile: ProfileLevel[];
  profileT: number;
}

/** Magnus dew point from temperature (°C) and relative humidity (%). */
export function dewPoint(tC: number, rh: number): number {
  const g = Math.log(Math.max(1, rh) / 100) + (17.625 * tC) / (243.04 + tC);
  return (243.04 * g) / (17.625 - g);
}

const H_VARS = 'temperature_2m,dew_point_2m,precipitation,precipitation_probability,pressure_msl,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,cape,lifted_index,convective_inhibition,freezing_level_height,uv_index,soil_temperature_0cm,soil_moisture_0_to_1cm,visibility,weather_code';

export const atmos = defineSource<Atmos>({
  id: 'atmos',
  label: 'Atmosphere record and profile',
  provider: 'Open-Meteo',
  home: 'https://open-meteo.com/',
  group: 'env',
  kind: 'live',
  ttl: 30 * 60_000,
  geo: true,
  note: 'Hourly model analysis for the past 3 days and forecast for 7 days, plus pressure-level values for the current hour. Not station observations or a radiosonde.',
  async load({ loc, signal }) {
    const base = { latitude: loc.lat.toFixed(4), longitude: loc.lon.toFixed(4), timezone: 'auto', timeformat: 'unixtime' };
    const pv = PROFILE_LEVELS.flatMap((p) => [`temperature_${p}hPa`, `relative_humidity_${p}hPa`, `wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`]);
    const [j, pj] = await Promise.all([
      getJSON(url({ ...base, hourly: H_VARS, past_days: '3', forecast_days: '8' }), { signal, timeout: 30000 }),
      // The profile is a separate small request so a failure there cannot take the timeline down.
      getJSON(url({ ...base, hourly: pv.join(','), forecast_hours: '1' }), { signal, timeout: 30000 }).catch(() => null),
    ]);
    const h = j.hourly;
    const g = (k: string, i: number): number | null => (h[k]?.[i] === undefined ? null : h[k][i]);
    const hours: AtmosHour[] = h.time.map((t: number, i: number) => ({
      t: t * 1000,
      temp: g('temperature_2m', i), dew: g('dew_point_2m', i), precip: g('precipitation', i), pop: g('precipitation_probability', i),
      pressure: g('pressure_msl', i), wind: g('wind_speed_10m', i), gust: g('wind_gusts_10m', i), dir: g('wind_direction_10m', i),
      cloud: g('cloud_cover', i), cloudLow: g('cloud_cover_low', i), cloudMid: g('cloud_cover_mid', i), cloudHigh: g('cloud_cover_high', i),
      cape: g('cape', i), li: g('lifted_index', i), cin: g('convective_inhibition', i), freezing: g('freezing_level_height', i),
      uv: g('uv_index', i), soilT: g('soil_temperature_0cm', i), soilM: g('soil_moisture_0_to_1cm', i), vis: g('visibility', i), code: g('weather_code', i),
    }));
    const ph = pj?.hourly;
    const profile: ProfileLevel[] = ph
      ? PROFILE_LEVELS.map((p) => {
          const temp = ph[`temperature_${p}hPa`]?.[0] ?? null;
          const rh = ph[`relative_humidity_${p}hPa`]?.[0] ?? null;
          return { hpa: p, z: ph[`geopotential_height_${p}hPa`]?.[0] ?? null, temp, rh, dew: temp !== null && rh !== null ? dewPoint(temp, rh) : null, wind: ph[`wind_speed_${p}hPa`]?.[0] ?? null, dir: ph[`wind_direction_${p}hPa`]?.[0] ?? null };
        }).filter((l) => l.temp !== null && l.z !== null && l.z > (j.elevation ?? 0) - 50)
      : [];
    return { tz: j.timezone, tzAbbr: j.timezone_abbreviation, elevation: j.elevation, hours, profile, profileT: (ph?.time?.[0] ?? 0) * 1000 };
  },
});

// ── 92-day daily record ──────────────────────────────────────

export interface ClimateDay {
  t: number;
  /** Local calendar date YYYY-MM-DD. */
  date: string;
  tmax: number | null;
  tmin: number | null;
  precip: number | null;
  gust: number | null;
  wind: number | null;
  /** Hours of sunshine. */
  sun: number | null;
  code: number | null;
}
export interface Climate {
  tz: string;
  days: ClimateDay[];
  /** Number of past days requested (the reachable window). */
  window: number;
}

export const CLIMATE_WINDOW = 92;

export const climate = defineSource<Climate>({
  id: 'climate-92d',
  label: 'Daily record — last 92 days',
  provider: 'Open-Meteo',
  home: 'https://open-meteo.com/',
  group: 'env',
  kind: 'delayed',
  ttl: 6 * 3600_000,
  geo: true,
  note: `Daily model analysis for the last ${CLIMATE_WINDOW} days — the longest history the forecast service provides. It is not a long-term climate record.`,
  async load({ loc, signal }) {
    const j = await getJSON(
      url({
        latitude: loc.lat.toFixed(4), longitude: loc.lon.toFixed(4), timezone: 'auto',
        daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,wind_gusts_10m_max,wind_speed_10m_max,sunshine_duration,weather_code',
        past_days: String(CLIMATE_WINDOW), forecast_days: '1',
      }),
      { signal, timeout: 30000 },
    );
    const d = j.daily;
    const days: ClimateDay[] = d.time.map((date: string, i: number) => ({
      t: Date.parse(`${date}T12:00:00Z`), date,
      tmax: d.temperature_2m_max?.[i] ?? null, tmin: d.temperature_2m_min?.[i] ?? null, precip: d.precipitation_sum?.[i] ?? null,
      gust: d.wind_gusts_10m_max?.[i] ?? null, wind: d.wind_speed_10m_max?.[i] ?? null,
      sun: d.sunshine_duration?.[i] !== null && d.sunshine_duration?.[i] !== undefined ? d.sunshine_duration[i] / 3600 : null, code: d.weather_code?.[i] ?? null,
    }));
    // The final entry is today, which is still incomplete; keep it but mark by position.
    return { tz: j.timezone, days, window: CLIMATE_WINDOW };
  },
});

// ── Pressure tendency in plain words ─────────────────────────

export interface TendencyRead {
  /** hPa change over 3 h. */
  d3: number | null;
  d12: number | null;
  d24: number | null;
  label: string;
  cls: string;
  /** Plain-language interpretation. A rule of thumb, not a forecast. */
  read: string;
}

/** WMO-style tendency classes with the usual mariner's reading. */
export function readTendency(hours: { t: number; pressure: number | null }[], now: number): TendencyRead {
  const at = (ms: number) => {
    let best: { t: number; pressure: number | null } | undefined;
    for (const h of hours) if (h.pressure !== null && (!best || Math.abs(h.t - ms) < Math.abs(best.t - ms))) best = h;
    return best && Math.abs(best.t - ms) <= 90 * 60_000 ? best.pressure : null;
  };
  const p0 = at(now);
  const diff = (h: number) => {
    const p = at(now - h * 3600_000);
    return p0 !== null && p !== null ? p0 - p : null;
  };
  const d3 = diff(3), d12 = diff(12), d24 = diff(24);
  let label = 'Unknown', cls = 'dim', read = 'Not enough pressure history to judge a trend.';
  if (d3 !== null && p0 !== null) {
    const a = Math.abs(d3);
    const dir = d3 > 0 ? 'rising' : 'falling';
    if (a < 0.5) {
      label = 'Steady'; cls = 'ok';
      read = p0 >= 1020 ? 'High and steady — settled conditions usually persist.' : p0 <= 1005 ? 'Low and steady — unsettled weather tends to linger.' : 'Little change — expect more of the same for the next several hours.';
    } else if (a < 1.6) {
      label = `${d3 > 0 ? 'Rising' : 'Falling'} slowly`; cls = d3 > 0 ? 'ok' : 'blue';
      read = d3 > 0 ? 'Slow rise — gradual improvement or continued fair weather.' : 'Slow fall — cloud and wind often increase over the next half day.';
    } else if (a < 3.6) {
      label = d3 > 0 ? 'Rising' : 'Falling'; cls = d3 > 0 ? 'ok' : 'warn';
      read = d3 > 0 ? 'Steady rise — clearing behind a front is typical; wind may stay brisk at first.' : 'Steady fall — a front or low is approaching; rain and stronger wind are likely within hours.';
    } else if (a < 6) {
      label = `${d3 > 0 ? 'Rising' : 'Falling'} quickly`; cls = d3 > 0 ? 'warn' : 'crit';
      read = d3 > 0 ? 'Rapid rise — strong, gusty wind is common as high pressure builds in.' : 'Rapid fall — a vigorous system is close; expect strong wind and heavy precipitation.';
    } else {
      label = `${d3 > 0 ? 'Rising' : 'Falling'} very rapidly`; cls = 'crit';
      read = d3 > 0 ? 'Very rapid rise — gale-force gusts are possible behind a deep low.' : 'Very rapid fall — characteristic of an intense storm; severe wind is possible.';
    }
    if (d24 !== null && Math.abs(d24) >= 24) read += ` The ${Math.abs(d24).toFixed(0)} hPa change in 24 h meets the "bomb" rate for a deepening low at mid-latitudes.`;
    void dir;
  }
  return { d3, d12, d24, label, cls, read };
}
