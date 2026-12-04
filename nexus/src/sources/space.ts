import { defineSource, getJSON } from '../core/data';

/** NOAA SWPC space weather, CelesTrak orbital elements, Launch Library 2. */

export interface SwpcAlert {
  id: string;
  time: number;
  code: string;
  title: string;
  body: string;
}
export interface Flare {
  begin: number;
  max: number;
  end: number | null;
  cls: string;
}
export interface SpaceWx {
  scales: { R: number | null; S: number | null; G: number | null; updated: number | null; forecast: { date: string; R: string | null; S: string | null; G: number | null }[] };
  /** 3-hourly planetary K index, last ~7 days. */
  kp: { t: number; kp: number }[];
  kpNow: number | null;
  kpForecast: { t: number; kp: number }[];
  wind: { speed: number | null; t: number | null };
  mag: { bt: number | null; bz: number | null };
  f107: number | null;
  /** GOES long-channel (0.1–0.8 nm) X-ray flux, W/m². */
  xray: { t: number; flux: number }[];
  xrayNow: number | null;
  flares: Flare[];
  alerts: SwpcAlert[];
  /** Product names that failed to load this cycle. */
  missing: string[];
}

export function xrayClass(flux: number | null | undefined): string {
  if (!flux || flux <= 0) return '—';
  const bands: [number, string][] = [[1e-4, 'X'], [1e-5, 'M'], [1e-6, 'C'], [1e-7, 'B'], [1e-8, 'A']];
  for (const [base, letter] of bands) if (flux >= base) return `${letter}${(flux / base).toFixed(1)}`;
  return `A${(flux / 1e-8).toFixed(1)}`;
}
/** NOAA G-scale implied by a Kp value. */
export const kpToG = (kp: number) => (kp >= 9 ? 5 : kp >= 8 ? 4 : kp >= 7 ? 3 : kp >= 6 ? 2 : kp >= 5 ? 1 : 0);
export const kpClass = (kp: number | null) => (kp === null ? 'dim' : kp >= 7 ? 'crit' : kp >= 5 ? 'warn' : kp >= 4 ? 'blue' : 'ok');
const utc = (s: string) => Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
const n = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);

