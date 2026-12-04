import { defineSource, getJSON, getText, useSource, type Live } from '../core/data';
import { regionOf } from '../core/geo';
import { nationalAlerts, sevRank, type WxAlert } from './weather';
import { launches, spaceWx } from './space';

/**
 * Global intelligence feeds normalised to one event model.
 *
 * Significance (1–4) is assigned by fixed, published rules per source —
 * see SIGNIFICANCE_RULES — never by inference.
 */

export type IntelCat = 'quake' | 'weather' | 'maritime' | 'disaster' | 'cyber' | 'outage' | 'world' | 'economy' | 'tech' | 'space';

export interface IntelEvent {
  id: string;
  cat: IntelCat;
  title: string;
  detail?: string;
  time: number;
  lat?: number;
  lon?: number;
  region?: string;
  /** 1 routine · 2 notable · 3 significant · 4 critical */
  sig: 1 | 2 | 3 | 4;
  source: string;
  url?: string;
  meta?: Record<string, string | number>;
}

export const CATS: { id: IntelCat; label: string; color: string }[] = [
  { id: 'quake', label: 'Seismic', color: 'warn' },
  { id: 'weather', label: 'Severe weather', color: 'blue' },
  { id: 'maritime', label: 'Maritime', color: 'ac' },
  { id: 'disaster', label: 'Natural events', color: 'crit' },
  { id: 'cyber', label: 'Cyber', color: 'vio' },
  { id: 'outage', label: 'Internet outages', color: 'crit' },
  { id: 'world', label: 'World', color: 'tx1' },
  { id: 'economy', label: 'Economy', color: 'ok' },
  { id: 'tech', label: 'Technology', color: 'ac' },
  { id: 'space', label: 'Space', color: 'vio' },
];

export const SIGNIFICANCE_RULES: Record<IntelCat, string> = {
  quake: 'M<4.5 → 1 · M4.5–5.4 → 2 · M5.5–6.4 → 3 · M≥6.5 or PAGER orange/red → 4',
  weather: 'NWS severity: Moderate → 2 · Severe → 3 · Extreme → 4',
  maritime: 'NWS marine/coastal products, same severity mapping as weather',
  disaster: 'Wildfire <10k acres → 1, ≥10k → 2, ≥100k → 3 · volcano → 2 · severe storm → 3 · other → 2',
  cyber: 'CISA KEV entry → 2 · known ransomware use → 3 · +1 if added in the last 48 h',
  outage: 'IODA outage score <10k → 1 · <100k → 2 · ≥100k → 3',
  world: 'Unranked wire headline → 1',
  economy: 'Unranked wire headline → 1',
  tech: 'Hacker News score <300 → 1 · ≥300 → 2 · ≥800 → 3',
  space: 'Launch within 24 h → 2 · SWPC warning/alert → 2 · watch/summary → 1',
};

const sig = (n: number) => Math.max(1, Math.min(4, Math.round(n))) as 1 | 2 | 3 | 4;

// ── USGS earthquakes ─────────────────────────────────────────

export interface Quake {
  id: string;
  mag: number;
  place: string;
  time: number;
  lat: number;
  lon: number;
  depth: number;
  url: string;
  tsunami: boolean;
  alert: string | null;
  felt: number | null;
  sig: number;
}

const mapQuake = (f: any): Quake => ({
  id: f.id,
  mag: f.properties.mag,
  place: f.properties.place ?? 'Unknown location',
  time: f.properties.time,
  lon: f.geometry.coordinates[0],
  lat: f.geometry.coordinates[1],
  depth: f.geometry.coordinates[2],
  url: f.properties.url,
  tsunami: !!f.properties.tsunami,
  alert: f.properties.alert ?? null,
  felt: f.properties.felt ?? null,
  sig: f.properties.sig ?? 0,
});

