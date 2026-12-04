import { defineSource, getJSON, HttpError } from '../core/data';

/** Open-Meteo forecast + NWS alerts and narrative forecast. All values metric. */

export interface WxHour {
  t: number;
  temp: number;
  rh: number;
  dew: number;
  pop: number | null;
  precip: number;
  code: number;
  pressure: number;
  cloud: number;
  vis: number | null;
  wind: number;
  dir: number;
  gust: number;
  uv: number | null;
  cape: number | null;
}
export interface WxDay {
  t: number;
  code: number;
  tmax: number;
  tmin: number;
  sunrise: number;
  sunset: number;
  uv: number | null;
  precip: number;
  pop: number | null;
  wind: number;
  gust: number;
  dir: number;
}
export interface Weather {
  tz: string;
  tzAbbr: string;
  elevation: number;
  current: {
    t: number;
    temp: number;
    feels: number;
    rh: number;
    isDay: boolean;
    precip: number;
    code: number;
    cloud: number;
    pressure: number;
    surfacePressure: number;
    wind: number;
    dir: number;
    gust: number;
    vis: number | null;
    dew: number | null;
    uv: number | null;
  };
  /** hPa change over the last 3 hours (negative = falling). */
  pressureTrend3h: number | null;
  /** Past 24 h through +7 d, hourly. */
  hourly: WxHour[];
  daily: WxDay[];
}

const WMO: Record<number, string> = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light showers', 81: 'Showers', 82: 'Violent showers', 85: 'Snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm, hail', 99: 'Thunderstorm, heavy hail',
};
export const wxText = (code: number | null | undefined) => (code === null || code === undefined ? '—' : WMO[code] ?? `Code ${code}`);
/** Glyph class for the condition icon. */
export function wxKind(code: number): 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm' {
  if (code <= 1) return 'clear';
  if (code <= 3) return 'cloud';
  if (code <= 48) return 'fog';
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  return 'rain';
}

export const weather = defineSource<Weather>({
  id: 'weather',
  label: 'Weather forecast',
  provider: 'Open-Meteo',
  home: 'https://open-meteo.com/',
  group: 'env',
  kind: 'live',
  ttl: 10 * 60_000,
  geo: true,
  note: 'Model analysis and forecast (blended national models), not a station observation.',
  async load({ loc, signal }) {
    const u = new URL('https://api.open-meteo.com/v1/forecast');
    u.search = new URLSearchParams({
      latitude: loc.lat.toFixed(4),
      longitude: loc.lon.toFixed(4),
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
      hourly: 'temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,precipitation,weather_code,pressure_msl,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index,cape',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant',
      past_days: '1',
      forecast_days: '8',
      timezone: 'auto',
      timeformat: 'unixtime',
    }).toString();
    const j = await getJSON(u.toString(), { signal });
    const h = j.hourly;
    const hourly: WxHour[] = h.time.map((t: number, i: number) => ({
      t: t * 1000,
      temp: h.temperature_2m[i],
      rh: h.relative_humidity_2m[i],
      dew: h.dew_point_2m[i],
      pop: h.precipitation_probability?.[i] ?? null,
      precip: h.precipitation[i],
      code: h.weather_code[i],
      pressure: h.pressure_msl[i],
      cloud: h.cloud_cover[i],
      vis: h.visibility?.[i] ?? null,
      wind: h.wind_speed_10m[i],
      dir: h.wind_direction_10m[i],
      gust: h.wind_gusts_10m[i],
      uv: h.uv_index?.[i] ?? null,
      cape: h.cape?.[i] ?? null,
    }));
    const d = j.daily;
    const daily: WxDay[] = d.time.map((t: number, i: number) => ({
      t: t * 1000,
      code: d.weather_code[i],
      tmax: d.temperature_2m_max[i],
      tmin: d.temperature_2m_min[i],
      sunrise: d.sunrise[i] * 1000,
      sunset: d.sunset[i] * 1000,
      uv: d.uv_index_max?.[i] ?? null,
      precip: d.precipitation_sum[i],
      pop: d.precipitation_probability_max?.[i] ?? null,
      wind: d.wind_speed_10m_max[i],
      gust: d.wind_gusts_10m_max[i],
      dir: d.wind_direction_10m_dominant[i],
    }));
    const c = j.current;
    const now = c.time * 1000;
    let idx = 0;
    for (let i = 0; i < hourly.length; i++) if (hourly[i].t <= now) idx = i;
    const cur = hourly[idx];
    const prev = hourly[idx - 3];
    return {
      tz: j.timezone,
      tzAbbr: j.timezone_abbreviation,
      elevation: j.elevation,
      current: {
        t: now,
        temp: c.temperature_2m,
        feels: c.apparent_temperature,
        rh: c.relative_humidity_2m,
        isDay: !!c.is_day,
        precip: c.precipitation,
        code: c.weather_code,
        cloud: c.cloud_cover,
        pressure: c.pressure_msl,
        surfacePressure: c.surface_pressure,
        wind: c.wind_speed_10m,
        dir: c.wind_direction_10m,
        gust: c.wind_gusts_10m,
        vis: cur?.vis ?? null,
        dew: cur?.dew ?? null,
        uv: cur?.uv ?? null,
      },
      pressureTrend3h: prev && Number.isFinite(prev.pressure) ? +(c.pressure_msl - prev.pressure).toFixed(1) : null,
      hourly,
      daily: daily.filter((x) => x.t >= now - 36 * 3600_000),
    };
  },
});