/** SWPC "products" tables arrive either as arrays of objects or header-row arrays. */
function rows(j: any): Record<string, any>[] {
  if (!Array.isArray(j) || !j.length) return [];
  if (!Array.isArray(j[0])) return j;
  const head: string[] = j[0];
  return j.slice(1).map((r: any[]) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const SW = 'https://services.swpc.noaa.gov';

export const spaceWx = defineSource<SpaceWx>({
  id: 'swpc',
  label: 'Space weather',
  provider: 'NOAA Space Weather Prediction Center',
  home: 'https://www.swpc.noaa.gov/',
  group: 'space',
  kind: 'live',
  ttl: 5 * 60_000,
  async load({ signal }) {
    const names = ['scales', 'kp', 'kpForecast', 'wind', 'mag', 'f107', 'xray', 'flares', 'alerts'] as const;
    const res = await Promise.allSettled([
      getJSON(`${SW}/products/noaa-scales.json`, { signal }),
      getJSON(`${SW}/products/noaa-planetary-k-index.json`, { signal }),
      getJSON(`${SW}/products/noaa-planetary-k-index-forecast.json`, { signal }),
      getJSON(`${SW}/products/summary/solar-wind-speed.json`, { signal }),
      getJSON(`${SW}/products/summary/solar-wind-mag-field.json`, { signal }),
      getJSON(`${SW}/products/summary/10cm-flux.json`, { signal }),
      getJSON(`${SW}/json/goes/primary/xrays-6-hour.json`, { signal }),
      getJSON(`${SW}/json/goes/primary/xray-flares-7-day.json`, { signal }),
      getJSON(`${SW}/products/alerts.json`, { signal }),
    ]);
    const v = (i: number) => (res[i].status === 'fulfilled' ? (res[i] as PromiseFulfilledResult<any>).value : undefined);
    const missing = names.filter((_, i) => res[i].status === 'rejected');
    if (missing.length === names.length) throw (res[0] as PromiseRejectedResult).reason;
    const one = (j: any) => (Array.isArray(j) ? j[0] : j) ?? {};

    const sc = v(0);
    const now = sc?.['0'];
    const scales: SpaceWx['scales'] = {
      R: n(now?.R?.Scale), S: n(now?.S?.Scale), G: n(now?.G?.Scale),
      updated: now ? utc(`${now.DateStamp}T${now.TimeStamp}`) : null,
      forecast: ['1', '2', '3'].map((k) => sc?.[k]).filter(Boolean).map((d: any) => ({
        date: d.DateStamp,
        R: d.R?.MinorProb !== null && d.R?.MinorProb !== undefined ? `${d.R.MinorProb}% / ${d.R.MajorProb}%` : null,
        S: d.S?.Prob !== null && d.S?.Prob !== undefined ? `${d.S.Prob}%` : null,
        G: n(d.G?.Scale),
      })),
    };
    const kp = rows(v(1)).map((r) => ({ t: utc(r.time_tag), kp: +(r.Kp ?? r.kp ?? r.kp_index) })).filter((r) => Number.isFinite(r.kp) && Number.isFinite(r.t));
    const kpForecast = rows(v(2)).filter((r) => r.observed !== 'observed').map((r) => ({ t: utc(r.time_tag), kp: +r.kp })).filter((r) => Number.isFinite(r.kp));
    const wind = one(v(3));
    const mag = one(v(4));
    const xr = (v(6) ?? []).filter((r: any) => r.energy === '0.1-0.8nm' && r.flux > 0).map((r: any) => ({ t: utc(r.time_tag), flux: +r.flux }));
    const flares: Flare[] = (v(7) ?? []).filter((f: any) => f.max_class).map((f: any) => ({ begin: utc(f.begin_time), max: utc(f.max_time), end: f.end_time ? utc(f.end_time) : null, cls: f.max_class })).reverse();
    const alerts: SwpcAlert[] = (v(8) ?? []).slice(0, 30).map((a: any) => {
      const msg: string = String(a.message ?? '').replace(/\r/g, '');
      const code = /Message Code:\s*(\S+)/.exec(msg)?.[1] ?? a.product_id;
      const title = msg.split('\n').find((l) => /^(ALERT|WARNING|WATCH|SUMMARY|CONTINUED ALERT|EXTENDED WARNING|CANCEL)/.test(l.trim()))?.trim() ?? code;
      return { id: `${a.product_id}-${a.issue_datetime}`, time: utc(a.issue_datetime), code, title, body: msg };
    });
    return {
      scales,
      kp: kp.slice(-56),
      kpNow: kp.length ? kp[kp.length - 1].kp : null,
      kpForecast,
      wind: { speed: n(wind.proton_speed ?? wind.WindSpeed), t: wind.time_tag ? utc(wind.time_tag) : null },
      mag: { bt: n(mag.bt ?? mag.Bt), bz: n(mag.bz_gsm ?? mag.Bz) },
      f107: n(one(v(5)).flux ?? one(v(5)).Flux),
      xray: xr,
      xrayNow: xr.length ? xr[xr.length - 1].flux : null,
      flares,
      alerts,
      missing: [...missing],
    };
  },
});

// ── Orbital elements ─────────────────────────────────────────

/** CCSDS OMM record as published by CelesTrak (JSON). */
export interface Omm {
  OBJECT_NAME: string;
  OBJECT_ID: string;
  EPOCH: string;
  MEAN_MOTION: number;
  ECCENTRICITY: number;
  INCLINATION: number;
  RA_OF_ASC_NODE: number;
  ARG_OF_PERICENTER: number;
  MEAN_ANOMALY: number;
  EPHEMERIS_TYPE: number;
  CLASSIFICATION_TYPE: string;
  NORAD_CAT_ID: number;
  ELEMENT_SET_NO: number;
  REV_AT_EPOCH: number;
  BSTAR: number;
  MEAN_MOTION_DOT: number;
  MEAN_MOTION_DDOT: number;
}

const celestrak = (group: string, label: string, ttl: number, note?: string) =>
  defineSource<Omm[]>({
    id: `celestrak-${group}`,
    label,
    provider: 'CelesTrak (18 SDS / Space-Track GP data)',
    home: 'https://celestrak.org/NORAD/elements/',
    group: 'space',
    kind: 'delayed',
    ttl,
    note: note ?? 'Element sets are refreshed a few times per day; positions are propagated on-device with SGP4. If CelesTrak is unreachable, the copy published with the app is used.',
    load: async ({ signal }) => {
      try {
        return await getJSON<Omm[]>(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`, { signal, timeout: 45000 });
      } catch (e) {
        // CelesTrak rate-limits by address. Fall back to the element sets published with
        // the app by the snapshot job; each set carries its own epoch, shown in the UI.
        if (group === 'starlink') throw e;
        try {
          const rows = await getJSON<Omm[]>(`./data/orbits-${group}.json`, { signal, timeout: 15000 });
          if (Array.isArray(rows) && rows.length) return rows;
        } catch {
          /* no bundled copy */
        }
        throw e;
      }
    },
  });

/** ~150 brightest objects: ISS, Tiangong, Hubble and other naked-eye satellites. */
export const satVisual = celestrak('visual', 'Orbital elements — bright satellites', 4 * 3600_000);
export const satStations = celestrak('stations', 'Orbital elements — space stations', 4 * 3600_000);
export const satStarlink = celestrak('starlink', 'Orbital elements — Starlink constellation', 12 * 3600_000, 'Large download (several MB). Loaded only on request.');
export const ISS_ID = 25544;

// ── Launch schedule ──────────────────────────────────────────

export interface Launch {
  id: string;
  name: string;
  status: string;
  statusAbbrev: string;
  net: number;
  windowStart: number | null;
  windowEnd: number | null;
  precision: string;
  provider: string;
  rocket: string;
  mission: string;
  missionType: string;
  orbit: string;
  description: string;
  pad: string;
  location: string;
  lat: number | null;
  lon: number | null;
  image: string | null;
  url: string;
  webcast: boolean;
  probability: number | null;
}

export const launches = defineSource<Launch[]>({
  id: 'launches',
  label: 'Launch schedule',
  provider: 'The Space Devs — Launch Library 2',
  home: 'https://thespacedevs.com/llapi',
  group: 'space',
  kind: 'live',
  ttl: 30 * 60_000,
  note: 'Free tier is limited to 15 requests per hour; NEXUS refreshes at most twice an hour.',
  async load({ signal }) {
    const j = await getJSON('https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=30&mode=normal&hide_recent_previous=true', { signal, timeout: 30000 });
    return (j.results ?? []).map((r: any): Launch => ({
      id: r.id,
      name: r.name,
      status: r.status?.name ?? '',
      statusAbbrev: r.status?.abbrev ?? '',
      net: Date.parse(r.net),
      windowStart: r.window_start ? Date.parse(r.window_start) : null,
      windowEnd: r.window_end ? Date.parse(r.window_end) : null,
      precision: r.net_precision?.name ?? '',
      provider: r.launch_service_provider?.name ?? '',
      rocket: r.rocket?.configuration?.full_name ?? r.rocket?.configuration?.name ?? '',
      mission: r.mission?.name ?? '',
      missionType: r.mission?.type ?? '',
      orbit: r.mission?.orbit?.abbrev ?? '',
      description: r.mission?.description ?? '',
      pad: r.pad?.name ?? '',
      location: r.pad?.location?.name ?? '',
      lat: n(r.pad?.latitude),
      lon: n(r.pad?.longitude),
      image: typeof r.image === 'string' ? r.image : null,
      url: `https://spacelaunchnow.me/launch/${r.slug}`,
      webcast: !!r.webcast_live,
      probability: n(r.probability),
    }));
  },
});

// ── Aircraft (ADS-B) ─────────────────────────────────────────

export interface Aircraft {
  icao: string;
  callsign: string;
  country: string;
  lat: number;
  lon: number;
  /** metres */
  alt: number | null;
  /** m/s */
  velocity: number | null;
  track: number | null;
  vrate: number | null;
  onGround: boolean;
  squawk: string | null;
}
export interface AircraftPicture {
  time: number;
  radiusKm: number;
  aircraft: Aircraft[];
}

export const aircraft = defineSource<AircraftPicture>({
  id: 'opensky',
  label: 'Aircraft in range (ADS-B)',
  provider: 'The OpenSky Network',
  home: 'https://opensky-network.org/',
  group: 'space',
  kind: 'live',
  ttl: 2 * 60_000,
  geo: true,
  note: 'Anonymous access is rate-limited (about 400 credits per day) and coverage depends on volunteer receivers. Military and blocked aircraft are not shown.',
  async load({ loc, signal }) {
    const dLat = 1.5;
    const dLon = 1.5 / Math.max(0.2, Math.cos((loc.lat * Math.PI) / 180));
    const u = `https://opensky-network.org/api/states/all?lamin=${(loc.lat - dLat).toFixed(3)}&lomin=${(loc.lon - dLon).toFixed(3)}&lamax=${(loc.lat + dLat).toFixed(3)}&lomax=${(loc.lon + dLon).toFixed(3)}`;
    const j = await getJSON(u, { signal, timeout: 25000 });
    const list: Aircraft[] = (j.states ?? [])
      .filter((s: any[]) => s[5] !== null && s[6] !== null)
      .map((s: any[]) => ({
        icao: s[0],
        callsign: String(s[1] ?? '').trim(),
        country: s[2],
        lon: s[5],
        lat: s[6],
        alt: s[13] ?? s[7],
        onGround: !!s[8],
        velocity: s[9],
        track: s[10],
        vrate: s[11],
        squawk: s[14],
      }));
    return { time: (j.time ?? Date.now() / 1000) * 1000, radiusKm: 165, aircraft: list };
  },
});