export const quakes = defineSource<Quake[]>({
  id: 'usgs-quakes',
  label: 'Earthquakes',
  provider: 'USGS Earthquake Hazards Program',
  home: 'https://earthquake.usgs.gov/earthquakes/map/',
  group: 'intel',
  kind: 'live',
  ttl: 5 * 60_000,
  note: 'M4.5+ worldwide for 7 days, plus M2.5+ for the last 24 hours.',
  async load({ signal }) {
    const base = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary';
    const [week, day] = await Promise.allSettled([getJSON(`${base}/4.5_week.geojson`, { signal }), getJSON(`${base}/2.5_day.geojson`, { signal })]);
    if (week.status === 'rejected' && day.status === 'rejected') throw week.reason;
    const seen = new Map<string, Quake>();
    for (const r of [week, day]) if (r.status === 'fulfilled') for (const f of r.value.features ?? []) if (f.properties?.mag !== null && f.geometry) seen.set(f.id, mapQuake(f));
    return [...seen.values()].sort((a, b) => b.time - a.time);
  },
});

// ── NASA EONET natural events ────────────────────────────────

export interface NaturalEvent {
  id: string;
  title: string;
  kind: string;
  kindLabel: string;
  time: number;
  lat: number;
  lon: number;
  magnitude: number | null;
  unit: string | null;
  url: string;
}

export const eonet = defineSource<NaturalEvent[]>({
  id: 'eonet',
  label: 'Natural events',
  provider: 'NASA EONET',
  home: 'https://eonet.gsfc.nasa.gov/',
  group: 'intel',
  kind: 'live',
  ttl: 30 * 60_000,
  note: 'Open events updated in the last 30 days: wildfires, storms, volcanoes, floods, ice.',
  async load({ signal }) {
    const j = await getJSON('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30&limit=400', { signal, timeout: 30000 });
    const out: NaturalEvent[] = [];
    for (const e of j.events ?? []) {
      const g = [...(e.geometry ?? [])].reverse().find((x: any) => x.type === 'Point' && Array.isArray(x.coordinates));
      if (!g) continue;
      out.push({
        id: e.id,
        title: e.title,
        kind: e.categories?.[0]?.id ?? 'event',
        kindLabel: e.categories?.[0]?.title ?? 'Event',
        time: Date.parse(g.date),
        lon: g.coordinates[0],
        lat: g.coordinates[1],
        magnitude: g.magnitudeValue ?? null,
        unit: g.magnitudeUnit ?? null,
        url: e.sources?.[0]?.url ?? e.link,
      });
    }
    return out.sort((a, b) => b.time - a.time);
  },
});

// ── News (GDELT) ─────────────────────────────────────────────

export interface Article {
  url: string;
  title: string;
  time: number;
  domain: string;
  country: string;
}

const WIRE = ['apnews.com', 'reuters.com', 'bbc.com', 'bbc.co.uk', 'npr.org', 'aljazeera.com', 'theguardian.com', 'dw.com', 'france24.com'];
const BIZ = ['reuters.com', 'apnews.com', 'cnbc.com', 'marketwatch.com', 'bbc.com', 'theguardian.com', 'npr.org'];
const domains = (d: string[]) => `(${d.map((x) => `domain:${x}`).join(' OR ')})`;