export function pressureTendency(d: number | null): { label: string; cls: string } {
  if (d === null) return { label: 'no trend', cls: 'dim' };
  if (d <= -3) return { label: 'falling rapidly', cls: 'crit' };
  if (d <= -1) return { label: 'falling', cls: 'warn' };
  if (d >= 3) return { label: 'rising rapidly', cls: 'ok' };
  if (d >= 1) return { label: 'rising', cls: 'ok' };
  return { label: 'steady', cls: 'dim' };
}

// ── National Weather Service ─────────────────────────────────

export interface WxAlert {
  id: string;
  event: string;
  severity: 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown';
  urgency: string;
  certainty: string;
  headline: string;
  description: string;
  instruction: string;
  area: string;
  sender: string;
  sent: number;
  onset: number | null;
  ends: number | null;
  url: string;
  lat?: number;
  lon?: number;
}
export interface LocalAlerts {
  /** False when the point is outside NWS coverage (non-US). */
  covered: boolean;
  alerts: WxAlert[];
}

const SEV_RANK: Record<string, number> = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1, Unknown: 0 };
export const sevRank = (s: string) => SEV_RANK[s] ?? 0;
export const sevClass = (s: string) => (s === 'Extreme' || s === 'Severe' ? 'crit' : s === 'Moderate' ? 'warn' : 'blue');

function centroid(geom: any): [number, number] | undefined {
  if (!geom) return undefined;
  const ring: number[][] | undefined = geom.type === 'Polygon' ? geom.coordinates[0] : geom.type === 'MultiPolygon' ? geom.coordinates[0][0] : undefined;
  if (!ring?.length) return undefined;
  let x = 0, y = 0;
  for (const p of ring) { x += p[0]; y += p[1]; }
  return [y / ring.length, x / ring.length];
}

function mapAlert(f: any): WxAlert {
  const p = f.properties;
  const c = centroid(f.geometry);
  return {
    id: p.id,
    event: p.event,
    severity: p.severity ?? 'Unknown',
    urgency: p.urgency ?? '',
    certainty: p.certainty ?? '',
    headline: p.headline ?? p.event,
    description: p.description ?? '',
    instruction: p.instruction ?? '',
    area: p.areaDesc ?? '',
    sender: p.senderName ?? 'NWS',
    sent: Date.parse(p.sent),
    onset: p.onset ? Date.parse(p.onset) : null,
    ends: p.ends ? Date.parse(p.ends) : p.expires ? Date.parse(p.expires) : null,
    url: `https://alerts.weather.gov/search?id=${encodeURIComponent(p.id)}`,
    lat: c?.[0],
    lon: c?.[1],
  };
}

const NWS_HEADERS = { Accept: 'application/geo+json' };

export const localAlerts = defineSource<LocalAlerts>({
  id: 'nws-alerts-local',
  label: 'Weather alerts (local)',
  provider: 'NOAA / National Weather Service',
  home: 'https://www.weather.gov/alerts',
  group: 'env',
  kind: 'live',
  ttl: 3 * 60_000,
  geo: true,
  note: 'United States and territories only.',
  async load({ loc, signal }) {
    try {
      const j = await getJSON(`https://api.weather.gov/alerts/active?point=${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}`, { signal, headers: NWS_HEADERS });
      const alerts: WxAlert[] = (j.features ?? []).map(mapAlert);
      alerts.sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || b.sent - a.sent);
      return { covered: true, alerts };
    } catch (e) {
      if (e instanceof HttpError && (e.status === 400 || e.status === 404)) return { covered: false, alerts: [] };
      throw e;
    }
  },
});

