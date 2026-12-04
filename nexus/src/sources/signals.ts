import { defineSource, getJSON, getText } from '../core/data';

/**
 * Solar indices and outlooks that matter for radio, from NOAA SWPC open products.
 * Everything here is published data; the band-condition estimates built on top of it
 * live in the Comms module and are labelled as estimates there.
 */

const SW = 'https://services.swpc.noaa.gov';

export interface SolarDay {
  /** YYYY-MM-DD (UTC). */
  date: string;
  /** 10.7 cm radio flux, sfu. */
  f107: number | null;
  /** SESC sunspot number. */
  ssn: number | null;
  /** Sunspot area, millionths of the solar hemisphere. */
  area: number | null;
  newRegions: number | null;
  flaresC: number | null;
  flaresM: number | null;
  flaresX: number | null;
}
export interface SolarIndices {
  /** Latest observed 10.7 cm flux and its time. */
  f107: number | null;
  f107Time: number | null;
  /** Last 30 days of the Daily Solar Data table, oldest first. */
  days: SolarDay[];
  /** ≥10 MeV integral proton flux, pfu (S-scale basis), and time. */
  proton10: number | null;
  protonTime: number | null;
  missing: string[];
}

const num = (s: string | undefined) => {
  const v = Number(s);
  return s === undefined || s === '*' || !Number.isFinite(v) || v <= -999 ? null : v;
};

/** Parse SWPC's fixed-width "Daily Solar Data" table. */
export function parseDsd(text: string): SolarDay[] {
  const out: SolarDay[] = [];
  for (const line of text.split('\n')) {
    const m = /^(\d{4}) (\d{2}) (\d{2})\s+(.*)$/.exec(line.trim());
    if (!m) continue;
    const c = m[4].trim().split(/\s+/);
    // Columns: flux, SSN, area, new regions, mean field, X-ray bkgd, C, M, X, S, 1, 2, 3
    out.push({ date: `${m[1]}-${m[2]}-${m[3]}`, f107: num(c[0]), ssn: num(c[1]), area: num(c[2]), newRegions: num(c[3]), flaresC: num(c[6]), flaresM: num(c[7]), flaresX: num(c[8]) });
  }
  return out;
}

export const solarIndices = defineSource<SolarIndices>({
  id: 'swpc-solar',
  label: 'Solar indices for radio',
  provider: 'NOAA Space Weather Prediction Center',
  home: 'https://www.swpc.noaa.gov/',
  group: 'space',
  kind: 'delayed',
  ttl: 30 * 60_000,
  note: '10.7 cm flux is measured three times a day at Penticton; sunspot number and flare counts are daily values.',
  async load({ signal }) {
    const missing: string[] = [];
    const [flux, dsd, pro] = await Promise.allSettled([
      getJSON(`${SW}/products/summary/10cm-flux.json`, { signal }),
      getText(`${SW}/text/daily-solar-indices.txt`, { signal }),
      getJSON(`${SW}/json/goes/primary/integral-protons-1-day.json`, { signal, timeout: 30000 }),
    ]);
    if (flux.status === 'rejected' && dsd.status === 'rejected') throw flux.reason;
    const f = flux.status === 'fulfilled' ? (Array.isArray(flux.value) ? flux.value[0] : flux.value) : null;
    if (!f) missing.push('10.7 cm flux');
    const days = dsd.status === 'fulfilled' ? parseDsd(dsd.value) : (missing.push('daily solar data'), []);
    let proton10: number | null = null, protonTime: number | null = null;
    if (pro.status === 'fulfilled' && Array.isArray(pro.value)) {
      const rows = pro.value.filter((r: any) => r.energy === '>=10 MeV' && Number.isFinite(+r.flux));
      const last = rows[rows.length - 1];
      if (last) (proton10 = +last.flux), (protonTime = Date.parse(last.time_tag));
    } else missing.push('proton flux');
    const fv = f ? Number(f.flux ?? f.Flux) : NaN;
    const ft = f ? Date.parse(String(f.time_tag ?? f.TimeStamp ?? '').replace(' ', 'T').replace(/Z?$/, 'Z')) : NaN;
    return { f107: Number.isFinite(fv) ? fv : days[days.length - 1]?.f107 ?? null, f107Time: Number.isFinite(ft) ? ft : null, days, proton10, protonTime, missing };
  },
});

export interface OutlookDay {
  /** UTC midnight. */
  t: number;
  f107: number;
  ap: number;
  kp: number;
}
export interface Outlook27 {
  issued: number | null;
  days: OutlookDay[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseOutlook27(text: string): Outlook27 {
  const days: OutlookDay[] = [];
  let issued: number | null = null;
  for (const line of text.split('\n')) {
    const i = /^:Issued:\s+(\d{4}) (\w{3}) (\d{1,2}) (\d{2})(\d{2}) UTC/.exec(line);
    if (i) issued = Date.UTC(+i[1], MONTHS.indexOf(i[2]), +i[3], +i[4], +i[5]);
    const m = /^(\d{4}) (\w{3}) (\d{2})\s+(\d+)\s+(\d+)\s+(\d+)/.exec(line.trim());
    if (m && MONTHS.includes(m[2])) days.push({ t: Date.UTC(+m[1], MONTHS.indexOf(m[2]), +m[3]), f107: +m[4], ap: +m[5], kp: +m[6] });
  }
  return { issued, days };
}

export const outlook27 = defineSource<Outlook27>({
  id: 'swpc-27day',
  label: '27-day space weather outlook',
  provider: 'NOAA Space Weather Prediction Center',
  home: 'https://www.swpc.noaa.gov/products/27-day-outlook-107-cm-radio-flux-and-geomagnetic-indices',
  group: 'space',
  kind: 'delayed',
  ttl: 6 * 3600_000,
  note: 'Forecaster outlook issued weekly: predicted 10.7 cm flux, planetary A index and largest daily Kp.',
  async load({ signal }) {
    const o = parseOutlook27(await getText(`${SW}/text/27-day-outlook.txt`, { signal }));
    if (!o.days.length) throw new Error('Outlook table could not be read');
    return o;
  },
});

/** NOAA D-Region Absorption Prediction maps (images, loaded by <img>; no CORS needed). */
export const DRAP_IMAGES = {
  global: `${SW}/images/animations/d-rap/global/latest.png`,
  f05: `${SW}/images/d-rap/global_f05.png`,
};