function gdeltDate(s: string): number {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(s ?? '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

async function gdelt(query: string, signal: AbortSignal): Promise<Article[]> {
  const u = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=artlist&format=json&maxrecords=40&sort=datedesc&timespan=36h`;
  const txt = await getText(u, { signal, timeout: 30000 });
  let j: any;
  try {
    j = JSON.parse(txt);
  } catch {
    // GDELT answers rate limiting and query errors with plain text.
    throw new Error(txt.trim().slice(0, 120) || 'GDELT returned an unreadable response');
  }
  const seen = new Set<string>();
  const out: Article[] = [];
  for (const a of j.articles ?? []) {
    const title = String(a.title ?? '').replace(/\s+/g, ' ').trim();
    const key = title.toLowerCase().slice(0, 60);
    const time = gdeltDate(a.seendate);
    if (!title || seen.has(key) || Number.isNaN(time)) continue;
    seen.add(key);
    out.push({ url: a.url, title, time, domain: a.domain, country: a.sourcecountry ?? '' });
  }
  return out;
}

const newsSource = (id: string, label: string, query: string) =>
  defineSource<Article[]>({
    id,
    label,
    provider: 'GDELT Project (headlines link to the original publisher)',
    home: 'https://www.gdeltproject.org/',
    group: 'intel',
    kind: 'live',
    ttl: 15 * 60_000,
    note: 'Index of articles seen in the last 36 hours from a fixed list of wire and public-service outlets. GDELT limits clients to one request every 5 seconds.',
    load: ({ signal }) => gdelt(query, signal),
  });

export const newsWorld = newsSource('news-world', 'World headlines', `sourcelang:english ${domains(WIRE)}`);
export const newsEconomy = newsSource('news-economy', 'Economic headlines', `sourcelang:english ${domains(BIZ)} (economy OR inflation OR "central bank" OR "interest rates" OR tariffs OR markets OR jobs)`);

// ── Technology (Hacker News) ─────────────────────────────────

export interface Story {
  id: number;
  title: string;
  url: string;
  score: number;
  comments: number;
  time: number;
  by: string;
}

export const techNews = defineSource<Story[]>({
  id: 'hackernews',
  label: 'Technology front page',
  provider: 'Hacker News (Y Combinator) API',
  home: 'https://news.ycombinator.com/',
  group: 'intel',
  kind: 'live',
  ttl: 15 * 60_000,
  async load({ signal }) {
    const base = 'https://hacker-news.firebaseio.com/v0';
    const ids: number[] = await getJSON(`${base}/topstories.json`, { signal });
    const items = await Promise.allSettled(ids.slice(0, 18).map((id) => getJSON(`${base}/item/${id}.json`, { signal })));
    const out: Story[] = [];
    for (const r of items) {
      if (r.status !== 'fulfilled' || !r.value || r.value.type !== 'story') continue;
      const s = r.value;
      out.push({ id: s.id, title: s.title, url: s.url ?? `https://news.ycombinator.com/item?id=${s.id}`, score: s.score ?? 0, comments: s.descendants ?? 0, time: s.time * 1000, by: s.by });
    }
    if (!out.length) throw new Error('No stories returned');
    return out;
  },
});

// ── Cyber (CISA KEV) ─────────────────────────────────────────

export interface Kev {
  cve: string;
  vendor: string;
  product: string;
  name: string;
  added: number;
  due: number | null;
  ransomware: boolean;
  description: string;
  action: string;
}
export interface KevCatalog {
  version: string;
  released: number;
  total: number;
  /** Most recently added entries. */
  recent: Kev[];
}

export const kev = defineSource<KevCatalog>({
  id: 'cisa-kev',
  label: 'Known exploited vulnerabilities',
  provider: 'CISA KEV catalog (official cisagov/kev-data mirror)',
  home: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
  group: 'intel',
  kind: 'delayed',
  ttl: 6 * 3600_000,
  note: 'cisa.gov does not allow cross-origin reads, so NEXUS reads the catalog from CISA’s own GitHub repository. The full catalog is about 2 MB; only the newest 60 entries are kept.',
  async load({ signal }) {
    const j = await getJSON('https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json', { signal, timeout: 60000 });
    const all: any[] = j.vulnerabilities ?? [];
    const recent = all
      .map((v): Kev => ({
        cve: v.cveID,
        vendor: v.vendorProject,
        product: v.product,
        name: v.vulnerabilityName,
        added: Date.parse(v.dateAdded + 'T12:00:00Z'),
        due: v.dueDate ? Date.parse(v.dueDate + 'T12:00:00Z') : null,
        ransomware: v.knownRansomwareCampaignUse === 'Known',
        description: v.shortDescription ?? '',
        action: v.requiredAction ?? '',
      }))
      .sort((a, b) => b.added - a.added)
      .slice(0, 60);
    return { version: j.catalogVersion, released: Date.parse(j.dateReleased), total: j.count ?? all.length, recent };
  },
});

// ── Internet outages (IODA) ──────────────────────────────────

export interface Outage {
  id: string;
  code: string;
  name: string;
  start: number;
  /** ms; ongoing when start + duration is in the future. */
  duration: number;
  score: number;
  datasource: string;
}