export const nationalAlerts = defineSource<WxAlert[]>({
  id: 'nws-alerts-us',
  label: 'Severe weather alerts (US)',
  provider: 'NOAA / National Weather Service',
  home: 'https://www.weather.gov/alerts',
  group: 'intel',
  kind: 'live',
  ttl: 5 * 60_000,
  note: 'Severe and Extreme alerts only. Alerts issued for forecast zones without a polygon are listed but not plotted.',
  async load({ signal }) {
    const j = await getJSON('https://api.weather.gov/alerts/active?status=actual&message_type=alert&severity=Extreme,Severe', { signal, headers: NWS_HEADERS, timeout: 30000 });
    return (j.features ?? []).map(mapAlert).sort((a: WxAlert, b: WxAlert) => b.sent - a.sent).slice(0, 250);
  },
});

export interface NwsPeriod {
  name: string;
  start: number;
  isDay: boolean;
  temp: number;
  unit: string;
  wind: string;
  short: string;
  detail: string;
  pop: number | null;
}
export interface NwsPoint {
  covered: boolean;
  office?: string;
  place?: string;
  zone?: string;
  periods: NwsPeriod[];
  /** Area Forecast Discussion from the local office, when published. */
  discussion?: { issued: number; text: string };
}

export const nwsPoint = defineSource<NwsPoint>({
  id: 'nws-point',
  label: 'NWS forecast & discussion',
  provider: 'NOAA / National Weather Service',
  home: 'https://www.weather.gov/',
  group: 'env',
  kind: 'live',
  ttl: 30 * 60_000,
  geo: true,
  note: 'United States and territories only.',
  async load({ loc, signal }) {
    let pt: any;
    try {
      pt = await getJSON(`https://api.weather.gov/points/${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}`, { signal, headers: NWS_HEADERS });
    } catch (e) {
      if (e instanceof HttpError && (e.status === 400 || e.status === 404)) return { covered: false, periods: [] };
      throw e;
    }
    const p = pt.properties;
    const rl = p.relativeLocation?.properties;
    const out: NwsPoint = { covered: true, office: p.cwa, place: rl ? `${rl.city}, ${rl.state}` : undefined, zone: p.forecastZone?.split('/').pop(), periods: [] };
    const [fc, afd] = await Promise.allSettled([
      getJSON(p.forecast, { signal, headers: NWS_HEADERS }),
      getJSON(`https://api.weather.gov/products/types/AFD/locations/${p.cwa}`, { signal, headers: NWS_HEADERS }).then((l) => {
        const first = l['@graph']?.[0];
        return first ? getJSON(first['@id'], { signal, headers: NWS_HEADERS }) : null;
      }),
    ]);
    if (fc.status === 'fulfilled') {
      out.periods = (fc.value.properties?.periods ?? []).map((x: any) => ({
        name: x.name,
        start: Date.parse(x.startTime),
        isDay: x.isDaytime,
        temp: x.temperature,
        unit: x.temperatureUnit,
        wind: `${x.windDirection ?? ''} ${x.windSpeed ?? ''}`.trim(),
        short: x.shortForecast,
        detail: x.detailedForecast,
        pop: x.probabilityOfPrecipitation?.value ?? null,
      }));
    }
    if (afd.status === 'fulfilled' && afd.value?.productText) out.discussion = { issued: Date.parse(afd.value.issuanceTime), text: afd.value.productText };
    if (fc.status === 'rejected' && !out.discussion) throw fc.reason;
    return out;
  },
});

// ── Radar frames ─────────────────────────────────────────────

export interface RadarFrames {
  host: string;
  frames: { t: number; path: string; kind: 'past' | 'nowcast' }[];
}
export const radarFrames = defineSource<RadarFrames>({
  id: 'radar',
  label: 'Precipitation radar mosaic',
  provider: 'RainViewer',
  home: 'https://www.rainviewer.com/',
  group: 'env',
  kind: 'live',
  ttl: 5 * 60_000,
  note: 'Composite of public national radar networks. Tiles are not available offline.',
  async load({ signal }) {
    const j = await getJSON('https://api.rainviewer.com/public/weather-maps.json', { signal });
    const map = (a: any[], kind: 'past' | 'nowcast') => (a ?? []).map((f) => ({ t: f.time * 1000, path: f.path, kind }));
    return { host: j.host, frames: [...map(j.radar?.past, 'past'), ...map(j.radar?.nowcast, 'nowcast')] };
  },
});

// ── Geocoding (settings: add a location by name) ─────────────

export interface Place {
  name: string;
  admin: string;
  country: string;
  lat: number;
  lon: number;
}
export async function geocode(name: string): Promise<Place[]> {
  const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=6&language=en&format=json`);
  return (j.results ?? []).map((r: any) => ({ name: r.name, admin: r.admin1 ?? '', country: r.country_code ?? '', lat: r.latitude, lon: r.longitude }));
}