export const outages = defineSource<Outage[]>({
  id: 'ioda',
  label: 'Internet outage signals',
  provider: 'IODA — Georgia Tech Internet Intelligence Lab',
  home: 'https://ioda.inetintel.cc.gatech.edu/',
  group: 'net',
  kind: 'live',
  ttl: 15 * 60_000,
  note: 'Country-level outage events detected from BGP, active probing and telescope signals over the last 48 hours. Scores are IODA’s own severity metric.',
  async load({ signal }) {
    const until = Math.floor(Date.now() / 1000);
    const from = until - 48 * 3600;
    const j = await getJSON(`https://api.ioda.inetintel.cc.gatech.edu/v2/outages/events?from=${from}&until=${until}&entityType=country&limit=200`, { signal, timeout: 30000 });
    const best = new Map<string, Outage>();
    for (const e of j.data ?? []) {
      const code = String(e.location ?? '').split('/')[1] ?? '';
      const o: Outage = { id: `${code}-${e.start}-${e.datasource}`, code, name: e.location_name ?? code, start: e.start * 1000, duration: (e.duration ?? 0) * 1000, score: e.score ?? 0, datasource: e.datasource ?? '' };
      // Skip long-running baseline shifts: an "event" older than 5 days is not an acute outage.
      if (Date.now() - o.start > 5 * 86400_000) continue;
      const k = `${code}`;
      const prev = best.get(k);
      if (!prev || o.score > prev.score) best.set(k, o);
    }
    return [...best.values()].sort((a, b) => b.score - a.score);
  },
});

// ── Normalisation ────────────────────────────────────────────

const MARINE = /marine|gale|small craft|hurricane force wind|^storm (warning|watch)|tsunami|surf|rip current|coastal flood|hazardous seas|lakeshore|low water|freezing spray|storm surge/i;

export function quakeEvent(q: Quake): IntelEvent {
  const pager = q.alert === 'orange' || q.alert === 'red';
  return {
    id: `q-${q.id}`, cat: 'quake', title: `M${q.mag.toFixed(1)} — ${q.place}`, time: q.time, lat: q.lat, lon: q.lon, region: regionOf(q.lat, q.lon),
    sig: sig(pager || q.mag >= 6.5 ? 4 : q.mag >= 5.5 ? 3 : q.mag >= 4.5 ? 2 : 1), source: 'USGS', url: q.url,
    detail: `Depth ${q.depth.toFixed(0)} km${q.tsunami ? ' · tsunami flag set' : ''}${q.felt ? ` · ${q.felt} felt reports` : ''}${q.alert ? ` · PAGER ${q.alert}` : ''}`,
    meta: { magnitude: q.mag, depth_km: +q.depth.toFixed(1) },
  };
}
export function alertEvent(a: WxAlert): IntelEvent {
  return {
    id: `w-${a.id}`, cat: MARINE.test(a.event) ? 'maritime' : 'weather', title: `${a.event} — ${a.area.split(';').slice(0, 3).join(';')}`, time: a.sent, lat: a.lat, lon: a.lon,
    region: 'North America', sig: sig(sevRank(a.severity)), source: a.sender, url: a.url, detail: a.headline,
    meta: { severity: a.severity, urgency: a.urgency, certainty: a.certainty },
  };
}
export function naturalEvent(e: NaturalEvent): IntelEvent {
  let s = 2;
  if (e.kind === 'wildfires') s = (e.magnitude ?? 0) >= 100000 ? 3 : (e.magnitude ?? 0) >= 10000 ? 2 : 1;
  else if (e.kind === 'severeStorms') s = 3;
  return {
    id: `n-${e.id}`, cat: 'disaster', title: e.title, time: e.time, lat: e.lat, lon: e.lon, region: regionOf(e.lat, e.lon), sig: sig(s), source: 'NASA EONET', url: e.url,
    detail: `${e.kindLabel}${e.magnitude !== null ? ` · ${e.magnitude.toLocaleString()} ${e.unit ?? ''}` : ''}`,
  };
}
export function kevEvent(k: Kev): IntelEvent {
  const fresh = Date.now() - k.added < 48 * 3600_000;
  return {
    id: `k-${k.cve}`, cat: 'cyber', title: `${k.cve} — ${k.vendor} ${k.product}`, time: k.added, sig: sig((k.ransomware ? 3 : 2) + (fresh ? 1 : 0)), source: 'CISA KEV',
    url: `https://nvd.nist.gov/vuln/detail/${k.cve}`, detail: `${k.name}. ${k.description}`,
    meta: { ransomware: k.ransomware ? 'known' : 'unknown', remediation_due: k.due ? new Date(k.due).toISOString().slice(0, 10) : '—' },
  };
}
export function outageEvent(o: Outage, centroid?: [number, number]): IntelEvent {
  const ongoing = o.start + o.duration > Date.now() - 30 * 60_000;
  return {
    id: `o-${o.id}`, cat: 'outage', title: `Connectivity disruption signal — ${o.name}`, time: o.start, lat: centroid?.[0], lon: centroid?.[1], region: centroid ? regionOf(centroid[0], centroid[1]) : undefined,
    sig: sig(o.score >= 100000 ? 3 : o.score >= 10000 ? 2 : 1), source: 'IODA', url: `https://ioda.inetintel.cc.gatech.edu/country/${o.code}`,
    detail: `${ongoing ? 'Ongoing' : 'Ended'} · ${Math.round(o.duration / 60000)} min · signal ${o.datasource} · IODA score ${Math.round(o.score).toLocaleString()}`,
    meta: { score: Math.round(o.score), datasource: o.datasource },
  };
}
export const articleEvent = (a: Article, cat: 'world' | 'economy'): IntelEvent => ({ id: `a-${a.url}`, cat, title: a.title, time: a.time, sig: 1, source: a.domain, url: a.url, detail: a.country ? `Publisher country: ${a.country}` : undefined });
export const storyEvent = (s: Story): IntelEvent => ({
  id: `h-${s.id}`, cat: 'tech', title: s.title, time: s.time, sig: sig(s.score >= 800 ? 3 : s.score >= 300 ? 2 : 1), source: 'Hacker News', url: s.url,
  detail: `${s.score} points · ${s.comments} comments · discussion: news.ycombinator.com/item?id=${s.id}`, meta: { score: s.score, comments: s.comments },
});

export interface IntelPicture {
  events: IntelEvent[];
  feeds: Live<any>[];
}

/**
 * Subscribe to the intelligence feeds and merge them. `full` adds the heavier
 * feeds (KEV catalog, outage signals, launch and space-weather bulletins).
 */
export function useIntel(full: boolean, countryCentroid?: (iso2: string, name: string) => [number, number] | undefined): IntelPicture {
  const q = useSource(quakes);
  const n = useSource(eonet);
  const w = useSource(nationalAlerts);
  const nw = useSource(newsWorld);
  const ne = useSource(newsEconomy, full);
  const hn = useSource(techNews);
  const k = useSource(kev, full);
  const o = useSource(outages, full);
  const l = useSource(launches, full);
  const sw = useSource(spaceWx, full);
  const events: IntelEvent[] = [];
  q.data?.forEach((x) => events.push(quakeEvent(x)));
  n.data?.forEach((x) => events.push(naturalEvent(x)));
  w.data?.forEach((x) => events.push(alertEvent(x)));
  nw.data?.forEach((x) => events.push(articleEvent(x, 'world')));
  hn.data?.forEach((x) => events.push(storyEvent(x)));
  if (full) {
    ne.data?.forEach((x) => events.push(articleEvent(x, 'economy')));
    k.data?.recent.forEach((x) => events.push(kevEvent(x)));
    o.data?.forEach((x) => events.push(outageEvent(x, countryCentroid?.(x.code, x.name))));
    const now = Date.now();
    l.data?.filter((x) => x.net > now - 3600_000 && x.net < now + 7 * 86400_000).forEach((x) =>
      events.push({ id: `l-${x.id}`, cat: 'space', title: `Launch: ${x.name}`, time: x.net, lat: x.lat ?? undefined, lon: x.lon ?? undefined, region: x.lat !== null && x.lon !== null ? regionOf(x.lat, x.lon) : undefined, sig: sig(x.net - now < 86400_000 ? 2 : 1), source: 'Launch Library 2', url: x.url, detail: `${x.provider} · ${x.pad}, ${x.location} · ${x.status}` }),
    );
    sw.data?.alerts.slice(0, 12).forEach((a) => events.push({ id: `s-${a.id}`, cat: 'space', title: a.title, time: a.time, sig: sig(/^(ALERT|WARNING|CONTINUED|EXTENDED)/.test(a.title) ? 2 : 1), source: 'NOAA SWPC', url: 'https://www.swpc.noaa.gov/products/alerts-watches-and-warnings', detail: a.body }));
  }
  events.sort((a, b) => b.time - a.time);
  return { events, feeds: full ? [q, n, w, nw, ne, hn, k, o, l, sw] : [q, n, w, nw, hn] };
}
